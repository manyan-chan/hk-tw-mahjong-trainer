/**
 * Complete HK-Style Taiwanese 16-Tile Mahjong Min/Max EV Coach & AI Bot Engine.
 * Integrates:
 * - Exact 16-tile Shanten & Ukeire + 2nd-order improvement quality
 * - HK-TW Faan Potential & Exact Tenpai Expected Value (respecting user's exact scoring chart!)
 * - Defense / Deal-In Danger + La (拉) streak stakes
 * - Call (上/碰/明槓/暗槓/加槓) vs Pass EV comparison
 * - Ting (報聽 +5番) vs Silent Tenpai (默聽) EV comparison
 * - Human decision grading (EV Loss, S/A/B/C/D rank, Chinese coaching explanations)
 */

import {
  findWinningWaits,
  isTripletOrKong,
  type Meld,
} from './handDecomposer';
import {
  analyzeOpponentThreats,
  evaluateTileSafety,
  type OpponentPublicView,
  type OpponentThreatRead,
  type TileSafetyAnalysis,
} from './defense';
import {
  DEFAULT_RULES_CONFIG,
  getFaanValue,
  type RulesConfig,
} from './rulesConfig';
import {
  scoreWinningHand,
  type LaDebt,
} from './scoring';
import {
  computeSecondOrderQuality,
  computeShanten,
  computeUkeire,
  liguShanten16,
  standardShanten16,
  type HandShapeType,
  type UkeireTile,
} from './shanten';
import {
  TILE_SHORT_ZH,
  countsFromIds,
  isDragonTile,
  isHonorTile,
  isSeatFlower,
  isTerminal,
  isTerminalOrHonor,
  isWindTile,
  parseSuited,
  seatWindTile,
  tileToIndex,
  type BonusTileId,
  type SeatIndex,
  type StandardTileId,
  type Suit,
  type WindId,
} from './tiles';

export type BotStyle = 'balanced' | 'aggressive' | 'defensive';
export type TacticalStance = 'all_in_attack' | 'balanced_push' | 'cautious_pivot' | 'full_fold';

export interface CoachContext {
  heroSeat: SeatIndex;
  seatWind: SeatIndex;
  roundWind: WindId;
  isDealer: boolean;
  dealerStreak: number;
  concealed: readonly StandardTileId[]; // 17 tiles when choosing discard, 16 tiles when choosing claim
  declaredMelds: readonly Meld[];
  revealedFlowers: readonly BonusTileId[];
  heroDiscards?: readonly StandardTileId[]; // Hero's own discard history (for strict Furiten checks)
  declaredTing: boolean;
  opponents: readonly OpponentPublicView[];
  laDebts: readonly LaDebt[];
  wallRemaining: number;
  totalTableDiscards: number;
  allTableDiscardsAfterTing?: readonly StandardTileId[];
  freshDiscardStreak?: { tile: StandardTileId; count: number; expectedNextSeat: SeatIndex } | null;
  visibleCounts: Uint8Array; // all visible tiles (hero hand + all melds + all discards)
  config?: RulesConfig;
  botStyle?: BotStyle;
}

export interface DiscardEvaluation {
  tile: StandardTileId;
  shanten: number;
  bestShape: HandShapeType;
  ukeireCount: number;
  ukeireTiles: UkeireTile[];
  secondOrderQuality: number;
  expectedWinFaan: number; // estimated total faan + base if this hand wins
  winProbability: number; // 0..0.95
  safety: TileSafetyAnalysis;
  netEv: number; // unified min/max EV score (higher = better)
  targetPatterns: string[]; // e.g. ['門清自摸(8)', '混一色路線', '平胡']
  tags: string[]; // concise decision badges
  reasonZh: string;
}

export interface TingRecommendation {
  canTing: boolean;
  shouldTing: boolean;
  tingEv: number;
  silentEv: number;
  waits: StandardTileId[];
  waitCopiesRemaining: number;
  avgFaanWithTing: number;
  avgFaanSilent: number;
  reasonZh: string;
}

export interface DiscardAdviceReport {
  stance: TacticalStance;
  stanceLabelZh: string;
  stanceSummaryZh: string;
  threats: OpponentThreatRead[];
  candidates: DiscardEvaluation[]; // sorted best -> worst
  bestDiscard: DiscardEvaluation;
  safestDiscard: DiscardEvaluation;
  mostEfficientDiscard: DiscardEvaluation;
  tingRecommendation?: TingRecommendation;
}

export interface CallOption {
  kind: 'pass' | 'chow' | 'pung' | 'ming_kong' | 'an_kong' | 'add_kong';
  labelZh: string;
  tile: StandardTileId;
  chowTiles?: [StandardTileId, StandardTileId, StandardTileId];
}

export interface CallEvaluation {
  option: CallOption;
  netEv: number;
  shantenAfter: number;
  bestShapeAfter?: HandShapeType;
  ukeireAfter: number;
  expectedFaanAfter: number;
  instantCashBonus: number;
  bestDiscardAfter?: StandardTileId;
  reasonZh: string;
}

export interface CallAdviceReport {
  options: CallEvaluation[]; // sorted best -> worst
  bestOption: CallEvaluation;
  summaryZh: string;
}

const STYLE_MODIFIERS: Record<BotStyle, { attack: number; defense: number; faanBias: number }> = {
  balanced: { attack: 1.0, defense: 1.0, faanBias: 1.0 },
  aggressive: { attack: 1.25, defense: 0.65, faanBias: 1.28 },
  defensive: { attack: 0.85, defense: 1.45, faanBias: 0.9 },
};

/**
 * Estimates the expected winning faan (+ base) of a 16-tile post-discard hand under the user's exact HK-TW chart!
 * - If Tenpai (shanten === 0): runs the EXACT HK-TW scorer over every actual waiting tile weighted by remaining copies!
 * - If shanten >= 1: uses HK-TW pattern trajectory analysis (混一色/清一色/對對胡/平胡/無字花大平胡/門清自摸 8番/斷么九/缺一門/三元/風刻/般高/三相逢/嚦咕/十六不搭).
 */
export function estimateExpectedWinFaan(
  concealed16: readonly StandardTileId[],
  ctx: CoachContext,
  shanten: number,
  bestShape: HandShapeType,
  ukeireTiles: readonly UkeireTile[],
): { expectedFaan: number; patterns: string[] } {
  const config = ctx.config ?? DEFAULT_RULES_CONFIG;
  const f = (id: string) => getFaanValue(id, config);
  const patterns: string[] = [];

  // Exact scoring when Tenpai!
  if (shanten === 0 && ukeireTiles.length > 0) {
    let weightedSum = 0;
    let totalW = 0;
    const seenPatterns = new Set<string>();

    for (const u of ukeireTiles) {
      if (u.remaining <= 0) continue;
      const weight = u.remaining;
      const testHand = [...concealed16, u.tile];
      const selfRes = scoreWinningHand({
        concealed: testHand,
        declaredMelds: ctx.declaredMelds,
        winningTile: u.tile,
        selfDraw: true,
        seatWind: ctx.seatWind,
        roundWind: ctx.roundWind,
        isDealer: ctx.isDealer,
        dealerStreak: ctx.dealerStreak,
        revealedFlowers: ctx.revealedFlowers,
        declaredTing: ctx.declaredTing,
        totalTableDiscards: ctx.totalTableDiscards,
        config,
      });
      const ronRes = scoreWinningHand({
        concealed: testHand,
        declaredMelds: ctx.declaredMelds,
        winningTile: u.tile,
        selfDraw: false,
        seatWind: ctx.seatWind,
        roundWind: ctx.roundWind,
        isDealer: ctx.isDealer,
        dealerStreak: ctx.dealerStreak,
        revealedFlowers: ctx.revealedFlowers,
        declaredTing: ctx.declaredTing,
        totalTableDiscards: ctx.totalTableDiscards,
        config,
      });

      // In HK-TW: self-draw pays 3x! Blend ~40% self-draw (x3 value) + 60% ron (x1 value)
      const blendedValue = 0.42 * (selfRes.totalWithBase * 2.55) + 0.58 * ronRes.totalWithBase;
      weightedSum += weight * blendedValue;
      totalW += weight;

      for (const it of selfRes.items) {
        if (it.faan >= 5) seenPatterns.add(`${it.name}(${it.faan})`);
      }
    }

    let expectedFaan = totalW > 0 ? weightedSum / totalW : 0;

    // If hero is in silent Tenpai (not locked by 報聽) with 4+ pungs and a live pair (toitoiShanten === 1),
    // they retain the EXACT same free pivot to 對對胡 (+30) on pong/draw as breaking Tenpai would — reflect that upgrade value!
    if (
      totalW > 0 &&
      !ctx.declaredTing &&
      ctx.wallRemaining >= 16 &&
      ctx.declaredMelds.every(isTripletOrKong) &&
      ![...seenPatterns].some((p) => p.includes('對對胡') || p.includes('坎坎胡'))
    ) {
      const c16 = countsFromIds(concealed16);
      let cTrips = 0;
      let cPairs = 0;
      for (let i = 0; i < 34; i++) {
        if (c16[i]! >= 3) cTrips++;
        else if (c16[i] === 2) cPairs++;
      }
      const totTrips = ctx.declaredMelds.filter(isTripletOrKong).length + cTrips;
      const toitoiSh = 10 - 2 * totTrips - Math.min(cPairs, Math.max(0, 6 - totTrips));
      if (toitoiSh === 1 && totTrips >= 4 && cPairs >= 1) {
        expectedFaan += f('dui_dui_hu') * 0.24 * 1.45;
        seenPatterns.add(`可轉對對胡(${f('dui_dui_hu')})`);
      }
    }

    return {
      expectedFaan,
      patterns: [...seenPatterns].slice(0, 4),
    };
  }

  // Heuristic HK-TW Faan Potential for shanten >= 1
  const openMelds = ctx.declaredMelds.filter((m) => m.open);
  const isConcealed = openMelds.length === 0;
  const allTiles: StandardTileId[] = [...concealed16];
  for (const m of ctx.declaredMelds) allTiles.push(...m.tiles);
  const counts = countsFromIds(concealed16);

  let faan = config.baseFaan;

  // Flowers & Dealer
  let flowerFaan = 0;
  for (const fl of ctx.revealedFlowers) {
    flowerFaan += isSeatFlower(fl, ctx.seatWind) ? f('zheng_hua') : f('lan_hua');
  }
  faan += flowerFaan;
  if (ctx.isDealer) faan += 2 * ctx.dealerStreak + 1;

  // Concealed bonus (HK-TW 門清自摸 = 8 is HUGE! Keep it visible in EV!)
  if (isConcealed) {
    faan += f('men_qian_qing') * 0.55 + f('men_qing_zi_mo') * 0.45;
    patterns.push(`門清自摸潛力(${f('men_qing_zi_mo')})`);
  }

  // Special hand trajectories (scaled sharply by shanten so distant 4-shanten special shapes don't inflate EV!)
  if (bestShape === 'ligu') {
    const mult = shanten <= 1 ? 0.85 : shanten === 2 ? 0.58 : shanten === 3 ? 0.24 : 0.08;
    faan += f('li_gu_li_gu') * mult;
    if (shanten <= 2) patterns.push(`嚦咕嚦咕(${f('li_gu_li_gu')})`);
  } else if (bestShape === 'shiliubuda') {
    const mult = shanten <= 1 ? 0.85 : shanten === 2 ? 0.5 : shanten === 3 ? 0.18 : 0.05;
    faan += f('shi_liu_bu_da') * mult;
    if (shanten <= 2) patterns.push(`十六不搭(${f('shi_liu_bu_da')})`);
  } else if (bestShape === 'shisanyao') {
    const mult = shanten <= 1 ? 0.85 : shanten === 2 ? 0.5 : shanten === 3 ? 0.18 : 0.05;
    faan += f('shi_san_yao') * mult;
    if (shanten <= 2) patterns.push(`十三么(${f('shi_san_yao')})`);
  }

  // Suit distribution -> 清一色 (80) / 混一色 (30) / 缺一門 (5)
  const suitCounts: Record<Suit, number> = { wan: 0, tong: 0, suo: 0 };
  let honorCount = 0;
  let terminalOrHonorCount = 0;
  for (const t of allTiles) {
    const ps = parseSuited(t);
    if (ps) suitCounts[ps.suit]++;
    else if (isHonorTile(t)) honorCount++;
    if (isTerminalOrHonor(t)) terminalOrHonorCount++;
  }

  const sortedSuits = (['wan', 'tong', 'suo'] as const)
    .map((s) => ({ suit: s, count: suitCounts[s] }))
    .sort((a, b) => b.count - a.count);
  const topSuit = sortedSuits[0]!;
  const thirdSuit = sortedSuits[2]!;
  const totalTileCount = allTiles.length; // Kong-safe (16 tiles normally, 17+ with kongs)
  const offTopSuitCount = totalTileCount - topSuit.count - honorCount;

  // Check whether declared melds already forbid a flush in topSuit
  const hasOffTopSuitMeld = ctx.declaredMelds.some((m) =>
    m.tiles.some((t) => {
      const ps = parseSuited(t);
      return ps !== null && ps.suit !== topSuit.suit;
    }),
  );
  const hasHonorMeld = ctx.declaredMelds.some((m) => m.tiles.some(isHonorTile));

  // Gate non-pure flush heuristic by flush-route shanten (P1-10) so scattered hands don't chase phantom flushes
  const computeFlushShantenScale = (includeHonors: boolean): number => {
    if (offTopSuitCount === 0) return 1.0;
    const suitIdx = topSuit.suit === 'wan' ? 0 : topSuit.suit === 'tong' ? 1 : 2;
    const flushCounts = new Uint8Array(34);
    for (let r = 0; r < 9; r++) {
      flushCounts[suitIdx * 9 + r] = counts[suitIdx * 9 + r]!;
    }
    if (includeHonors) {
      for (let i = 27; i < 34; i++) flushCounts[i] = counts[i]!;
    }
    const flushSh = standardShanten16(flushCounts, ctx.declaredMelds.length);
    if (flushSh <= 2) return 1.0;
    if (flushSh === 3) return 0.45;
    return 0;
  };

  if (!hasOffTopSuitMeld && !hasHonorMeld && offTopSuitCount <= 3 && honorCount === 0) {
    const baseMult = offTopSuitCount === 0 ? 0.92 : offTopSuitCount === 1 ? 0.72 : offTopSuitCount === 2 ? 0.45 : 0.22;
    const mult = baseMult * computeFlushShantenScale(false);
    if (mult > 0) {
      faan += f('qing_yi_se') * mult;
      if (mult >= 0.45) patterns.push(`清一色路線(${f('qing_yi_se')})`);
    }
  } else if (!hasOffTopSuitMeld && offTopSuitCount <= 3 && honorCount > 0) {
    const baseMult = offTopSuitCount === 0 ? 0.92 : offTopSuitCount === 1 ? 0.74 : offTopSuitCount === 2 ? 0.46 : 0.24;
    const mult = baseMult * computeFlushShantenScale(true);
    if (mult > 0) {
      faan += f('hun_yi_se') * mult;
      if (mult >= 0.45) patterns.push(`混一色路線(${f('hun_yi_se')})`);
    }
  } else if (thirdSuit.count <= 1 && honorCount === 0) {
    faan += (f('que_yi_men') + f('wu_zi')) * (thirdSuit.count === 0 ? 0.88 : 0.45);
    if (thirdSuit.count === 0) patterns.push(`缺一門(${f('que_yi_men')})`);
  }

  // 斷么九 (5) + 無字 (1)
  if (terminalOrHonorCount <= 1) {
    faan += (f('duan_yao_jiu') + f('wu_zi')) * (terminalOrHonorCount === 0 ? 0.9 : 0.45);
    patterns.push(`斷么九(${f('duan_yao_jiu')})`);
  }

  // 無字花大平胡 (15) / 平胡 (5)
  const openTriplets = ctx.declaredMelds.filter(isTripletOrKong).length;
  let concealedTriplets = 0;
  let pairCount = 0;
  for (let i = 0; i < 34; i++) {
    if (counts[i]! >= 3) concealedTriplets++;
    else if (counts[i] === 2) pairCount++;
  }

  if (openTriplets === 0 && concealedTriplets === 0) {
    if (honorCount === 0 && ctx.revealedFlowers.length === 0) {
      faan += f('wu_zi_hua_da_ping_hu') * 0.55;
      patterns.push(`無字花大平胡(${f('wu_zi_hua_da_ping_hu')})`);
    } else {
      faan += f('ping_hu') * 0.55;
      patterns.push(`平胡(${f('ping_hu')})`);
    }
  } else if (honorCount === 0 && ctx.revealedFlowers.length === 0) {
    faan += f('wu_zi_hua') * 0.7;
  }

  // 對對胡 (30) + 暗刻潛力 — use exact 16-tile 對對胡 Shanten (5 triplets + 1 pair = 6 groups!)
  const totalPungUnits = openTriplets + concealedTriplets;
  if (ctx.declaredMelds.every(isTripletOrKong)) {
    const usedPairs = Math.min(pairCount, Math.max(0, 6 - totalPungUnits));
    const toitoiShanten = 10 - 2 * totalPungUnits - usedPairs;
    if (toitoiShanten <= 2 && totalPungUnits + pairCount >= 5) {
      // Exact probability curve:
      // - 3 pungs + 3 pairs (pairCount >= 2): 3 pongable pairs from all 3 opponents (~78% 對對胡)
      // - 4 pungs + 1 pair + 2 singles (pairCount === 1): only 1 pongable pair + 2 self-draw singles,
      //   while most of the 25+ standard ukeire tiles actually form chows (~34% 對對胡, NOT 88%!)
      const probDui =
        toitoiShanten <= 0
          ? 0.96
          : toitoiShanten === 1
            ? pairCount >= 2
              ? 0.78
              : 0.34
            : totalPungUnits >= 3
              ? 0.32
              : 0.2;
      faan += f('dui_dui_hu') * probDui;
      if (probDui >= 0.45) patterns.push(`對對胡路線(${f('dui_dui_hu')})`);
    }
  }
  // 暗刻潛力 (16-tile supports up to 五暗刻 60番, and 暗槓 counts as 暗刻!)
  const anKongCount = ctx.declaredMelds.filter((m) => m.kind === 'an_kong').length;
  const totalConcealedTriplets = concealedTriplets + anKongCount;
  if (totalConcealedTriplets >= 5) {
    faan += f('wu_an_ke') * 0.85;
    patterns.push(`五暗刻(${f('wu_an_ke')})`);
  } else if (totalConcealedTriplets === 4) {
    faan += f('si_an_ke') * 0.8;
    patterns.push(`四暗刻(${f('si_an_ke')})`);
  } else if (totalConcealedTriplets === 3) {
    faan += f('san_an_ke') * 0.7;
    patterns.push(`三暗刻(${f('san_an_ke')})`);
  } else if (totalConcealedTriplets === 2) {
    faan += f('liang_an_ke') * 0.65;
  }

  // 全求人 (20) / 半求人 (10) potential when 4 open non-kong melds are already down
  const hasAnyKong = ctx.declaredMelds.some((m) => m.kind === 'ming_kong' || m.kind === 'an_kong' || m.kind === 'add_kong');
  if (openMelds.length === 4 && !hasAnyKong) {
    faan += f('quan_qiu_ren') * 0.35;
    patterns.push(`全求人潛力(${f('quan_qiu_ren')})`);
  }

  // Honors value (三元牌 / 正位正圈風)
  const myWindIdx = tileToIndex(seatWindTile(ctx.seatWind));
  const rWindIdx = tileToIndex(ctx.roundWind);
  for (let i = 27; i < 34; i++) {
    const hasMeld = ctx.declaredMelds.some((m) => isTripletOrKong(m) && tileToIndex(m.tiles[0]!) === i);
    const c = counts[i]!;
    const mult = hasMeld || c >= 3 ? 1.0 : c === 2 ? 0.45 : 0;
    if (mult === 0) continue;
    if (i >= 31) faan += f('san_yuan_pai') * mult;
    else {
      let wf = f('zi_si_feng');
      if (i === myWindIdx) wf += f('zheng_wei_zi');
      if (i === rWindIdx) wf += f('zheng_quan_zi');
      faan += wf * mult;
    }
  }

  // Sequence bonus potential: 一般高 / 三相逢 / 清龍 / 雜龍
  let hasYiBanGaoPotential = false;
  for (let s = 0; s < 3; s++) {
    for (let r = 0; r <= 6; r++) {
      const b = s * 9 + r;
      if (counts[b]! >= 2 && counts[b + 1]! >= 2 && counts[b + 2]! >= 2) {
        hasYiBanGaoPotential = true;
      }
    }
  }
  if (hasYiBanGaoPotential) {
    faan += f('yi_ban_gao') * 0.85;
    patterns.push(`一般高(${f('yi_ban_gao')})`);
  }

  // Self-draw 3x payout boost blended into expected value (~1.55x average payout multiplier)
  const payoutMultiplier = isConcealed ? 1.65 : 1.45;
  return {
    expectedFaan: Number((faan * payoutMultiplier).toFixed(1)),
    patterns: patterns.slice(0, 4),
  };
}

/**
 * Estimates win probability strictly monotonically by shanten level,
 * scaled by normalized Ukeire and remaining wall turns.
 * Guarantees a worse shanten NEVER gets a higher win probability than a better shanten!
 */
function estimateWinProbability(shanten: number, ukeireCount: number, wallRemaining: number): number {
  const myDrawsLeft = Math.max(1, Math.floor(wallRemaining / 4));
  const turnFactor = Math.min(1.0, Math.sqrt(myDrawsLeft / 12));
  if (shanten < 0) return 1.0;
  if (ukeireCount <= 0) return 0.005;

  if (shanten === 0) {
    const perDrawHit = Math.min(0.45, ukeireCount / Math.max(18, wallRemaining));
    const effectiveChances = Math.min(28, myDrawsLeft * 3.0);
    return Math.min(0.92, Math.max(0.18, 1 - Math.pow(1 - perDrawHit, effectiveChances)));
  }
  if (shanten === 1) {
    const norm = Math.min(1, ukeireCount / 32);
    return Number((0.24 + 0.32 * norm * turnFactor).toFixed(4));
  }
  if (shanten === 2) {
    const norm = Math.min(1, ukeireCount / 50);
    return Number((0.12 + 0.11 * norm * turnFactor).toFixed(4));
  }
  if (shanten === 3) {
    const norm = Math.min(1, ukeireCount / 68);
    return Number((0.055 + 0.052 * norm * turnFactor).toFixed(4));
  }
  if (shanten === 4) {
    const norm = Math.min(1, ukeireCount / 85);
    return Number((0.022 + 0.024 * norm * turnFactor).toFixed(4));
  }
  return Number((0.01 + 0.008 * Math.min(1, ukeireCount / 100)).toFixed(4));
}

/**
 * Evaluates shape quality & floating-tile connectivity of a 16-tile post-discard hand:
 * - Strongly penalizes keeping isolated guest winds (客風孤張 e.g. 南/西 when not seat/round wind)
 * - Prefers keeping connected middle suited tiles (e.g. 4索 next to 12索) and ryanmen shapes over 1/9 or honors
 */
function computeShapeQualityBonus(
  concealed16: readonly StandardTileId[],
  seatWind: SeatIndex,
  roundWind: WindId,
): number {
  const counts = countsFromIds(concealed16);
  const myWindIdx = tileToIndex(seatWindTile(seatWind));
  const roundWindIdx = tileToIndex(roundWind);
  let bonus = 0;

  // 1. Honor tiles: isolated guest winds are dead weight; value honors slightly better; pairs/triplets good
  for (let i = 27; i < 34; i++) {
    const c = counts[i]!;
    if (c === 1) {
      const isValueHonor = i >= 31 || i === myWindIdx || i === roundWindIdx;
      bonus -= isValueHonor ? 0.35 : 0.95; // Guest wind孤張 is strictly weaker than suited tiles!
    } else if (c === 2) {
      const isValueHonor = i >= 31 || i === myWindIdx || i === roundWindIdx;
      bonus += isValueHonor ? 0.35 : 0.05;
    }
  }

  // 2. Suited tiles: reward ryanmen (23..78) & middle connectivity (3..7), penalize isolated 1/9 slightly
  for (let s = 0; s < 3; s++) {
    const base = s * 9;
    for (let r = 0; r < 9; r++) {
      const c = counts[base + r]!;
      if (c === 0) continue;
      const hasLeft1 = r > 0 && counts[base + r - 1]! > 0;
      const hasRight1 = r < 8 && counts[base + r + 1]! > 0;
      const hasLeft2 = r > 1 && counts[base + r - 2]! > 0;
      const hasRight2 = r < 7 && counts[base + r + 2]! > 0;

      // Ryanmen connection (ranks 2..8 adjacent)
      if (r >= 1 && r <= 6 && counts[base + r]! > 0 && counts[base + r + 1]! > 0) {
        bonus += 0.25;
      }

      // Single floating suited tile quality (3..7 > 2/8 > 1/9)
      if (c === 1 && !hasLeft1 && !hasRight1) {
        const hasTwoGap = hasLeft2 || hasRight2;
        if (r === 0 || r === 8) {
          bonus += hasTwoGap ? -0.1 : -0.45;
        } else if (r === 1 || r === 7) {
          bonus += hasTwoGap ? 0.15 : -0.15;
        } else {
          // Center tiles 3..7 (e.g. 4索 near 2索!) have massive ryanmen upgrade potential!
          bonus += hasTwoGap ? 0.35 : 0.08;
        }
      }
    }
  }

  return bonus;
}

/**
 * Full Min/Max EV Discard Analysis for a 17-tile hand (or post-draw turn).
 */
export function analyzeDiscardOptions(ctx: CoachContext): DiscardAdviceReport {
  const config = ctx.config ?? DEFAULT_RULES_CONFIG;
  const style = STYLE_MODIFIERS[ctx.botStyle ?? 'balanced'];
  const threats = analyzeOpponentThreats(
    ctx.opponents,
    ctx.heroSeat,
    ctx.laDebts,
    config.baseFaan,
    ctx.wallRemaining,
  );
  const maxThreat = Math.max(0, ...threats.map((t) => t.threatScore));
  const maxLaExposure = Math.max(0, ...threats.map((t) => t.laMultiplierImpact));

  // Deduplicate candidate tiles to discard
  const uniqueTiles = [...new Set(ctx.concealed)];
  const candidates: DiscardEvaluation[] = [];
  const heroDiscardSet = new Set(ctx.heroDiscards ?? []);

  for (const tile of uniqueTiles) {
    const idx = ctx.concealed.indexOf(tile);
    const after16 = ctx.concealed.slice(0, idx).concat(ctx.concealed.slice(idx + 1));

    const uke = computeUkeire(after16, ctx.declaredMelds.length, ctx.visibleCounts);
    // Per-tile Furiten (HK-TW): previously discarded wait tiles cannot be won on (neither Ron nor self-draw),
    // while OTHER waits in the same hand remain legal and winnable!
    const effectiveUkeireTiles =
      config.strictFuriten && uke.shanten === 0
        ? uke.improvingTiles.filter((u) => u.tile !== tile && !heroDiscardSet.has(u.tile))
        : uke.improvingTiles;
    const effectiveUkeireCount =
      config.strictFuriten && uke.shanten === 0
        ? effectiveUkeireTiles.reduce((s, u) => s + u.remaining, 0)
        : uke.totalRemaining;
    const isAllFuritenTenpai =
      config.strictFuriten && uke.shanten === 0 && effectiveUkeireTiles.length === 0;
    const hasPartialFuriten =
      config.strictFuriten &&
      uke.shanten === 0 &&
      effectiveUkeireTiles.length > 0 &&
      effectiveUkeireTiles.length < uke.improvingTiles.length;

    const secondOrder = computeSecondOrderQuality(after16, ctx.declaredMelds.length, ctx.visibleCounts, uke);
    const { expectedFaan: rawExpectedFaan, patterns } = estimateExpectedWinFaan(
      after16,
      ctx,
      uke.shanten,
      uke.bestShape,
      effectiveUkeireTiles,
    );
    const expectedFaan = isAllFuritenTenpai ? 0 : rawExpectedFaan;
    const winProb = isAllFuritenTenpai
      ? 0.001
      : estimateWinProbability(uke.shanten, effectiveUkeireCount, ctx.wallRemaining);
    const safety = evaluateTileSafety(
      tile,
      ctx.opponents,
      threats,
      ctx.visibleCounts,
      ctx.allTableDiscardsAfterTing,
    );

    // Count 對對胡 Pong acceleration when committed to open triplets (can Pong pairs from ALL 3 opponents!)
    let toitoiPongBoost = 0;
    if (ctx.declaredMelds.length >= 2 && ctx.declaredMelds.every(isTripletOrKong)) {
      const afterCounts = countsFromIds(after16);
      let cTrips = 0;
      let cPairs = 0;
      for (let i = 0; i < 34; i++) {
        if (afterCounts[i]! >= 3) cTrips++;
        else if (afterCounts[i] === 2) cPairs++;
      }
      const totTrips = ctx.declaredMelds.length + cTrips;
      const toitoiSh = 10 - 2 * totTrips - Math.min(cPairs, Math.max(0, 6 - totTrips));
      if (toitoiSh <= 1) {
        // Each live pair is pongable from 3 opponents (~3x speed) AND preserves 對對胡 (+30番)
        toitoiPongBoost = cPairs * 1.15;
      }
    }

    // Core Min/Max Net EV Formula:
    // 1. Expected Win Value: P(win) * E[WinValue] (strictly monotonic in shanten!)
    // 2. Shanten Progression Base: strong step per shanten so AI never backslides unless chasing big faan or folding
    // 3. Normalized Ukeire + 2nd-order + Shape Quality + Toitoi Pong Boost
    const ukeScale = [16, 32, 50, 68, 85, 100][Math.min(5, Math.max(0, uke.shanten))]!;
    const normUke = Math.min(1.35, effectiveUkeireCount / ukeScale);
    const norm2nd = uke.shanten >= 1 && uke.shanten <= 3 ? Math.min(1.2, secondOrder / 36) : 0;
    const shapeQuality = computeShapeQualityBonus(after16, ctx.seatWind, ctx.roundWind);
    // Rigid special shapes (十六不搭 / 十三么) at shanten >= 3 require exact missing honors/terminals and rarely complete
    const rigidSpecialPenalty =
      (uke.bestShape === 'shiliubuda' || uke.bestShape === 'shisanyao') && uke.shanten >= 3
        ? uke.shanten >= 4
          ? 2.4
          : 1.4
        : 0;

    // If ALL wait tiles were previously discarded, tenpai cannot win -> penalize heavily so hero/bots pivot!
    const furitenPenalty = isAllFuritenTenpai ? 12.0 : 0;

    const offenseEv =
      winProb * expectedFaan * style.attack +
      Math.max(0, 6 - uke.shanten) * 3.2 -
      rigidSpecialPenalty -
      furitenPenalty +
      normUke * (uke.shanten <= 1 ? 3.8 : 2.6) +
      norm2nd * 1.1 +
      shapeQuality +
      toitoiPongBoost;

    // Extra defense urgency when hero is far from tenpai while opponent is threatening / Ting / holding La
    const defenseMultiplier =
      style.defense *
      (uke.shanten >= 3 && maxThreat >= 0.65
        ? 1.85
        : uke.shanten === 2 && maxThreat >= 0.75
          ? 1.5
          : uke.shanten === 0
            ? 0.85
            : 1.15);

    // Opportunity cost of folding when NOT tenpai: avoiding deal-in is worth even more if wall is shallow
    const defenseCost = safety.expectedDealInLoss * defenseMultiplier * (ctx.wallRemaining <= 24 ? 1.25 : 1.0);

    // Fresh-tile 3-in-a-row follow cash rule (跟打/圍打):
    // - Count === 3 (hero is 4th player): following avoids -15 penalty AND earns +5 from 1st player (+20 cash swing!)
    // - Count === 2 (hero is 3rd player): following earns +5 cash whether 4th player follows or not!
    let genDaCashEv = 0;
    let genDaTag = '';
    if (
      config.enableInstantCash &&
      ctx.freshDiscardStreak &&
      ctx.freshDiscardStreak.expectedNextSeat === ctx.heroSeat &&
      ctx.freshDiscardStreak.tile === tile
    ) {
      const genDaFaan = getFaanValue('cash_gen_da', config);
      if (ctx.freshDiscardStreak.count === 3 && genDaFaan > 0) {
        genDaCashEv = genDaFaan * 4 * 0.9; // +18 EV swing (+5 gain vs -15 loss)
        genDaTag = `跟打避賠(+${genDaFaan * 4})`;
      } else if (ctx.freshDiscardStreak.count === 2 && genDaFaan > 0) {
        genDaCashEv = genDaFaan * 0.85; // guaranteed +5 cash unless claimed
        genDaTag = `三連跟打(+${genDaFaan})`;
      }
    }

    // Slight shape preference bonus for flexible center tiles & keeping pairs when appropriate
    const netEv = Number((offenseEv - defenseCost + genDaCashEv).toFixed(2));

    const tags: string[] = [];
    if (genDaTag) tags.push(genDaTag);
    if (isAllFuritenTenpai) tags.push('振聽(不可胡)');
    else if (uke.shanten === 0) tags.push(`聽牌 (${effectiveUkeireCount}張)`);
    else tags.push(`${uke.shanten}向聽 · ${uke.totalRemaining}張`);
    if (hasPartialFuriten) tags.push('部分曾打禁胡');
    if (safety.safetyTags.length > 0) tags.push(safety.safetyTags[0]!);
    if (safety.dangerScore >= 40) tags.push(`危險度 ${safety.dangerScore}%`);

    let reasonZh = '';
    if (isAllFuritenTenpai) {
      reasonZh = `切 ${TILE_SHORT_ZH[tile]} 所有待牌均曾打過（不可食胡亦不可自摸），建議改聽其他牌型`;
    } else if (uke.shanten === 0) {
      reasonZh = `切 ${TILE_SHORT_ZH[tile]} 即聽牌，可胡有效張 ${effectiveUkeireCount} 枚，預期價值約 ${Math.round(expectedFaan)} 分${hasPartialFuriten ? '（已扣除曾打過之禁胡待牌）' : ''}`;
    } else if (safety.dangerScore <= 12 && maxThreat >= 0.65 && uke.shanten >= 2) {
      reasonZh = `對手進攻壓力高，切 ${TILE_SHORT_ZH[tile]} 安全避銃 (${safety.safetyTags.join('、') || '低風險'})`;
    } else {
      reasonZh = `切 ${TILE_SHORT_ZH[tile]} 維持 ${uke.shanten} 向聽，保留 ${uke.totalRemaining} 枚進張${patterns[0] ? `，朝 ${patterns[0]} 發展` : ''}`;
    }

    candidates.push({
      tile,
      shanten: uke.shanten,
      bestShape: uke.bestShape,
      ukeireCount: effectiveUkeireCount,
      ukeireTiles: effectiveUkeireTiles,
      secondOrderQuality: Number(secondOrder.toFixed(1)),
      expectedWinFaan: expectedFaan,
      winProbability: Number(winProb.toFixed(3)),
      safety,
      netEv,
      targetPatterns: patterns,
      tags,
      reasonZh,
    });
  }

  candidates.sort((a, b) => {
    if (Math.abs(b.netEv - a.netEv) >= 0.005) return b.netEv - a.netEv;
    if (a.safety.expectedDealInLoss !== b.safety.expectedDealInLoss) {
      return a.safety.expectedDealInLoss - b.safety.expectedDealInLoss;
    }
    if (a.safety.dealInProb !== b.safety.dealInProb) {
      return a.safety.dealInProb - b.safety.dealInProb;
    }
    if (a.shanten !== b.shanten) return a.shanten - b.shanten;
    return b.ukeireCount - a.ukeireCount;
  });
  const bestDiscard = candidates[0]!;
  const safestDiscard = [...candidates].sort((a, b) => {
    if (a.safety.expectedDealInLoss !== b.safety.expectedDealInLoss) {
      return a.safety.expectedDealInLoss - b.safety.expectedDealInLoss;
    }
    return a.safety.dealInProb - b.safety.dealInProb;
  })[0]!;
  const mostEfficientDiscard = [...candidates].sort((a, b) => {
    if (a.shanten !== b.shanten) return a.shanten - b.shanten;
    if (b.ukeireCount !== a.ukeireCount) return b.ukeireCount - a.ukeireCount;
    return b.secondOrderQuality - a.secondOrderQuality;
  })[0]!;

  // Determine overall tactical stance (攻守判定)
  let stance: TacticalStance = 'balanced_push';
  let stanceLabelZh = '平衡推進';
  let stanceSummaryZh = '牌效與安全兼顧，優先最大化進張與番數期望值。';

  const bestShanten = mostEfficientDiscard.shanten;
  const bestIsFuriten = bestDiscard.tags.includes('振聽(不可胡)');
  const hasLiveTenpai = bestShanten === 0 && mostEfficientDiscard.ukeireCount > 0 && !bestIsFuriten;
  if (hasLiveTenpai && (maxThreat < 0.75 || bestDiscard.expectedWinFaan >= 22)) {
    stance = 'all_in_attack';
    stanceLabelZh = '全攻對日';
    stanceSummaryZh = `已達聽牌且打點充足（約 ${Math.round(bestDiscard.expectedWinFaan)} 分期望），優先爭取自摸收三家或食胡。`;
  } else if (
    (maxThreat >= 0.8 && bestShanten >= 2) ||
    (maxLaExposure >= 15 && maxThreat >= 0.65 && bestShanten >= 2)
  ) {
    stance = 'full_fold';
    stanceLabelZh = '全守棄和';
    stanceSummaryZh =
      maxLaExposure >= 15
        ? `對方威脅極高且身負拉數風險（加權損失 +${maxLaExposure}），自身尚有 ${bestShanten} 向聽，強烈建議切安全現物避銃！`
        : `他家已報聽或逼近聽牌，自身尚有 ${bestShanten} 向聽，建議優先切安全牌棄和保分。`;
  } else if (maxThreat >= 0.6 && bestShanten >= 1) {
    stance = 'cautious_pivot';
    stanceLabelZh = '兜牌攻守';
    stanceSummaryZh = '場上存在一定放銃風險，優先切較安全張並保留進張，避免硬衝高危生張。';
  }

  // Evaluate Ting (報聽 +5番) recommendation if bestDiscard reaches non-Furiten Tenpai and hero hasn't Ting'd yet
  let tingRecommendation: TingRecommendation | undefined;
  if (!ctx.declaredTing && bestDiscard.shanten === 0 && !bestIsFuriten) {
    const idx = ctx.concealed.indexOf(bestDiscard.tile);
    const after16 = ctx.concealed.slice(0, idx).concat(ctx.concealed.slice(idx + 1));
    tingRecommendation = evaluateTingDecision(after16, ctx, bestDiscard.ukeireTiles, threats);
  }

  return {
    stance,
    stanceLabelZh,
    stanceSummaryZh,
    threats,
    candidates,
    bestDiscard,
    safestDiscard,
    mostEfficientDiscard,
    tingRecommendation,
  };
}

/**
 * Evaluates whether declaring 聽牌 (報聽 +5番, locks hand & prevents folding) beats staying silent (默聽).
 */
export function evaluateTingDecision(
  concealed16: readonly StandardTileId[],
  ctx: CoachContext,
  ukeireTiles: readonly UkeireTile[],
  threats: readonly OpponentThreatRead[],
): TingRecommendation {
  const config = ctx.config ?? DEFAULT_RULES_CONFIG;
  const isTianDiEligible =
    ctx.totalTableDiscards <= 3 &&
    ctx.declaredMelds.length === 0 &&
    ctx.opponents.every((o) => o.melds.length === 0 && o.discards.length <= 1);
  const tingBonus = isTianDiEligible ? getFaanValue('tian_di_ting', config) : getFaanValue('ting_pai', config);
  const yiFaBonus = getFaanValue('yi_fa', config);
  const waits = findWinningWaits(concealed16, ctx.declaredMelds);
  const waitCopiesRemaining = ukeireTiles.reduce((s, u) => s + u.remaining, 0);

  if (waits.length === 0) {
    return {
      canTing: false,
      shouldTing: false,
      tingEv: 0,
      silentEv: 0,
      waits: [],
      waitCopiesRemaining: 0,
      avgFaanWithTing: 0,
      avgFaanSilent: 0,
      reasonZh: '尚未聽牌',
    };
  }

  const baseEval = estimateExpectedWinFaan(concealed16, ctx, 0, 'standard', ukeireTiles);
  const avgFaanSilent = baseEval.expectedFaan;
  // Probability of hitting 一發 (+5) within 1 turn cycle scales with remaining wait copies
  const pYiFa = Math.min(0.32, (waitCopiesRemaining * 3.5) / Math.max(24, ctx.wallRemaining));
  const avgFaanWithTing = avgFaanSilent + (tingBonus + pYiFa * yiFaBonus) * 1.5;

  const winProbSilent = estimateWinProbability(0, waitCopiesRemaining, ctx.wallRemaining);
  // Declaring Ting alerts opponents slightly (they defend harder -> ~12% lower ron rate)
  const winProbTing = winProbSilent * 0.88;

  // Risk of locking hand when opponents are threatening (cannot fold dangerous draws!)
  const maxThreat = Math.max(0, ...threats.map((t) => t.threatScore));
  const maxLoss = Math.max(10, ...threats.map((t) => t.estimatedFaan + t.laMultiplierImpact));
  const lockRiskScale = isTianDiEligible ? 0.4 : 1.0;
  const lockRiskPenalty = maxThreat * 0.22 * maxLoss * (ctx.wallRemaining > 20 ? 1.1 : 0.7) * lockRiskScale;

  // Flexibility bonus of staying silent if hand has very narrow waits with plenty of wall left to upgrade
  const badWaitPenalty = isTianDiEligible
    ? 0
    : waitCopiesRemaining <= 2 && ctx.wallRemaining > 28
      ? 2.5
      : waitCopiesRemaining === 3 && ctx.wallRemaining > 36
        ? 1.0
        : 0;

  const tingEv = Number((winProbTing * avgFaanWithTing - lockRiskPenalty).toFixed(2));
  const silentEv = Number((winProbSilent * avgFaanSilent + badWaitPenalty).toFixed(2));
  const shouldTing = tingEv > silentEv;

  const tingLabel = isTianDiEligible ? `天/地聽 (+${tingBonus}番)` : `報聽 (+${tingBonus}番)`;
  const reasonZh = shouldTing
    ? `剩餘 ${waitCopiesRemaining} 枚聽張，宣告${tingLabel}（自摸更收三家），期望值 +${(tingEv - silentEv).toFixed(1)} 優於默聽。`
    : waitCopiesRemaining <= 3
      ? `聽張僅餘 ${waitCopiesRemaining} 枚偏窄，鎖死手牌風險大，建議默聽保留轉張或棄和彈性。`
      : `對手攻勢威脅較大，宣告報聽將無法轉張棄和，建議默聽保持攻守主動權。`;

  return {
    canTing: true,
    shouldTing,
    tingEv,
    silentEv,
    waits,
    waitCopiesRemaining,
    avgFaanWithTing: Number(avgFaanWithTing.toFixed(1)),
    avgFaanSilent: Number(avgFaanSilent.toFixed(1)),
    reasonZh,
  };
}

/**
 * Evaluates Call decisions (過水 vs 上 / 碰 / 明槓 / 暗槓 / 加槓) with exact HK-TW EV math!
 */
export function analyzeCallOptions(ctx: CoachContext, options: readonly CallOption[]): CallAdviceReport {
  const config = ctx.config ?? DEFAULT_RULES_CONFIG;
  const results: CallEvaluation[] = [];
  const isSelfTurn = options.some((o) => o.kind === 'an_kong' || o.kind === 'add_kong');

  for (const opt of options) {
    if (opt.kind === 'pass') {
      if (isSelfTurn) {
        // P1-5: For self-turn an_kong / add_kong, ctx.concealed has 3n+2 tiles (17-tile equivalent),
        // so evaluate the pass baseline by choosing the best discard via analyzeDiscardOptions!
        const best = analyzeDiscardOptions(ctx).bestDiscard;
        results.push({
          option: opt,
          netEv: best.netEv,
          shantenAfter: best.shanten,
          bestShapeAfter: best.bestShape,
          ukeireAfter: best.ukeireCount,
          expectedFaanAfter: best.expectedWinFaan,
          instantCashBonus: 0,
          bestDiscardAfter: best.tile,
          reasonZh: `不開槓改切 ${TILE_SHORT_ZH[best.tile]}，維持 ${best.shanten === 0 ? '聽牌' : `${best.shanten} 向聽`}（${best.ukeireCount} 枚）`,
        });
        continue;
      }

      // Evaluate current 16-tile hand with the exact same calibrated offenseEv scale as discard analysis!
      const uke = computeUkeire(ctx.concealed, ctx.declaredMelds.length, ctx.visibleCounts);
      const secondOrder = computeSecondOrderQuality(ctx.concealed, ctx.declaredMelds.length, ctx.visibleCounts, uke);
      const { expectedFaan } = estimateExpectedWinFaan(
        ctx.concealed,
        ctx,
        uke.shanten,
        uke.bestShape,
        uke.improvingTiles,
      );
      const winProb = estimateWinProbability(uke.shanten, uke.totalRemaining, ctx.wallRemaining);
      const style = STYLE_MODIFIERS[ctx.botStyle ?? 'balanced'];
      const ukeScale = [16, 32, 50, 68, 85, 100][Math.min(5, Math.max(0, uke.shanten))]!;
      const normUke = Math.min(1.35, uke.totalRemaining / ukeScale);
      const norm2nd = uke.shanten >= 1 && uke.shanten <= 3 ? Math.min(1.2, secondOrder / 36) : 0;
      const shapeQuality = computeShapeQualityBonus(ctx.concealed, ctx.seatWind, ctx.roundWind);
      const rigidSpecialPenalty =
        (uke.bestShape === 'shiliubuda' || uke.bestShape === 'shisanyao') && uke.shanten >= 3
          ? uke.shanten >= 4
            ? 2.4
            : 1.4
          : 0;
      const netEv = Number(
        (
          winProb * expectedFaan * style.attack +
          Math.max(0, 6 - uke.shanten) * 3.2 -
          rigidSpecialPenalty +
          normUke * (uke.shanten <= 1 ? 3.8 : 2.6) +
          norm2nd * 1.1 +
          shapeQuality
        ).toFixed(2),
      );
      results.push({
        option: opt,
        netEv,
        shantenAfter: uke.shanten,
        bestShapeAfter: uke.bestShape,
        ukeireAfter: uke.totalRemaining,
        expectedFaanAfter: expectedFaan,
        instantCashBonus: 0,
        reasonZh:
          ctx.declaredMelds.every((m) => !m.open)
            ? `保持門前清（門清自摸高達 ${getFaanValue('men_qing_zi_mo', config)} 番）與防守手牌彈性`
            : `保留手牌結構，維持 ${uke.shanten} 向聽（${uke.totalRemaining} 枚進張）`,
      });
      continue;
    }

    // Simulate applying the claim
    const nextConcealed = [...ctx.concealed];
    const nextMelds = [...ctx.declaredMelds];
    let instantCashBonus = 0;

    if (opt.kind === 'pung') {
      for (let k = 0; k < 2; k++) {
        const idx = nextConcealed.indexOf(opt.tile);
        if (idx >= 0) nextConcealed.splice(idx, 1);
      }
      nextMelds.push({ kind: 'pung', tiles: [opt.tile, opt.tile, opt.tile], open: true, claimedTile: opt.tile });
    } else if (opt.kind === 'chow' && opt.chowTiles) {
      let skippedClaimed = false;
      for (const t of opt.chowTiles) {
        if (!skippedClaimed && t === opt.tile) {
          skippedClaimed = true;
          continue;
        }
        const idx = nextConcealed.indexOf(t);
        if (idx >= 0) nextConcealed.splice(idx, 1);
      }
      nextMelds.push({ kind: 'chow', tiles: [...opt.chowTiles], open: true, claimedTile: opt.tile });
    } else if (opt.kind === 'ming_kong') {
      for (let k = 0; k < 3; k++) {
        const idx = nextConcealed.indexOf(opt.tile);
        if (idx >= 0) nextConcealed.splice(idx, 1);
      }
      nextMelds.push({
        kind: 'ming_kong',
        tiles: [opt.tile, opt.tile, opt.tile, opt.tile],
        open: true,
        claimedTile: opt.tile,
      });
    } else if (opt.kind === 'an_kong') {
      for (let k = 0; k < 4; k++) {
        const idx = nextConcealed.indexOf(opt.tile);
        if (idx >= 0) nextConcealed.splice(idx, 1);
      }
      nextMelds.push({
        kind: 'an_kong',
        tiles: [opt.tile, opt.tile, opt.tile, opt.tile],
        open: false,
      });
      // Instant cash bonus! 暗槓 每家5番 x 3 = 15番 immediate guaranteed profit (per Note 6: only if wall > 0)
      if (config.enableInstantCash && ctx.wallRemaining > 0) {
        instantCashBonus = getFaanValue('cash_an_gang', config) * 3;
      }
    } else if (opt.kind === 'add_kong') {
      const idx = nextConcealed.indexOf(opt.tile);
      if (idx >= 0) nextConcealed.splice(idx, 1);
      const mIdx = nextMelds.findIndex((m) => m.kind === 'pung' && m.open && m.tiles[0] === opt.tile);
      if (mIdx >= 0) {
        nextMelds[mIdx] = {
          kind: 'add_kong',
          tiles: [opt.tile, opt.tile, opt.tile, opt.tile],
          open: true,
          claimedTile: opt.tile,
        };
      }
    }

    // For chow/pung, player must discard 1 tile -> evaluate best discard using analyzeDiscardOptions!
    if (opt.kind === 'chow' || opt.kind === 'pung') {
      const subReport = analyzeDiscardOptions({
        ...ctx,
        concealed: nextConcealed,
        declaredMelds: nextMelds,
      });
      const best = subReport.bestDiscard;
      // Penalty for breaking 門前清 (losing 門清自摸 8番 & defensive flexibility).
      // Value-honor pungs (三元牌 / 正圈風 / 正位風) lock in immediate guaranteed faan (+2..+3) and speed,
      // so they carry a much smaller opening penalty than a 0-faan chow breaking a clean 平胡 hand!
      const wasConcealed = ctx.declaredMelds.every((m) => !m.open);
      const isValueHonorPung =
        opt.kind === 'pung' &&
        (isDragonTile(opt.tile) ||
          opt.tile === ctx.roundWind ||
          opt.tile === seatWindTile(ctx.seatWind));
      const openInfoPenalty = !wasConcealed
        ? 0.5
        : best.shanten === 0
          ? isValueHonorPung
            ? 0.6
            : 1.5
          : isValueHonorPung
            ? 1.1
            : best.shanten >= 3
              ? 2.2 + (ctx.wallRemaining >= 45 ? 0.9 : 0)
              : 3.8 + (ctx.wallRemaining >= 45 ? 1.8 : 0);
      const netEv = Number((best.netEv - openInfoPenalty).toFixed(2));
      results.push({
        option: opt,
        netEv,
        shantenAfter: best.shanten,
        bestShapeAfter: best.bestShape,
        ukeireAfter: best.ukeireCount,
        expectedFaanAfter: best.expectedWinFaan,
        instantCashBonus: 0,
        bestDiscardAfter: best.tile,
        reasonZh:
          best.shanten === 0
            ? `${opt.labelZh}後切 ${TILE_SHORT_ZH[best.tile]} 立即聽牌（${best.ukeireCount} 枚，預期 ${Math.round(best.expectedWinFaan)} 分）`
            : isValueHonorPung
              ? `${opt.labelZh}鎖定役牌番數並大幅加速，切 ${TILE_SHORT_ZH[best.tile]}（${best.shanten} 向聽，${best.ukeireCount} 枚進張）`
              : `${opt.labelZh}後推進至 ${best.shanten} 向聽（切 ${TILE_SHORT_ZH[best.tile]}，${best.ukeireCount} 枚進張）`,
      });
    } else {
      // Kong draws a replacement tile before discarding -> evaluate current reduced hand + draw value + instant cash!
      const uke = computeUkeire(nextConcealed, nextMelds.length, ctx.visibleCounts);
      const { expectedFaan } = estimateExpectedWinFaan(
        nextConcealed,
        { ...ctx, declaredMelds: nextMelds },
        uke.shanten,
        uke.bestShape,
        uke.improvingTiles,
      );
      const winProb = estimateWinProbability(uke.shanten, uke.totalRemaining, Math.max(0, ctx.wallRemaining - 1));
      const kongExtraFaan = opt.kind === 'an_kong' ? getFaanValue('an_gang', config) : getFaanValue('ming_gang', config);
      // When shanten === 0, scoreWinningHand inside estimateExpectedWinFaan ALREADY scores an_gang / ming_gang!
      const extraHeuristicFaan = uke.shanten >= 1 ? kongExtraFaan * 1.5 : 0;
      const style = STYLE_MODIFIERS[ctx.botStyle ?? 'balanced'];
      const ukeScale = [16, 32, 50, 68, 85, 100][Math.min(5, Math.max(0, uke.shanten))]!;
      const normUke = Math.min(1.35, uke.totalRemaining / ukeScale);
      const shapeQuality = computeShapeQualityBonus(nextConcealed, ctx.seatWind, ctx.roundWind);
      const netEv = Number(
        (
          winProb * (expectedFaan + extraHeuristicFaan) * style.attack +
          instantCashBonus * 0.85 + // guaranteed cash bonus is huge!
          Math.max(0, 6 - uke.shanten) * 3.2 +
          normUke * (uke.shanten <= 1 ? 3.8 : 2.6) +
          shapeQuality
        ).toFixed(2),
      );
      results.push({
        option: opt,
        netEv,
        shantenAfter: uke.shanten,
        bestShapeAfter: uke.bestShape,
        ukeireAfter: uke.totalRemaining,
        expectedFaanAfter: Number((expectedFaan + (uke.shanten >= 1 ? kongExtraFaan : 0)).toFixed(1)),
        instantCashBonus,
        reasonZh:
          instantCashBonus > 0
            ? `開暗槓即時收現金獎 ${instantCashBonus} 分（三家各${getFaanValue('cash_an_gang', config)}番），且不破門清並加 2 番！`
            : `開槓補牌加 ${kongExtraFaan} 番並有機會槓摸 (+2番)`,
      });
    }
  }

  results.sort((a, b) => b.netEv - a.netEv);
  const bestOption = results[0]!;
  const passEval = results.find((r) => r.option.kind === 'pass');
  const diff = passEval ? bestOption.netEv - passEval.netEv : 0;

  const summaryZh =
    bestOption.option.kind === 'pass'
      ? `建議過水！${bestOption.reasonZh}。`
      : `建議 ${bestOption.option.labelZh}（期望值領先過水 +${diff.toFixed(1)}），${bestOption.reasonZh}。`;

  return { options: results, bestOption, summaryZh };
}

// ============================================================
// Mistake Grading & Decision Review (牌譜覆盤診斷)
// ============================================================

export type DecisionGrade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface DecisionRecord {
  turn: number;
  kind: 'discard' | 'call' | 'ting';
  chosenLabel: string;
  bestLabel: string;
  chosenEv: number;
  bestEv: number;
  evLoss: number;
  grade: DecisionGrade;
  category: 'efficiency' | 'defense' | 'value' | 'call';
  explanationZh: string;
  handSnapshot: StandardTileId[];
  meldsSnapshot: Meld[];
  wallRemaining: number;
  stanceLabelZh: string;
}

export function gradeEvLoss(evLoss: number): DecisionGrade {
  if (evLoss <= 0.4) return 'S';
  if (evLoss <= 1.6) return 'A';
  if (evLoss <= 3.5) return 'B';
  if (evLoss <= 6.5) return 'C';
  return 'D';
}

export function computeAccuracyScore(records: readonly DecisionRecord[]): {
  score: number;
  grade: DecisionGrade;
  totalEvLoss: number;
  blunders: number;
  perfectMoves: number;
} {
  if (records.length === 0) {
    return { score: 100, grade: 'S', totalEvLoss: 0, blunders: 0, perfectMoves: 0 };
  }
  const totalEvLoss = records.reduce((s, r) => s + r.evLoss, 0);
  const avgLoss = totalEvLoss / records.length;
  const score = Math.max(0, Math.min(100, Math.round(100 - avgLoss * 11)));
  const grade: DecisionGrade =
    score >= 92 ? 'S' : score >= 82 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : 'D';
  const blunders = records.filter((r) => r.grade === 'C' || r.grade === 'D').length;
  const perfectMoves = records.filter((r) => r.grade === 'S').length;
  return {
    score,
    grade,
    totalEvLoss: Number(totalEvLoss.toFixed(1)),
    blunders,
    perfectMoves,
  };
}

// ============================================================
// Pre-Hand Tile Swap (換牌) Strategy Recommender & Bot Logic
// ============================================================

export interface SwapRecommendation {
  indices: number[]; // indices in concealed16 to swap out
  tiles: StandardTileId[];
  strategyLabelZh: string;
  reasonZh: string;
}

/**
 * Recommends the best `swapCount` (3..6) tiles to swap out of a 16-tile hand before Turn 1.
 * Models realistic human-table play:
 * - Opponents rarely pass connected 面子/搭子 (they split 1-2 isolated tiles per suit for safety),
 *   so protecting your own completed melds/搭子/pairs is the default highest-EV line.
 * - Only commits to 混一色/清一色 when the hand ALREADY holds a monster flush skeleton (10+ in-suit / 11+ suited+honors).
 * - Actively avoids feeding opponents pairs, connected 搭子, or 3+ tiles of a single suit unless forced by a monster hand.
 */
export function recommendSwapTiles(params: {
  concealed16: readonly StandardTileId[];
  swapCount: number;
  seatWind: SeatIndex;
  roundWind: WindId;
  revealedFlowers: readonly BonusTileId[];
}): SwapRecommendation {
  const { concealed16, swapCount, seatWind, roundWind, revealedFlowers } = params;
  const k = Math.max(0, Math.min(swapCount, concealed16.length));
  if (k === 0) {
    return { indices: [], tiles: [], strategyLabelZh: '保留原手牌', reasonZh: '無須換牌' };
  }

  const counts = countsFromIds(concealed16);
  const myWindIdx = tileToIndex(seatWindTile(seatWind));
  const roundWindIdx = tileToIndex(roundWind);

  // Count how strongly each tile participates in completed melds / pairs / connected taatsu
  const baseKeepScore = (idxInHand: number): number => {
    const t = concealed16[idxInHand]!;
    const tIdx = tileToIndex(t);
    const c = counts[tIdx]!;
    const ps = parseSuited(t);

    if (!ps) {
      const isValue = tIdx >= 31 || tIdx === myWindIdx || tIdx === roundWindIdx;
      if (c >= 3) return isValue ? 11.0 : 9.5;
      if (c === 2) return isValue ? 7.0 : 4.8;
      return isValue ? 0.8 : -2.0; // isolated guest winds are safest/best to swap out
    }

    const base = ps.suitIndex * 9;
    const r = ps.rank - 1;
    const left1 = r > 0 ? counts[base + r - 1]! : 0;
    const right1 = r < 8 ? counts[base + r + 1]! : 0;
    const left2 = r > 1 ? counts[base + r - 2]! : 0;
    const right2 = r < 7 ? counts[base + r + 2]! : 0;

    let s = 0;
    if (c >= 3) s += 10.5;
    else if (c === 2) s += 6.2;

    // Completed sequence membership (e.g. 456) is VERY valuable since opponents won't pass you melds!
    const inSeq =
      (left1 > 0 && right1 > 0) ||
      (left1 > 0 && left2 > 0) ||
      (right1 > 0 && right2 > 0);
    if (inSeq) s += 7.5;
    else if (left1 > 0 || right1 > 0) s += r >= 1 && r <= 7 ? 5.0 : 3.2; // ryanmen vs penchan
    else if (left2 > 0 || right2 > 0) s += 2.2; // kanchan

    if (r >= 2 && r <= 6) s += 0.9;
    else if (r === 0 || r === 8) s -= 0.9;
    return s;
  };

  type StrategySpec = {
    label: string;
    defensiveSpreadWeight: number; // how strongly to avoid giving 3+ same suit / pairs / taatsu
    scoreTileKeep: (idxInHand: number) => number;
    bonusKept: (keptCounts: Uint8Array, keptTiles: StandardTileId[]) => number;
  };

  const suitZh: Record<Suit, string> = { wan: '萬子', tong: '筒子', suo: '索子' };
  const strategies: StrategySpec[] = [
    // 1. Default: Protect existing 面子/搭子 + safe scattered passing (1-2 per suit)
    {
      label: revealedFlowers.length === 0 ? '保留面子搭子 · 散換防餵牌' : '牌效保面子 · 散換防餵牌',
      defensiveSpreadWeight: 1.0,
      scoreTileKeep: (i) => {
        let s = baseKeepScore(i);
        if (revealedFlowers.length === 0 && isHonorTile(concealed16[i]!) && counts[tileToIndex(concealed16[i]!)] === 1) {
          s -= 1.8;
        }
        return s;
      },
      bonusKept: (keptCounts, keptTiles) => {
        const sh = standardShanten16(keptCounts, 0);
        const noHonors = keptTiles.every((t) => !isHonorTile(t));
        const allMiddle = keptTiles.every((t) => !isTerminalOrHonor(t));
        return (
          (10 - sh) * 3.0 +
          (revealedFlowers.length === 0 && noHonors ? 3.2 : 0) +
          (allMiddle ? 2.0 : 0)
        );
      },
    },
    // 2. Pairs / 八面聽嚦咕嚦咕 (60番) / 對對胡 (30番) — only when already pair-heavy (5+ pairs/triplets)!
    {
      label: '嚦咕嚦咕 (60番) 對子路線',
      defensiveSpreadWeight: 0.9,
      scoreTileKeep: (i) => {
        const c = counts[tileToIndex(concealed16[i]!)]!;
        if (c >= 3) return 11.5;
        if (c === 2) return 10.0;
        return baseKeepScore(i) * 0.35;
      },
      bonusKept: (keptCounts) => {
        let pairs = 0;
        let trips = 0;
        for (let i = 0; i < 34; i++) {
          if (keptCounts[i]! >= 3) trips++;
          else if (keptCounts[i] === 2) pairs++;
        }
        if (pairs + trips < 5) return -25;
        const liguSh = liguShanten16(keptCounts, 0);
        return pairs * 2.2 + trips * 2.8 + (10 - liguSh) * 2.2;
      },
    },
  ];

  // 2b. 混帶么 (20) / 全帶么 (40) / 花么九 (30+30):
  // Real human players heavily pass 1/9 terminals & honor tiles, so keeping a genuine 帶么 skeleton
  // (8+ terminals/honors and 12+ 1-3/7-9/honor tiles) and dumping 4/5/6 middle tiles is a realistic attack route!
  let rawTermHonor = 0;
  let rawDaiYaoFit = 0; // tiles that can belong to 帶么 groups: 1,2,3,7,8,9 or honors
  for (const t of concealed16) {
    if (isTerminalOrHonor(t)) {
      rawTermHonor++;
      rawDaiYaoFit++;
    } else {
      const ps = parseSuited(t);
      if (ps && (ps.rank <= 3 || ps.rank >= 7)) rawDaiYaoFit++;
    }
  }
  if (rawTermHonor >= 8 && rawDaiYaoFit >= 12) {
    const hasHonorsInHand = concealed16.some(isHonorTile);
    strategies.push({
      label: hasHonorsInHand ? '混帶么 / 花么九路線（收1·9·字）' : '全帶么路線（收1·9）',
      defensiveSpreadWeight: 0.85,
      scoreTileKeep: (i) => {
        const t = concealed16[i]!;
        if (isTerminalOrHonor(t)) return 9.5 + baseKeepScore(i) * 0.6;
        const ps = parseSuited(t);
        if (ps && (ps.rank === 2 || ps.rank === 3 || ps.rank === 7 || ps.rank === 8)) {
          // Keep 2/3 or 7/8 only if they connect toward a 123 or 789 terminal chow
          const base = ps.suitIndex * 9;
          const hasTermNeighbor =
            ps.rank <= 3 ? counts[base]! > 0 : counts[base + 8]! > 0;
          return (hasTermNeighbor ? 6.5 : 1.5) + baseKeepScore(i) * 0.4;
        }
        // 4, 5, 6 middle tiles can NEVER fit 帶么 -> swap them out first!
        return -10 + baseKeepScore(i) * 0.25;
      },
      bonusKept: (keptCounts, keptTiles) => {
        let keptMid = 0;
        let keptTermHonor = 0;
        for (const t of keptTiles) {
          if (isTerminalOrHonor(t)) keptTermHonor++;
          else {
            const ps = parseSuited(t);
            if (ps && ps.rank >= 4 && ps.rank <= 6) keptMid++;
          }
        }
        if (keptMid > 1 || keptTermHonor < 7) return -25;
        const sh = standardShanten16(keptCounts, 0);
        return (10 - sh) * 2.5 + (keptMid === 0 ? 6.0 : 2.0) + (keptTermHonor >= 9 ? 2.0 : 0);
      },
    });
  }

  // 3. 混一色 (30) & 清一色 (80) — ONLY when hand is ALREADY a monster flush skeleton!
  for (const suit of ['wan', 'tong', 'suo'] as const) {
    let rawInSuit = 0;
    let rawHonors = 0;
    for (const t of concealed16) {
      const ps = parseSuited(t);
      if (ps?.suit === suit) rawInSuit++;
      else if (isHonorTile(t)) rawHonors++;
    }

    if (rawInSuit >= 8 && rawInSuit + rawHonors >= 11) {
      strategies.push({
        label: `${suitZh[suit]}混一色大牌路線`,
        defensiveSpreadWeight: 0.45,
        scoreTileKeep: (i) => {
          const t = concealed16[i]!;
          const ps = parseSuited(t);
          if (ps && ps.suit === suit) return 11 + baseKeepScore(i);
          if (isHonorTile(t)) return 7.5 + baseKeepScore(i);
          return -10 + baseKeepScore(i) * 0.25;
        },
        bonusKept: (keptCounts, keptTiles) => {
          let offSuit = 0;
          for (const t of keptTiles) {
            const ps = parseSuited(t);
            if (ps && ps.suit !== suit) offSuit++;
          }
          if (offSuit > 1) return -25;
          const sh = standardShanten16(keptCounts, 0);
          return (10 - sh) * 2.3 + (offSuit === 0 ? 7.5 : 2.5);
        },
      });
    }

    if (rawInSuit >= 10) {
      strategies.push({
        label: `${suitZh[suit]}清一色大牌路線`,
        defensiveSpreadWeight: 0.35,
        scoreTileKeep: (i) => {
          const t = concealed16[i]!;
          const ps = parseSuited(t);
          if (ps && ps.suit === suit) return 13 + baseKeepScore(i);
          return -12 + baseKeepScore(i) * 0.2;
        },
        bonusKept: (keptCounts, keptTiles) => {
          let off = 0;
          for (const t of keptTiles) {
            const ps = parseSuited(t);
            if (!ps || ps.suit !== suit) off++;
          }
          if (off > 1) return -25;
          const sh = standardShanten16(keptCounts, 0);
          return (10 - sh) * 2.4 + (off === 0 ? 11.0 : 4.5);
        },
      });
    }
  }

  let bestScore = -Infinity;
  let bestIndices: number[] = [];
  let bestLabel = strategies[0]!.label;

  for (const strat of strategies) {
    // Greedily pick k tiles to swap out so each pick balances attack & defense across suits, 么九/字, and 中張!
    const pickedIndices: number[] = [];
    const pickedSet = new Set<number>();
    const outSuitCounts: Record<Suit, number> = { wan: 0, tong: 0, suo: 0 };
    const outTileCounts = new Uint8Array(34);
    let outTermHonorCount = 0;
    let outMid456Count = 0;

    for (let step = 0; step < k; step++) {
      let bestIdx = -1;
      let lowestKeepCost = Infinity;

      for (let i = 0; i < concealed16.length; i++) {
        if (pickedSet.has(i)) continue;
        let cost = strat.scoreTileKeep(i);
        const t = concealed16[i]!;
        const tIdx = tileToIndex(t);
        const ps = parseSuited(t);

        if (strat.defensiveSpreadWeight > 0) {
          const w = strat.defensiveSpreadWeight;
          // Strongly discourage passing a pair (2+ identical tiles) to an opponent
          if (outTileCounts[tIdx]! >= 1) cost += 4.5 * w;
          if (ps) {
            // Discourage passing 3+ tiles of the same suit (aim for 1-2 per suit!)
            if (outSuitCounts[ps.suit] >= 2) cost += 3.8 * w * (outSuitCounts[ps.suit] - 1);
            // Discourage passing connected 搭子 (adjacent ranks in same suit)
            const base = ps.suitIndex * 9;
            const r = ps.rank - 1;
            if ((r > 0 && outTileCounts[base + r - 1]! > 0) || (r < 8 && outTileCounts[base + r + 1]! > 0)) {
              cost += 3.0 * w;
            }
            // Discourage dumping 3+ middle 4/5/6 tiles together (don't feed 斷么九/平胡 unless committing to 帶么)
            if (ps.rank >= 4 && ps.rank <= 6 && outMid456Count >= 2) {
              cost += 2.2 * w * (outMid456Count - 1);
            }
          }
          // Balance 么九/字 vs 中張: avoid dumping 4+ pure 1/9/honors in one go if isolated middle tiles exist (don't feed 帶么/十三么)
          if (isTerminalOrHonor(t) && outTermHonorCount >= 3) {
            cost += 2.4 * w * (outTermHonorCount - 2);
          }
        }

        if (cost < lowestKeepCost) {
          lowestKeepCost = cost;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        pickedIndices.push(bestIdx);
        pickedSet.add(bestIdx);
        const t = concealed16[bestIdx]!;
        outTileCounts[tileToIndex(t)]!++;
        if (isTerminalOrHonor(t)) outTermHonorCount++;
        const ps = parseSuited(t);
        if (ps) {
          outSuitCounts[ps.suit]++;
          if (ps.rank >= 4 && ps.rank <= 6) outMid456Count++;
        }
      }
    }

    const keptTiles: StandardTileId[] = [];
    for (let i = 0; i < concealed16.length; i++) {
      if (!pickedSet.has(i)) keptTiles.push(concealed16[i]!);
    }

    const keptCounts = countsFromIds(keptTiles);
    let score = strat.bonusKept(keptCounts, keptTiles);

    // Final defensive passing penalty (feeding pairs / connected 搭子 / 3+ same suit / extreme 么九 or 中張 dump)
    let feedPenalty = 0;
    for (const s of ['wan', 'tong', 'suo'] as const) {
      if (outSuitCounts[s] >= 3) feedPenalty += (outSuitCounts[s] - 2) * 2.4;
    }
    for (let i = 0; i < 34; i++) {
      if (outTileCounts[i]! >= 2) feedPenalty += 3.5;
    }
    for (let s = 0; s < 3; s++) {
      for (let r = 0; r < 8; r++) {
        if (outTileCounts[s * 9 + r]! > 0 && outTileCounts[s * 9 + r + 1]! > 0) {
          feedPenalty += 2.2;
        }
      }
    }
    if (outTermHonorCount >= 4) feedPenalty += (outTermHonorCount - 3) * 1.2;
    if (outMid456Count >= 3) feedPenalty += (outMid456Count - 2) * 1.2;
    score -= feedPenalty * strat.defensiveSpreadWeight;

    if (score > bestScore) {
      bestScore = score;
      bestIndices = [...pickedIndices].sort((a, b) => a - b);
      bestLabel = strat.label;
    }
  }

  const chosenTiles = bestIndices.map((i) => concealed16[i]!);
  return {
    indices: bestIndices,
    tiles: chosenTiles,
    strategyLabelZh: bestLabel,
    reasonZh: `建議走【${bestLabel}】，散換 ${chosenTiles.map((t) => TILE_SHORT_ZH[t]).join('、')}（保留現有面子搭子並避免餵牌）`,
  };
}

export interface SecondSwapAdvice {
  shouldSwapAgain: boolean;
  shanten: number;
  bestShape: HandShapeType;
  ukeireCount: number;
  expendableCount: number; // isolated / low-value tiles safe to swap without breaking melds/pairs/ryanmen
  headlineZh: string;
  reasonZh: string;
}

/**
 * Evaluates whether 莊家 should call for Swap Round 2 (rolling 3..6 tiles, avg 4.0) or start play immediately.
 * Accounts for realistic opponent behavior (scattered 1-2 tiles/suit) and the risk of rolling 5-6 and breaking melds.
 */
export function evaluateSecondSwapDecision(params: {
  concealed16: readonly StandardTileId[];
  seatWind: SeatIndex;
  roundWind: WindId;
  revealedFlowers: readonly BonusTileId[];
}): SecondSwapAdvice {
  const { concealed16, seatWind, roundWind } = params;
  const counts = countsFromIds(concealed16);
  const shInfo = computeShanten(counts, 0);
  const uke = computeUkeire(concealed16, 0, counts);

  const myWindIdx = tileToIndex(seatWindTile(seatWind));
  const roundWindIdx = tileToIndex(roundWind);

  // Count how many truly expendable isolated tiles we can safely give away without breaking melds/pairs/ryanmen
  let expendableCount = 0;
  for (let i = 0; i < concealed16.length; i++) {
    const t = concealed16[i]!;
    const idx = tileToIndex(t);
    const c = counts[idx]!;
    if (c >= 2) continue; // pairs / triplets are NOT expendable
    const ps = parseSuited(t);
    if (!ps) {
      // Isolated guest wind or even isolated single honor is expendable
      const isValue = idx >= 31 || idx === myWindIdx || idx === roundWindIdx;
      if (!isValue || shInfo.shanten >= 3) expendableCount++;
      continue;
    }
    const base = ps.suitIndex * 9;
    const r = ps.rank - 1;
    const hasAdj = (r > 0 && counts[base + r - 1]! > 0) || (r < 8 && counts[base + r + 1]! > 0);
    const hasGap = (r > 1 && counts[base + r - 2]! > 0) || (r < 7 && counts[base + r + 2]! > 0);
    if (!hasAdj && !hasGap) expendableCount++;
    else if (!hasAdj && (r === 0 || r === 8)) expendableCount++; // weak 1-3 / 7-9 edge kanchan
  }

  // Check flush status
  const suitCounts: Record<Suit, number> = { wan: 0, tong: 0, suo: 0 };
  let honorCount = 0;
  for (const t of concealed16) {
    const ps = parseSuited(t);
    if (ps) suitCounts[ps.suit]++;
    else honorCount++;
  }
  const maxSuit = Math.max(suitCounts.wan, suitCounts.tong, suitCounts.suo);
  const offSuitPure = 16 - maxSuit;
  const offSuitHalf = 16 - maxSuit - honorCount;

  const isAlreadyPureFlush =
    (maxSuit >= 14 && offSuitPure <= 2) || (maxSuit >= 10 && offSuitHalf <= 1);
  const hasFlushToClean =
    !isAlreadyPureFlush &&
    ((maxSuit >= 10 && offSuitPure >= 3) || (maxSuit >= 8 && maxSuit + honorCount >= 11 && offSuitHalf >= 3));

  // Check 帶么 skeleton (players heavily pass 1/9 & honors -> swapping away 4/5/6 middle tiles feeds 混帶么/全帶么/花么九!)
  let termHonorCount = 0;
  let middle456Count = 0;
  for (const t of concealed16) {
    if (isTerminalOrHonor(t)) termHonorCount++;
    else {
      const ps = parseSuited(t);
      if (ps && ps.rank >= 4 && ps.rank <= 6) middle456Count++;
    }
  }
  const hasDaiYaoToClean = termHonorCount >= 8 && middle456Count >= 3;

  const sh = shInfo.shanten;
  const shapePrefix =
    shInfo.bestShape === 'ligu'
      ? '嚦咕'
      : shInfo.bestShape === 'shiliubuda'
        ? '十六不搭'
        : shInfo.bestShape === 'shisanyao'
          ? '十三么'
          : '';

  // 1. Already Tenpai (0向聽) -> NEVER swap! Direct 天聽 (+30) / 天胡 (+100)!
  if (sh <= 0) {
    return {
      shouldSwapAgain: false,
      shanten: sh,
      bestShape: shInfo.bestShape,
      ukeireCount: uke.totalRemaining,
      expendableCount,
      headlineZh: '強烈建議：不換，直接開局！',
      reasonZh: `你已達${shapePrefix}聽牌（進張 ${uke.totalRemaining} 枚），莊家摸第 17 張直接拚天胡(100)或宣告天聽(30)，切勿再換破壞牌型！`,
    };
  }

  // 2. 1-shanten -> NEVER swap! Huge edge for 七/十只牌內 and avoids helping opponents!
  if (sh === 1) {
    return {
      shouldSwapAgain: false,
      shanten: sh,
      bestShape: shInfo.bestShape,
      ukeireCount: uke.totalRemaining,
      expendableCount,
      headlineZh: '強烈建議：不換，直接開局！',
      reasonZh: `手牌已達${shapePrefix} 1 向聽（${uke.totalRemaining} 枚進張），莊家先摸先攻極易搶下七/十只牌內，再換反而可能擲出 5–6 點被迫拆面子並幫對手整理手牌。`,
    };
  }

  // 3. Already pure flush at 2-3 shanten -> DON'T swap (opponents will send scattered off-suit tiles!)
  if (isAlreadyPureFlush && sh <= 3) {
    return {
      shouldSwapAgain: false,
      shanten: sh,
      bestShape: shInfo.bestShape,
      ukeireCount: uke.totalRemaining,
      expendableCount,
      headlineZh: '建議：不換，直接開局',
      reasonZh: `手牌已成形一色大牌（${sh}向聽），再換對手只會塞雜色廢牌給你，直接開局搶摸本門更穩。`,
    };
  }

  // 4. Clean 2-shanten -> usually start immediately unless holding a monster flush or 帶么 skeleton with 3+ junk tiles to dump
  if (sh === 2) {
    if (hasFlushToClean && expendableCount >= 4) {
      return {
        shouldSwapAgain: true,
        shanten: sh,
        bestShape: shInfo.bestShape,
        ukeireCount: uke.totalRemaining,
        expendableCount,
        headlineZh: '建議：再換第 2 輪（清雜色衝一色）',
        reasonZh: `雖已 2 向聽但有明顯一色骨架且尚餘 ${expendableCount} 張可換雜牌，再換一輪有機會直接成型混/清一色。`,
      };
    }
    if (hasDaiYaoToClean) {
      return {
        shouldSwapAgain: true,
        shanten: sh,
        bestShape: shInfo.bestShape,
        ukeireCount: uke.totalRemaining,
        expendableCount,
        headlineZh: '建議：再換第 2 輪（清中張衝帶么）',
        reasonZh: `手握 ${termHonorCount} 張么九／字牌與 ${middle456Count} 張 4–6 中張，對手換牌多會塞 1·9 與字牌，再換清掉中張極利衝混帶么(20)／花么九(60)！`,
      };
    }
    return {
      shouldSwapAgain: false,
      shanten: sh,
      bestShape: shInfo.bestShape,
      ukeireCount: uke.totalRemaining,
      expendableCount,
      headlineZh: '建議：不換，直接開局',
      reasonZh: `目前${shapePrefix} 2 向聽（可換廢牌僅約 ${expendableCount} 張），身為莊家先摸進攻節奏領先；再擲骰若出 4–6 點易被迫拆好搭且白幫三家改善手牌。`,
    };
  }

  // 5. 3-shanten -> swap again if we have enough expendable junk (>= 3) or a flush to clean!
  if (sh === 3) {
    if (expendableCount >= 3 || hasFlushToClean) {
      return {
        shouldSwapAgain: true,
        shanten: sh,
        bestShape: shInfo.bestShape,
        ukeireCount: uke.totalRemaining,
        expendableCount,
        headlineZh: '建議：再擲骰換第 2 輪',
        reasonZh: `目前仍處 ${sh} 向聽且手握約 ${expendableCount} 張孤張廢牌，首輪換牌後速度偏慢，再換一輪清掉廢牌勝率提升明顯。`,
      };
    }
    return {
      shouldSwapAgain: false,
      shanten: sh,
      bestShape: shInfo.bestShape,
      ukeireCount: uke.totalRemaining,
      expendableCount,
      headlineZh: '建議：不換，直接開局',
      reasonZh: `雖為 3 向聽但牌型連張緊密（孤張僅 ${expendableCount} 張），再換若擲出 5–6 點會被迫拆搭子。`,
    };
  }

  // 6. 4+ shanten -> strongly recommend swapping again!
  return {
    shouldSwapAgain: true,
    shanten: sh,
    bestShape: shInfo.bestShape,
    ukeireCount: uke.totalRemaining,
    expendableCount,
    headlineZh: '強烈建議：再擲骰換第 2 輪！',
    reasonZh: `目前手牌尚有 ${sh} 向聽（約 ${expendableCount} 張孤張廢牌），明顯落後首輪換牌後的平均牌速，強烈建議再換一輪補救手牌。`,
  };
}
