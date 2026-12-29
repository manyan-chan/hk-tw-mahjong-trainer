/**
 * Defense & Deal-In Danger Analyzer for HK-Style Taiwanese 16-Tile Mahjong.
 * Adapted from MIT-licensed eugene-cheung/mahjong-bot opponent-threat.ts and deeply upgraded for HK-TW:
 * - Declared Ting (報聽 / 天地聽) massive threat
 * - Open meld readings: 混一色 / 清一色 / 對對胡 / 全求人 / 三元 / 四喜
 * - Active La (拉) streak multiplier stakes (huge EV penalty for dealing into a creditor!)
 * - Genbutsu (現物), Suji (筋牌), Kabe (壁/絕張), One-chance (絕三剩一), Suit-avoidance reads
 */

import type { Meld } from './handDecomposer';
import type { LaDebt } from './scoring';
import {
  isDragonTile,
  isHonorTile,
  isSuitedTile,
  isTerminal,
  isWindTile,
  parseSuited,
  tileToIndex,
  type SeatIndex,
  type StandardTileId,
  type Suit,
} from './tiles';

export interface OpponentPublicView {
  seat: SeatIndex;
  name: string;
  melds: readonly Meld[];
  discards: readonly StandardTileId[];
  declaredTing: boolean;
  tingDiscardIndex: number; // discard index when Ting was declared (-1 if not Ting)
  flowerCount: number;
  isDealer: boolean;
  dealerStreak: number;
}

export interface OpponentThreatRead {
  seat: SeatIndex;
  threatScore: number; // 0..1 probability/severity that opponent is tenpai or 1-shanten
  estimatedFaan: number; // estimated average winning faan of this opponent
  laDebtToThem: number; // current pending La debt hero owes this opponent
  laMultiplierImpact: number; // extra risk cost if hero deals into them (La compounding!)
  suspectedPatterns: string[]; // e.g. ['報聽', '疑似萬子混一色', '對對胡警戒']
  hotSuits: Suit[];
}

export interface TileSafetyAnalysis {
  tile: StandardTileId;
  dangerScore: number; // 0..100 (0 = 100% safe, 100 = extreme danger)
  dealInProb: number; // estimated P(deal-in) 0..0.45
  expectedDealInLoss: number; // expected points lost if discarded (incl. La compounding & dealer 2n+1!)
  safetyTags: string[]; // e.g. ['全場現物', '筋牌', '絕張壁']
  dangerReasons: string[]; // e.g. ['南家報聽生張', '疑似筒子清一色危險牌']
  perOpponentDanger: { seat: SeatIndex; danger: number; isGenbutsu: boolean }[];
}

export function analyzeOpponentThreats(
  opponents: readonly OpponentPublicView[],
  heroSeat: SeatIndex,
  laDebts: readonly LaDebt[],
  baseFaan: number,
  wallRemaining: number,
): OpponentThreatRead[] {
  const lateFactor = wallRemaining <= 24 ? 0.25 : wallRemaining <= 48 ? 0.12 : 0;

  return opponents.map((opp) => {
    const suspectedPatterns: string[] = [];
    const hotSuits: Suit[] = [];
    const melds = opp.melds;
    const discards = opp.discards;

    let threat = lateFactor;
    let estFaan = 8 + opp.flowerCount * 1.3 + (opp.isDealer ? 2 * opp.dealerStreak + 1 : 0);

    // 1. Declared Ting (報聽) -> 100% Tenpai!
    if (opp.declaredTing) {
      threat = 0.96;
      estFaan += 12; // 聽牌(5) + likely 門前清/自摸/牌型
      suspectedPatterns.push('已報聽 (必聽牌)');
    } else {
      // Meld count progression in 16-tile Mahjong (5 melds needed)
      if (melds.length >= 5) {
        threat = 0.98; // All 5 melds open -> guaranteed single-wait Tenpai (全求人/半求人)!
        estFaan += melds.some((m) => m.kind === 'ming_kong' || m.kind === 'add_kong' || m.kind === 'an_kong') ? 10 : 20;
        suspectedPatterns.push('五副全落地 (必聽單釣)');
      } else if (melds.length === 4) {
        threat = Math.max(threat, 0.86);
        estFaan += 12;
        suspectedPatterns.push('四副落地 (警戒全求人)');
      } else if (melds.length === 3) {
        threat = Math.max(threat, 0.68);
        estFaan += 6;
      } else if (melds.length === 2) {
        threat = Math.max(threat, 0.44);
      } else if (melds.length === 1) {
        threat = Math.max(threat, 0.24);
      }

      if (discards.length >= 10) threat = Math.min(0.85, threat + 0.16);
      if (discards.length >= 15) threat = Math.min(0.9, threat + 0.12);
    }

    // 2. Analyze open melds for big patterns (混一色 / 清一色 / 對對胡 / 三元 / 四喜)
    const meldSuits = new Set<Suit>();
    let pungCount = 0;
    let dragonMeldCount = 0;
    let windMeldCount = 0;
    for (const m of melds) {
      if (m.kind !== 'chow') pungCount++;
      const t0 = m.tiles[0]!;
      const ps = parseSuited(t0);
      if (ps) meldSuits.add(ps.suit);
      else if (isDragonTile(t0)) dragonMeldCount++;
      else if (isWindTile(t0)) windMeldCount++;
    }

    // In 16-tile (5-meld) Mahjong, a player can have 3 pungs + 1 chow -> only flag 對對胡 if ZERO chows!
    const hasAnyChow = melds.some((m) => m.kind === 'chow');
    if (!hasAnyChow && pungCount >= 3) {
      estFaan += 24;
      suspectedPatterns.push('對對胡警戒');
    } else if (!hasAnyChow && pungCount === 2 && melds.length === 2) {
      estFaan += 8;
    }

    if (dragonMeldCount >= 2) {
      estFaan += 35;
      suspectedPatterns.push('大/小三元警戒');
    }
    if (windMeldCount >= 2) {
      estFaan += 25;
      suspectedPatterns.push('三風/四喜警戒');
    }

    // Flush (混一色 / 清一色) detection from melds + discard river
    if (melds.length >= 2 && meldSuits.size <= 1) {
      const targetSuit = [...meldSuits][0];
      if (targetSuit) {
        const dumpedOtherSuits = discards.filter((d) => {
          const ps = parseSuited(d);
          return ps && ps.suit !== targetSuit;
        }).length;
        const dumpedTargetSuit = discards.filter((d) => parseSuited(d)?.suit === targetSuit).length;
        if (dumpedOtherSuits >= 4 && dumpedTargetSuit <= 1) {
          hotSuits.push(targetSuit);
          const hasHonorMeld = dragonMeldCount + windMeldCount > 0;
          estFaan += hasHonorMeld ? 28 : 42;
          const suitZh = targetSuit === 'wan' ? '萬子' : targetSuit === 'tong' ? '筒子' : '索子';
          suspectedPatterns.push(hasHonorMeld ? `疑似${suitZh}混一色` : `疑似${suitZh}清/混一色`);
        }
      }
    } else if (discards.length >= 6) {
      // Check if an opponent hasn't discarded a specific suit at all
      for (const s of ['wan', 'tong', 'suo'] as const) {
        const countS = discards.filter((d) => parseSuited(d)?.suit === s).length;
        if (countS === 0 && discards.length >= 8) {
          hotSuits.push(s);
        }
      }
    }

    // 3. Check active La debt hero owes this opponent!
    const activeLa = laDebts.find((d) => d.debtor === heroSeat && d.creditor === opp.seat);
    const laDebtToThem = activeLa ? activeLa.amount : 0;
    // If hero deals into opp while owing La debt D, debt compounds by +50% (extra 0.5*D immediate EV penalty!)
    const laMultiplierImpact = laDebtToThem > 0 ? Math.ceil(laDebtToThem * 0.5) : 0;
    if (activeLa) {
      suspectedPatterns.push(`被拉${activeLa.streakCount}口 (${activeLa.amount}分)`);
    }

    return {
      seat: opp.seat,
      threatScore: Math.min(1, threat),
      estimatedFaan: Math.round(estFaan + baseFaan),
      laDebtToThem,
      laMultiplierImpact,
      suspectedPatterns,
      hotSuits,
    };
  });
}

function getSujiMates(tile: StandardTileId): StandardTileId[] {
  const ps = parseSuited(tile);
  if (!ps) return [];
  const out: StandardTileId[] = [];
  if (ps.rank - 3 >= 1) out.push(`${ps.suit}-${ps.rank - 3}` as StandardTileId);
  if (ps.rank + 3 <= 9) out.push(`${ps.suit}-${ps.rank + 3}` as StandardTileId);
  return out;
}

function computeKabeReduction(tile: StandardTileId, visibleCounts: Uint8Array): number {
  const ps = parseSuited(tile);
  if (!ps) return 0;
  const idx = tileToIndex(tile);
  const rank = ps.rank; // 1..9
  const base = idx - (rank - 1);

  let reduction = 0;
  // Adjacent wall: 4 visible (no-chance / 絕壁) or 3 visible (one-chance)
  if (rank > 1) {
    const cPrev = visibleCounts[base + rank - 2]!;
    if (cPrev >= 4) reduction += 0.35;
    else if (cPrev === 3) reduction += 0.18;
  }
  if (rank < 9) {
    const cNext = visibleCounts[base + rank]!;
    if (cNext >= 4) reduction += 0.35;
    else if (cNext === 3) reduction += 0.18;
  }
  return Math.min(0.6, reduction);
}

/**
 * Evaluates exact safety & expected deal-in loss for discarding `tile` against all 3 opponents.
 */
export function evaluateTileSafety(
  tile: StandardTileId,
  opponents: readonly OpponentPublicView[],
  threats: readonly OpponentThreatRead[],
  visibleCounts: Uint8Array,
  allTableDiscardsAfterTing?: readonly StandardTileId[],
): TileSafetyAnalysis {
  const idx = tileToIndex(tile);
  const visible = visibleCounts[idx]!;
  const unseenCopies = Math.max(0, 4 - visible);

  const safetyTags: string[] = [];
  const dangerReasons: string[] = [];
  const perOpponentDanger: { seat: SeatIndex; danger: number; isGenbutsu: boolean }[] = [];

  const ps = parseSuited(tile);
  const isHonor = isHonorTile(tile);
  const isTerm = isTerminal(tile);
  const sujiMates = getSujiMates(tile);
  const kabeRed = computeKabeReduction(tile, visibleCounts);

  let allSafeGenbutsu = true;
  let combinedSafeProb = 1.0;
  let totalExpectedLoss = 0;

  for (let i = 0; i < opponents.length; i++) {
    const opp = opponents[i]!;
    const th = threats[i]!;

    // Genbutsu check: opponent discarded this tile, OR discarded after declaring Ting
    const oppDiscardedIt = opp.discards.includes(tile);
    const passedAfterTing =
      opp.declaredTing && allTableDiscardsAfterTing ? allTableDiscardsAfterTing.includes(tile) : false;
    const isGenbutsu = oppDiscardedIt || passedAfterTing;

    if (!isGenbutsu && th.threatScore >= 0.3) allSafeGenbutsu = false;

    if (isGenbutsu) {
      // In HK-TW Mahjong, passing a winning tile triggers 過水 (and after 聽牌 locks win permanently!)
      const residual = opp.declaredTing ? 0.0 : 0.012 * th.threatScore;
      perOpponentDanger.push({ seat: opp.seat, danger: residual * 100, isGenbutsu: true });
      combinedSafeProb *= 1 - residual;
      totalExpectedLoss += residual * (th.estimatedFaan + th.laMultiplierImpact);
      continue;
    }

    // If all 4 copies are visible (e.g. hero holds last copy + 3 on table), opponent CANNOT have it!
    // Wait: if hero is discarding 1 copy and visibleCounts ALREADY includes hero's hand,
    // visible === 4 means 3 are on table/hero-hand + 1 being discarded -> 0 unseen in opponents' hands!
    if (unseenCopies === 0) {
      // Cannot deal into pung/pair/honor wait; only suited sequences (using neighboring tiles) can still wait on it!
      if (isHonor) {
        perOpponentDanger.push({ seat: opp.seat, danger: 0, isGenbutsu: false });
        continue;
      }
    }

    // Base deal-in probability given opponent's threat score
    let pDeal = 0.095 * th.threatScore;

    // Suited middle tiles (3-7) are much more dangerous than 1/9 or honors
    if (ps) {
      if (ps.rank >= 4 && ps.rank <= 6) pDeal *= 1.38;
      else if (ps.rank === 3 || ps.rank === 7) pDeal *= 1.22;
      else if (ps.rank === 2 || ps.rank === 8) pDeal *= 1.0;
      else pDeal *= 0.72; // 1 & 9
    } else if (isHonor) {
      if (unseenCopies === 1) pDeal *= 0.25; // only 1 unseen copy -> can only be single wait (單釣)
      else if (unseenCopies === 2) pDeal *= 0.65;
      else pDeal *= 1.05; // live honor (生張番子) when 3 copies unseen!
    }

    // Suji reduction against this opponent
    if (sujiMates.length > 0 && sujiMates.some((m) => opp.discards.includes(m))) {
      // Full suji if both mates discarded (for 4,5,6) or single mate discarded (for 1,2,3,7,8,9)
      const allMatesDiscarded = sujiMates.every((m) => opp.discards.includes(m));
      pDeal *= allMatesDiscarded ? 0.52 : 0.76;
    }

    // Kabe / visible wall reduction
    if (kabeRed > 0) {
      pDeal *= 1 - kabeRed;
    }

    // Hot suit flush danger!
    if (ps && th.hotSuits.includes(ps.suit)) {
      pDeal *= 1.65;
      if (th.threatScore >= 0.45) {
        const suitZh = ps.suit === 'wan' ? '萬' : ps.suit === 'tong' ? '筒' : '索';
        dangerReasons.push(`${opp.name}染${suitZh}色危險張`);
      }
    }

    // Live honor against Ting or big-hand opponent
    if (isHonor && unseenCopies >= 2 && th.threatScore >= 0.6) {
      dangerReasons.push(`${opp.name}生張字牌`);
    }

    // Declared Ting extra alert
    if (opp.declaredTing) {
      pDeal *= 1.25;
      if (pDeal >= 0.11) dangerReasons.push(`${opp.name}報聽無筋危險牌`);
    }

    pDeal = Math.min(0.42, pDeal);
    perOpponentDanger.push({ seat: opp.seat, danger: Math.round(pDeal * 250), isGenbutsu: false });
    combinedSafeProb *= 1 - pDeal;
    totalExpectedLoss += pDeal * (th.estimatedFaan + th.laMultiplierImpact);
  }

  const dealInProb = Math.min(0.65, 1 - combinedSafeProb);
  const dangerScore = Math.min(100, Math.round(dealInProb * 240));

  if (allSafeGenbutsu && threats.some((t) => t.threatScore >= 0.35)) {
    safetyTags.push('安全現物');
  } else if (isHonor && unseenCopies === 0) {
    safetyTags.push('絕張安全字');
  } else if (isHonor && unseenCopies === 1) {
    safetyTags.push('熟張字牌');
  } else if (kabeRed >= 0.35) {
    safetyTags.push('絕壁安全');
  } else if (
    sujiMates.length > 0 &&
    opponents.some((o, i) => threats[i]!.threatScore >= 0.4 && sujiMates.every((m) => o.discards.includes(m)))
  ) {
    safetyTags.push('筋牌');
  } else if (isTerm && dangerScore < 20) {
    safetyTags.push('么九較安');
  }

  return {
    tile,
    dangerScore,
    dealInProb,
    expectedDealInLoss: Number(totalExpectedLoss.toFixed(2)),
    safetyTags,
    dangerReasons: [...new Set(dangerReasons)],
    perOpponentDanger,
  };
}
