/**
 * Full 4-Player HK-Style Taiwanese 16-Tile Mahjong Game State Machine.
 * Features:
 * - 144-tile deck, 16-tile hand, NO dead wall (draws down to last tile)
 * - Automatic flower replacement + Instant Cash Bonuses (一台花/暗槓/七搶一/八仙過海)
 * - Claim priority: 胡 > 碰/明槓 > 上 + 搶槓 + 過水 + 報聽 (手牌鎖定)
 * - Official HKMA 拉/踢 compounding debt tracker + 莊家 2n+1連莊
 * - Full decision history & hand replay snapshots for the human player (seat 0)
 */

import {
  analyzeCallOptions,
  analyzeDiscardOptions,
  evaluateSecondSwapDecision,
  gradeEvLoss,
  recommendSwapTiles,
  type BotStyle,
  type CallOption,
  type CoachContext,
  type DecisionRecord,
} from './coach';
import type { OpponentPublicView } from './defense';
import {
  findWinningWaits,
  isWinningHand,
  type Meld,
} from './handDecomposer';
import {
  DEFAULT_RULES_CONFIG,
  getFaanValue,
  type RulesConfig,
} from './rulesConfig';
import {
  scoreWinningHand,
  settleHandWithLa,
  type LaDebt,
  type ScoreResult,
  type SettlementTransfer,
} from './scoring';
import {
  PLANTS,
  SEASONS,
  TILE_SHORT_ZH,
  WINDS,
  buildFullDeck,
  createRng,
  isBonusTile,
  isSuitedTile,
  parseSuited,
  sortTileIds,
  tileToIndex,
  type BonusTileId,
  type SeatIndex,
  type StandardTileId,
  type TileInstance,
  type WindId,
} from './tiles';

export type GamePhase =
  | 'await_swap' // pre-turn tile swap phase (dice roll -> swap 3/4/5/6 tiles, random partner, max 2 swaps)
  | 'await_discard' // activeSeat has 17 tiles (minus melds) and must discard (or self-draw win / an-kong / add-kong / ting)
  | 'await_claim' // someone discarded; waiting for human (seat 0) to decide Hu/Pung/Kong/Chow/Pass
  | 'hand_over'; // hand ended by Win, Flower Win, or Exhaustive Draw (流局)

export type SwapDirection = 'clockwise' | 'counterclockwise' | 'across';

export interface SwapHistoryEntry {
  round: number; // 1 or 2
  diceRoll: number; // 1..6
  swapCount: number; // 1-3 => 3, 4 => 4, 5 => 5, 6 => 6
  direction: SwapDirection;
  humanGave: StandardTileId[];
  humanReceived: StandardTileId[];
  receivedFromSeat: SeatIndex;
  gaveToSeat: SeatIndex;
}

export interface SwapPhaseState {
  step: 'selecting' | 'between_swaps';
  round: number; // 1 or 2
  maxSwaps: number; // 2
  diceRoll: number; // 1..6
  swapCount: number; // 3..6
  direction: SwapDirection;
  history: SwapHistoryEntry[];
}

export interface PlayerState {
  seat: SeatIndex;
  name: string;
  isHuman: boolean;
  botStyle: BotStyle;
  score: number; // cumulative table score (starts at 0, zero-sum)
  concealed: StandardTileId[];
  melds: Meld[];
  flowers: BonusTileId[];
  discards: StandardTileId[];
  discardHistory: StandardTileId[]; // All tiles ever discarded this hand (persists even if claimed, for Furiten)
  declaredTing: boolean;
  declaredTianDiTing: boolean; // Preserved when Ting is declared on turn 1 before any meld/kong
  tingDiscardIndex: number;
  tianDiTingEligible: boolean;
  yiFaEligible: boolean; // 一發 (即食) active within 1 uninterrupted turn cycle after declaring Ting
  passedWinThisTurn: boolean; // 過水 (same turn cycle)
  permanentlyPassedAfterTing: boolean; // 叮牌過水 (rest of hand)
  paidPlantsYiTaiHua: boolean;
  paidSeasonsYiTaiHua: boolean;
  lastClaimForbiddenDiscards: StandardTileId[]; // 食換 (食替) prevention
}

export interface PendingClaimPrompt {
  discarder: SeatIndex;
  tile: StandardTileId;
  canHu: boolean;
  canPung: boolean;
  canMingKong: boolean;
  chowOptions: [StandardTileId, StandardTileId, StandardTileId][];
  isQiangGang: boolean;
  robQueue?: SeatIndex[]; // Remaining seats in turn order to check for 搶槓 if human passes
}

export interface PendingFlowerWin {
  kind: 'ba_xian_guo_hai' | 'qi_qiang_yi';
  winner: SeatIndex;
  victim: SeatIndex | null; // null = 八仙過海 (all 3 pay), SeatIndex = 七搶一 loser
  triggerSeat: SeatIndex;
  label: string;
  faan: number;
}

export interface HandOverSummary {
  outcome: 'win' | 'flower_win' | 'draw';
  winner?: SeatIndex;
  discarder?: SeatIndex | null; // null = self-draw
  winningTile?: StandardTileId;
  scoreResult?: ScoreResult;
  flowerWinLabel?: string;
  flowerWinFaan?: number;
  transfers: SettlementTransfer[];
  laEvents: string[];
  dealerKept: boolean;
}

export interface FreshDiscardStreak {
  tile: StandardTileId;
  firstSeat: SeatIndex;
  count: number; // 1, 2, or 3 consecutive discards of a fresh (never previously seen) tile
  expectedNextSeat: SeatIndex;
}

export interface TableLogEntry {
  id: number;
  text: string;
  tone: 'info' | 'action' | 'cash' | 'win' | 'alert';
}

export interface GameState {
  handNumber: number;
  roundWindIndex: SeatIndex; // 0=東圈, 1=南圈, 2=西圈, 3=北圈
  dealerSeat: SeatIndex;
  dealerStreak: number;
  wall: TileInstance[];
  players: [PlayerState, PlayerState, PlayerState, PlayerState];
  activeSeat: SeatIndex;
  phase: GamePhase;
  turnNumber: number;
  totalTableDiscards: number; // includes claimed discards per Note 4
  anyMeldOrKongOccurred: boolean;
  lastDrawnTile: StandardTileId | null;
  lastDrawSource: 'wall' | 'flower' | 'kong' | 'deal' | null;
  lastDiscard: { seat: SeatIndex; tile: StandardTileId } | null;
  discardsAfterTing: StandardTileId[];
  pendingClaim: PendingClaimPrompt | null;
  pendingFlowerWin: PendingFlowerWin | null;
  freshDiscardStreak: FreshDiscardStreak | null;
  swapState: SwapPhaseState | null;
  lastReceivedSwapTiles: StandardTileId[];
  laDebts: LaDebt[];
  logs: TableLogEntry[];
  nextLogId: number;
  handOver: HandOverSummary | null;
  decisionHistory: DecisionRecord[];
  config: RulesConfig;
  seed: number;
}

const SEAT_NAMES: [string, string, string, string] = ['你 (自家)', '下家 · 穩健阿強', '對家 · 攻牌阿玲', '上家 · 鐵壁阿明'];
const BOT_STYLES: [BotStyle, BotStyle, BotStyle, BotStyle] = ['balanced', 'balanced', 'aggressive', 'defensive'];

export function seatWindOf(seat: SeatIndex, dealerSeat: SeatIndex): SeatIndex {
  return (((seat - dealerSeat) + 4) % 4) as SeatIndex;
}

export function roundWindTile(roundWindIndex: SeatIndex): WindId {
  return WINDS[roundWindIndex]!;
}

/** Counts all tiles visible to `observerSeat` (own concealed + all melds + all discards). */
export function buildVisibleCounts(state: GameState, observerSeat: SeatIndex): Uint8Array {
  const counts = new Uint8Array(34);
  const add = (t: StandardTileId) => {
    const idx = tileToIndex(t);
    if (idx >= 0 && idx < 34) counts[idx]!++;
  };
  for (const p of state.players) {
    if (p.seat === observerSeat) {
      for (const t of p.concealed) add(t);
    }
    for (const m of p.melds) {
      for (const t of m.tiles) add(t);
    }
    for (const d of p.discards) add(d);
  }
  return counts;
}

export function buildCoachContext(state: GameState, seat: SeatIndex, overrideStyle?: BotStyle): CoachContext {
  const p = state.players[seat];
  const opponents: OpponentPublicView[] = state.players
    .filter((o) => o.seat !== seat)
    .map((o) => ({
      seat: o.seat,
      name: o.name,
      melds: o.melds,
      discards: o.discards,
      declaredTing: o.declaredTing,
      tingDiscardIndex: o.tingDiscardIndex,
      flowerCount: o.flowers.length,
      isDealer: o.seat === state.dealerSeat,
      dealerStreak: state.dealerStreak,
    }));

  return {
    heroSeat: seat,
    seatWind: seatWindOf(seat, state.dealerSeat),
    roundWind: roundWindTile(state.roundWindIndex),
    isDealer: seat === state.dealerSeat,
    dealerStreak: state.dealerStreak,
    concealed: p.concealed,
    declaredMelds: p.melds,
    revealedFlowers: p.flowers,
    heroDiscards: p.discardHistory,
    declaredTing: p.declaredTing,
    opponents,
    laDebts: state.laDebts,
    wallRemaining: state.wall.length,
    totalTableDiscards: state.totalTableDiscards,
    allTableDiscardsAfterTing: state.discardsAfterTing,
    freshDiscardStreak: state.freshDiscardStreak,
    visibleCounts: buildVisibleCounts(state, seat),
    config: state.config,
    botStyle: overrideStyle ?? p.botStyle,
  };
}

function pushLog(state: GameState, text: string, tone: TableLogEntry['tone'] = 'info') {
  state.logs.push({ id: state.nextLogId++, text, tone });
  if (state.logs.length > 80) state.logs.shift();
}

function cloneState(state: GameState): GameState {
  return {
    ...state,
    wall: [...state.wall],
    players: state.players.map((p) => ({
      ...p,
      concealed: [...p.concealed],
      melds: p.melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
      flowers: [...p.flowers],
      discards: [...p.discards],
      discardHistory: [...p.discardHistory],
      lastClaimForbiddenDiscards: [...p.lastClaimForbiddenDiscards],
    })) as [PlayerState, PlayerState, PlayerState, PlayerState],
    discardsAfterTing: [...state.discardsAfterTing],
    laDebts: state.laDebts.map((d) => ({ ...d })),
    logs: [...state.logs],
    decisionHistory: [...state.decisionHistory],
    pendingClaim: state.pendingClaim
      ? {
          ...state.pendingClaim,
          chowOptions: [...state.pendingClaim.chowOptions],
          robQueue: state.pendingClaim.robQueue ? [...state.pendingClaim.robQueue] : undefined,
        }
      : null,
    pendingFlowerWin: state.pendingFlowerWin ? { ...state.pendingFlowerWin } : null,
    freshDiscardStreak: state.freshDiscardStreak ? { ...state.freshDiscardStreak } : null,
    swapState: state.swapState
      ? {
          ...state.swapState,
          history: state.swapState.history.map((h) => ({
            ...h,
            humanGave: [...h.humanGave],
            humanReceived: [...h.humanReceived],
          })),
        }
      : null,
    lastReceivedSwapTiles: [...state.lastReceivedSwapTiles],
  };
}

function payInstantCashAll(state: GameState, winner: SeatIndex, perOpponentFaan: number, label: string) {
  if (!state.config.enableInstantCash || perOpponentFaan <= 0) return;
  for (const p of state.players) {
    if (p.seat === winner) {
      p.score += perOpponentFaan * 3;
    } else {
      p.score -= perOpponentFaan;
    }
  }
  pushLog(state, `💰 ${state.players[winner].name}【${label}】現金獎！每家即時付 ${perOpponentFaan} 番（共 +${perOpponentFaan * 3}）`, 'cash');
}

function payInstantPenaltyAll(state: GameState, payer: SeatIndex, perRecipientFaan: number, logText: string) {
  if (!state.config.enableInstantCash || perRecipientFaan <= 0) return;
  for (const p of state.players) {
    if (p.seat === payer) {
      p.score -= perRecipientFaan * 3;
    } else {
      p.score += perRecipientFaan;
    }
  }
  pushLog(state, logText, 'cash');
}

function isTileFreshOnTable(state: GameState, tile: StandardTileId): boolean {
  for (const pl of state.players) {
    if (pl.discardHistory.includes(tile)) return false;
    if (pl.melds.some((m) => m.tiles.includes(tile))) return false;
  }
  return true;
}

function payPendingFlowerWinCash(state: GameState, pfw: PendingFlowerWin) {
  if (!state.config.enableInstantCash || pfw.faan <= 0) return;
  if (pfw.victim === null) {
    payInstantCashAll(state, pfw.winner, pfw.faan, pfw.label);
  } else {
    state.players[pfw.victim].score -= pfw.faan;
    state.players[pfw.winner].score += pfw.faan;
    pushLog(
      state,
      `🌸 ${state.players[pfw.winner].name}【${pfw.label}】成立！向 ${state.players[pfw.victim].name} 收取 ${pfw.faan} 番現金獎！`,
      'win',
    );
  }
}

function resolvePendingFlowerWin(state: GameState): GameState {
  const pfw = state.pendingFlowerWin;
  if (!pfw) return state;
  state.pendingFlowerWin = null;
  payPendingFlowerWinCash(state, pfw);
  finishByFlowerWin(state, pfw.winner, pfw.victim, pfw.label, pfw.faan);
  return state;
}

function checkFlowerCashAndWin(
  state: GameState,
  seat: SeatIndex,
  replacementSucceeded: boolean,
  deferFlowerWin = true,
): boolean {
  const p = state.players[seat];
  const f = (id: string) => getFaanValue(id, state.config);

  // Note 7: 一台花（全四季春夏秋冬 或 全花牌梅蘭菊竹）需於打牌前收錢，未能補花則不能收錢
  if (replacementSucceeded) {
    const hasAllPlants = PLANTS.every((fl) => p.flowers.includes(fl));
    if (hasAllPlants && !p.paidPlantsYiTaiHua) {
      p.paidPlantsYiTaiHua = true;
      payInstantCashAll(state, seat, f('cash_yi_tai_hua'), '一台花(梅蘭菊竹)');
    }
    const hasAllSeasons = SEASONS.every((fl) => p.flowers.includes(fl));
    if (hasAllSeasons && !p.paidSeasonsYiTaiHua) {
      p.paidSeasonsYiTaiHua = true;
      payInstantCashAll(state, seat, f('cash_yi_tai_hua'), '一台花(春夏秋冬)');
    }
  }

  // Note 8: 八仙過海 (8 flowers) / 七搶一 (7 flowers while another holds the 8th)
  // 補牌後打出後完結該局，若不能補花則沒有現金獎；花摸另計，若出沖則沒有現金獎
  let triggered: PendingFlowerWin | null = null;
  if (replacementSucceeded && p.flowers.length === 8) {
    triggered = {
      kind: 'ba_xian_guo_hai',
      winner: seat,
      victim: null,
      triggerSeat: seat,
      label: '八仙過海 (全八花)',
      faan: f('cash_ba_xian_guo_hai'),
    };
  } else if (replacementSucceeded && p.flowers.length === 7) {
    const victim = state.players.find((o) => o.seat !== seat && o.flowers.length === 1);
    if (victim) {
      triggered = {
        kind: 'qi_qiang_yi',
        winner: seat,
        victim: victim.seat,
        triggerSeat: seat,
        label: '七搶一',
        faan: f('cash_qi_qiang_yi'),
      };
    }
  } else if (replacementSucceeded && p.flowers.length === 1) {
    const sevenHolder = state.players.find((o) => o.seat !== seat && o.flowers.length === 7);
    if (sevenHolder) {
      triggered = {
        kind: 'qi_qiang_yi',
        winner: sevenHolder.seat,
        victim: seat,
        triggerSeat: seat,
        label: '七搶一',
        faan: f('cash_qi_qiang_yi'),
      };
    }
  }

  if (!triggered) return false;

  if (deferFlowerWin) {
    state.pendingFlowerWin = triggered;
    pushLog(
      state,
      `🌸 觸發【${triggered.label}】！依規則須先完成補牌並安全打出（若出沖則取消現金獎）`,
      'alert',
    );
    return false;
  }

  payPendingFlowerWinCash(state, triggered);
  finishByFlowerWin(state, triggered.winner, triggered.victim, triggered.label, triggered.faan);
  return true;
}

function finishByFlowerWin(
  state: GameState,
  winner: SeatIndex,
  loser: SeatIndex | null,
  label: string,
  faan: number,
) {
  const dealerKept = winner === state.dealerSeat;
  state.phase = 'hand_over';
  state.pendingClaim = null;
  state.pendingFlowerWin = null;
  // Cash was already applied immediately to player scores and logged; keep transfers empty to prevent double-counting.
  state.handOver = {
    outcome: 'flower_win',
    winner,
    discarder: loser,
    flowerWinLabel: label,
    flowerWinFaan: faan,
    transfers: [],
    laEvents: [`${label} 現金獎即時結算（${loser === null ? `每家 ${faan} 番` : `${faan} 番`}，不受拉/踢影響）`],
    dealerKept,
  };
}

/** Draws a tile from front or tail, auto-replacing any flower tiles from tail. Returns null if wall exhausted. */
function drawWithFlowerReplacement(
  state: GameState,
  seat: SeatIndex,
  fromTail: boolean,
  sourceTag: 'wall' | 'kong',
): { tile: StandardTileId | null; wasFlowerDraw: boolean; endedByFlowerWin: boolean } {
  let wasFlowerDraw = false;
  while (state.wall.length > 0) {
    const inst = fromTail ? state.wall.pop()! : state.wall.shift()!;
    if (isBonusTile(inst.id)) {
      state.players[seat].flowers.push(inst.id);
      pushLog(state, `${state.players[seat].name} 補花【${TILE_SHORT_ZH[inst.id]}】`, 'info');
      wasFlowerDraw = true;
      fromTail = true; // replacement always from tail
      if (state.wall.length === 0) {
        // Note 7 & 8: failed to replace flower -> no flower cash bonus
        return { tile: null, wasFlowerDraw: true, endedByFlowerWin: false };
      }
      continue;
    }
    state.players[seat].concealed.push(inst.id);
    state.players[seat].concealed = sortTileIds(state.players[seat].concealed);
    state.lastDrawnTile = inst.id;
    state.lastDrawSource = wasFlowerDraw ? 'flower' : sourceTag;
    if (wasFlowerDraw) {
      checkFlowerCashAndWin(state, seat, true, true);
    }
    return { tile: inst.id, wasFlowerDraw, endedByFlowerWin: false };
  }
  return { tile: null, wasFlowerDraw, endedByFlowerWin: false };
}

/** Creates a brand new match or starts the next hand carrying over scores, La debts, and dealer rotation! */
export function createNewHand(params?: {
  prevState?: GameState;
  config?: RulesConfig;
  seed?: number;
  cutLaForSeat?: SeatIndex; // 三口斬拉
}): GameState {
  const prev = params?.prevState;
  const config = params?.config ?? prev?.config ?? DEFAULT_RULES_CONFIG;
  const seed = params?.seed ?? Math.floor(Math.random() * 1_000_000_000);
  const rng = createRng(seed);
  const deck = buildFullDeck(rng);

  let handNumber = 1;
  let dealerSeat: SeatIndex = 0;
  let dealerStreak = 0;
  let roundWindIndex: SeatIndex = 0;
  let laDebts: LaDebt[] = [];
  const scores: [number, number, number, number] = [0, 0, 0, 0];
  const cutLaLogs: string[] = [];

  if (prev) {
    handNumber = prev.handNumber + 1;
    prev.players.forEach((p, i) => { scores[i] = p.score; });
    laDebts = prev.laDebts.map((d) => ({ ...d }));

    // Handle optional 三口斬拉 (cut La) for human and automatic 三口斬拉 for AI bots
    const remaining: LaDebt[] = [];
    for (const d of laDebts) {
      const debtorIsHuman = d.debtor === 0;
      const humanCut = params?.cutLaForSeat !== undefined && d.debtor === params.cutLaForSeat && d.streakCount >= 3;
      const botThreshold = BOT_STYLES[d.debtor] === 'aggressive' ? 4 : 3;
      const botCut = !debtorIsHuman && d.streakCount >= botThreshold;
      if (humanCut || botCut) {
        scores[d.debtor]! -= d.amount;
        scores[d.creditor]! += d.amount;
        cutLaLogs.push(`✂️ ${SEAT_NAMES[d.debtor]} 執行【三口斬拉】結清 ${d.amount} 分拉數給 ${SEAT_NAMES[d.creditor]}`);
      } else {
        remaining.push(d);
      }
    }
    laDebts = remaining;

    const keptDealer = prev.handOver?.dealerKept ?? false;
    if (keptDealer) {
      dealerSeat = prev.dealerSeat;
      dealerStreak = prev.handOver?.outcome === 'draw' ? prev.dealerStreak : prev.dealerStreak + 1;
      roundWindIndex = prev.roundWindIndex;
    } else {
      dealerSeat = ((prev.dealerSeat + 1) % 4) as SeatIndex;
      dealerStreak = 0;
      roundWindIndex = dealerSeat === 0 ? (((prev.roundWindIndex + 1) % 4) as SeatIndex) : prev.roundWindIndex;
    }
  }

  const players = ([0, 1, 2, 3] as SeatIndex[]).map((seat) => ({
    seat,
    name: SEAT_NAMES[seat],
    isHuman: seat === 0,
    botStyle: BOT_STYLES[seat],
    score: scores[seat]!,
    concealed: [] as StandardTileId[],
    melds: [] as Meld[],
    flowers: [] as BonusTileId[],
    discards: [] as StandardTileId[],
    discardHistory: [] as StandardTileId[],
    declaredTing: false,
    declaredTianDiTing: false,
    tingDiscardIndex: -1,
    tianDiTingEligible: true,
    yiFaEligible: false,
    passedWinThisTurn: false,
    permanentlyPassedAfterTing: false,
    paidPlantsYiTaiHua: false,
    paidSeasonsYiTaiHua: false,
    lastClaimForbiddenDiscards: [] as StandardTileId[],
  })) as [PlayerState, PlayerState, PlayerState, PlayerState];

  const state: GameState = {
    handNumber,
    roundWindIndex,
    dealerSeat,
    dealerStreak,
    wall: deck,
    players,
    activeSeat: dealerSeat,
    phase: 'await_discard',
    turnNumber: 1,
    totalTableDiscards: 0,
    anyMeldOrKongOccurred: false,
    lastDrawnTile: null,
    lastDrawSource: 'deal',
    lastDiscard: null,
    discardsAfterTing: [],
    pendingClaim: null,
    pendingFlowerWin: null,
    freshDiscardStreak: null,
    swapState: null,
    lastReceivedSwapTiles: [],
    laDebts,
    logs: [],
    nextLogId: 1,
    handOver: null,
    decisionHistory: [],
    config,
    seed,
  };

  for (const msg of cutLaLogs) {
    pushLog(state, msg, 'cash');
  }

  pushLog(
    state,
    `第 ${handNumber} 局開始 · ${['東', '南', '西', '北'][roundWindIndex]}風圈 · 莊家：${players[dealerSeat].name}${dealerStreak > 0 ? ` (連${dealerStreak}莊)` : ''}`,
    'info',
  );

  // Deal 16 tiles to each seat
  for (let i = 0; i < 16; i++) {
    for (let offset = 0; offset < 4; offset++) {
      const seat = ((dealerSeat + offset) % 4) as SeatIndex;
      const inst = state.wall.shift()!;
      if (isBonusTile(inst.id)) {
        state.players[seat].flowers.push(inst.id);
      } else {
        state.players[seat].concealed.push(inst.id);
      }
    }
  }

  // Replace initial flowers from tail in turn order starting with dealer
  for (let offset = 0; offset < 4; offset++) {
    const seat = ((dealerSeat + offset) % 4) as SeatIndex;
    const p = state.players[seat];
    while (p.concealed.length < 16 && state.wall.length > 0) {
      const inst = state.wall.pop()!;
      if (isBonusTile(inst.id)) {
        p.flowers.push(inst.id);
      } else {
        p.concealed.push(inst.id);
      }
    }
    p.concealed = sortTileIds(p.concealed);
    if (p.flowers.length > 0) {
      const ended = checkFlowerCashAndWin(state, seat, true, seat === dealerSeat);
      if (ended) return state;
    }
  }

  // Pre-hand Tile Swap phase (換牌制: roll die 1-3 => 3 tiles, 4/5/6 => 4/5/6 tiles, random partner, max 2 swaps)
  if (config.enableTileSwap) {
    const roll = rollSwapParameters(seed, 1);
    state.phase = 'await_swap';
    state.swapState = {
      step: 'selecting',
      round: 1,
      maxSwaps: 2,
      diceRoll: roll.diceRoll,
      swapCount: roll.swapCount,
      direction: roll.direction,
      history: [],
    };
    pushLog(
      state,
      `🎲 換牌第 1 輪：擲出 ${roll.diceRoll} 點，各家選定 ${roll.swapCount} 張牌（隨機對象交換，最多 2 次）`,
      'action',
    );
    return state;
  }

  // Dealer draws 17th tile!
  const drawRes = drawWithFlowerReplacement(state, dealerSeat, false, 'wall');
  if (drawRes.endedByFlowerWin) return state;
  state.lastDrawSource = 'deal';

  return state;
}

function rollSwapParameters(seed: number, round: number): {
  diceRoll: number;
  swapCount: number;
  direction: SwapDirection;
} {
  const rng = createRng((seed ^ Math.imul(round + 7, 2654435761)) >>> 0);
  const diceRoll = 1 + Math.floor(rng() * 6);
  const swapCount = diceRoll <= 3 ? 3 : diceRoll;
  const dirs: readonly SwapDirection[] = ['clockwise', 'counterclockwise', 'across'];
  const direction = dirs[Math.floor(rng() * 3)]!;
  return { diceRoll, swapCount, direction };
}

function swapTargetSeat(from: SeatIndex, direction: SwapDirection): SeatIndex {
  if (direction === 'clockwise') return ((from + 1) % 4) as SeatIndex;
  if (direction === 'counterclockwise') return ((from + 3) % 4) as SeatIndex;
  return ((from + 2) % 4) as SeatIndex;
}

function swapSourceSeat(to: SeatIndex, direction: SwapDirection): SeatIndex {
  if (direction === 'clockwise') return ((to + 3) % 4) as SeatIndex;
  if (direction === 'counterclockwise') return ((to + 1) % 4) as SeatIndex;
  return ((to + 2) % 4) as SeatIndex;
}

function completeSwapAndStartPlay(state: GameState): GameState {
  state.swapState = null;
  const drawRes = drawWithFlowerReplacement(state, state.dealerSeat, false, 'wall');
  if (drawRes.endedByFlowerWin) return state;
  if (!drawRes.tile) return finalizeDraw(state);
  state.lastDrawSource = 'deal';
  state.phase = 'await_discard';
  state.activeSeat = state.dealerSeat;
  pushLog(state, `🀄 換牌結束，由莊家 ${state.players[state.dealerSeat].name} 摸第 17 張開局！`, 'info');
  return state;
}

/**
 * Executes one swap round: human provides exact indices of `swapCount` tiles in `players[0].concealed`,
 * AI bots pick their optimal `swapCount` tiles via `recommendSwapTiles`, and tiles are exchanged simultaneously!
 */
export function executeTileSwap(prevState: GameState, humanTileIndices: readonly number[]): GameState {
  if (prevState.phase !== 'await_swap' || !prevState.swapState || prevState.swapState.step !== 'selecting') {
    return prevState;
  }
  const { swapCount, direction, round, maxSwaps, diceRoll } = prevState.swapState;
  const uniqueHumanIndices = [...new Set(humanTileIndices)].filter(
    (idx) => Number.isInteger(idx) && idx >= 0 && idx < prevState.players[0].concealed.length,
  );
  if (uniqueHumanIndices.length !== swapCount) return prevState;

  const state = cloneState(prevState);
  const outgoing: [StandardTileId[], StandardTileId[], StandardTileId[], StandardTileId[]] = [[], [], [], []];

  // Collect outgoing tiles for every seat
  for (let s = 0 as SeatIndex; s < 4; s = (s + 1) as SeatIndex) {
    const p = state.players[s];
    let chosenIndices: number[];
    if (s === 0) {
      chosenIndices = uniqueHumanIndices;
    } else {
      const rec = recommendSwapTiles({
        concealed16: p.concealed,
        swapCount,
        seatWind: seatWindOf(s, state.dealerSeat),
        roundWind: roundWindTile(state.roundWindIndex),
        revealedFlowers: p.flowers,
      });
      chosenIndices = rec.indices;
    }
    const idxSet = new Set(chosenIndices);
    const kept: StandardTileId[] = [];
    const gave: StandardTileId[] = [];
    for (let i = 0; i < p.concealed.length; i++) {
      if (idxSet.has(i)) gave.push(p.concealed[i]!);
      else kept.push(p.concealed[i]!);
    }
    p.concealed = kept;
    outgoing[s] = gave;
  }

  // Deliver tiles simultaneously according to random swap direction
  for (let s = 0 as SeatIndex; s < 4; s = (s + 1) as SeatIndex) {
    const src = swapSourceSeat(s, direction);
    state.players[s].concealed = sortTileIds([...state.players[s].concealed, ...outgoing[src]]);
  }

  const receivedFromSeat = swapSourceSeat(0, direction);
  const gaveToSeat = swapTargetSeat(0, direction);
  const humanGave = sortTileIds(outgoing[0]);
  const humanReceived = sortTileIds(outgoing[receivedFromSeat]);

  state.lastReceivedSwapTiles = humanReceived;
  state.swapState!.history.push({
    round,
    diceRoll,
    swapCount,
    direction,
    humanGave,
    humanReceived,
    receivedFromSeat,
    gaveToSeat,
  });

  const dirZh = direction === 'clockwise' ? '順時針' : direction === 'counterclockwise' ? '逆時針' : '對家互換';
  pushLog(
    state,
    `🔄 完成第 ${round} 輪換牌（${dirZh}）：你把 ${humanGave.map((t) => TILE_SHORT_ZH[t]).join(' ')} 給 ${state.players[gaveToSeat].name}，收到 ${state.players[receivedFromSeat].name} 的 ${humanReceived.map((t) => TILE_SHORT_ZH[t]).join(' ')}`,
    'action',
  );

  if (round >= maxSwaps) {
    return completeSwapAndStartPlay(state);
  }

  // Round 1 finished! Second swap is decided by 莊家 (dealerSeat).
  if (state.dealerSeat === 0) {
    // Human is 莊家 -> pause in 'between_swaps' so human decides whether to trigger Swap 2
    state.swapState!.step = 'between_swaps';
    return state;
  }

  // Bot is 莊家 -> evaluate dealer's post-swap hand via Coach advisor to decide whether to trigger Swap 2
  const dealer = state.players[state.dealerSeat];
  const dealerAdvice = evaluateSecondSwapDecision({
    concealed16: dealer.concealed,
    seatWind: seatWindOf(state.dealerSeat, state.dealerSeat),
    roundWind: roundWindTile(state.roundWindIndex),
    revealedFlowers: dealer.flowers,
  });
  const botWantsSecondSwap = dealerAdvice.shouldSwapAgain;

  if (botWantsSecondSwap) {
    const nextRound = round + 1;
    const roll = rollSwapParameters(state.seed, nextRound);
    state.swapState = {
      ...state.swapState!,
      step: 'selecting',
      round: nextRound,
      diceRoll: roll.diceRoll,
      swapCount: roll.swapCount,
      direction: roll.direction,
    };
    pushLog(
      state,
      `🎲 莊家 ${dealer.name} 決定進行第 2 輪換牌！擲出 ${roll.diceRoll} 點，各家再換 ${roll.swapCount} 張`,
      'alert',
    );
    return state;
  }

  pushLog(state, `🀄 莊家 ${dealer.name} 決定不再換牌，直接開局！`, 'info');
  return completeSwapAndStartPlay(state);
}

/** Rolls the dice for Swap Round 2 (when human is 莊家 and chooses to swap a second time). */
export function startNextSwapRound(prevState: GameState): GameState {
  if (
    prevState.phase !== 'await_swap' ||
    !prevState.swapState ||
    prevState.swapState.step !== 'between_swaps' ||
    prevState.dealerSeat !== 0 ||
    prevState.swapState.round >= prevState.swapState.maxSwaps
  ) {
    return prevState;
  }
  const state = cloneState(prevState);
  const nextRound = state.swapState!.round + 1;
  const roll = rollSwapParameters(state.seed, nextRound);
  state.swapState = {
    ...state.swapState!,
    step: 'selecting',
    round: nextRound,
    diceRoll: roll.diceRoll,
    swapCount: roll.swapCount,
    direction: roll.direction,
  };
  pushLog(
    state,
    `🎲 莊家決定進行第 ${nextRound} 輪換牌！擲出 ${roll.diceRoll} 點，各家選定 ${roll.swapCount} 張牌（隨機對象交換）`,
    'action',
  );
  return state;
}

/** Ends the swap phase when 莊家 declines Swap Round 2, letting the dealer draw the 17th tile. */
export function finishSwapPhase(prevState: GameState): GameState {
  if (
    prevState.phase !== 'await_swap' ||
    !prevState.swapState ||
    prevState.swapState.step !== 'between_swaps' ||
    prevState.dealerSeat !== 0
  ) {
    return prevState;
  }
  const state = cloneState(prevState);
  pushLog(state, `🀄 莊家 ${state.players[0].name} 決定不再換牌，直接開局！`, 'info');
  return completeSwapAndStartPlay(state);
}

/** Returns true if `tile` was previously discarded by this player this hand (per-tile Furiten). */
export function isTileFuriten(
  tile: StandardTileId,
  discardHistory: readonly StandardTileId[],
): boolean {
  return discardHistory.includes(tile);
}

/** Returns true if `seat` holds a winning hand right now that is blocked because the drawn winning tile was previously discarded. */
export function isSeatSelfDrawFuriten(state: GameState, seat: SeatIndex): boolean {
  if (!state.config.strictFuriten) return false;
  if (state.phase !== 'await_discard' || state.activeSeat !== seat || state.lastDrawSource === null) return false;
  const p = state.players[seat];
  if (!isWinningHand(p.concealed, p.melds)) return false;
  const winTile = state.lastDrawnTile ?? p.concealed[p.concealed.length - 1]!;
  return isTileFuriten(winTile, p.discardHistory);
}

/** Checks if `seat` can legally declare self-draw Hu right now. */
export function canSeatSelfDrawHu(state: GameState, seat: SeatIndex): boolean {
  if (state.phase !== 'await_discard' || state.activeSeat !== seat) return false;
  // Must have actually drawn a tile (cannot self-draw immediately after pung/chow claim)
  if (state.lastDrawSource === null) return false;
  // Note: 過水 (permanentlyPassedAfterTing) only bars winning off discards; self-draw stays legal.
  const p = state.players[seat];
  if (!isWinningHand(p.concealed, p.melds)) return false;
  // Per-tile Furiten (HK-TW): cannot self-draw a tile you previously discarded (other waits stay legal)
  if (state.config.strictFuriten && p.discardHistory.length > 0) {
    const winTile = state.lastDrawnTile ?? p.concealed[p.concealed.length - 1]!;
    if (isTileFuriten(winTile, p.discardHistory)) return false;
  }
  return true;
}

function canSeatRonTile(state: GameState, seat: SeatIndex, tile: StandardTileId): boolean {
  const p = state.players[seat];
  if (p.passedWinThisTurn || p.permanentlyPassedAfterTing) return false;
  if (!isWinningHand([...p.concealed, tile], p.melds)) return false;
  // Per-tile Furiten (HK-TW): cannot Ron a specific tile you previously discarded, but CAN Ron other waits!
  if (state.config.strictFuriten && isTileFuriten(tile, p.discardHistory)) return false;
  return true;
}

/** Returns tiles `seat` can declare An-Kong (暗槓) or Add-Kong (加槓) with right now. */
export function getSelfKongOptions(
  state: GameState,
  seat: SeatIndex,
): { kind: 'an_kong' | 'add_kong'; tile: StandardTileId }[] {
  const p = state.players[seat];
  if (p.declaredTing) return []; // Rulebook p.9: 叮牌後不得開槓
  if (state.pendingFlowerWin) return []; // Note 8: must discard (or 花摸) to finish pending flower win
  if (state.wall.length === 0) return []; // Cannot kong without replacement tile

  const options: { kind: 'an_kong' | 'add_kong'; tile: StandardTileId }[] = [];
  const counts = new Map<StandardTileId, number>();
  for (const t of p.concealed) counts.set(t, (counts.get(t) ?? 0) + 1);

  for (const [t, c] of counts.entries()) {
    if (c === 4) options.push({ kind: 'an_kong', tile: t });
  }
  for (const m of p.melds) {
    if (m.kind === 'pung' && m.open && (counts.get(m.tiles[0]!) ?? 0) >= 1) {
      options.push({ kind: 'add_kong', tile: m.tiles[0]! });
    }
  }
  return options;
}

/** Returns which discard tiles allow `seat` to declare 聽牌 (報聽) right now. */
export function getTingDiscardCandidates(state: GameState, seat: SeatIndex): StandardTileId[] {
  const p = state.players[seat];
  if (p.declaredTing) return [];
  const unique = [...new Set(p.concealed)];
  const valid: StandardTileId[] = [];
  for (const tile of unique) {
    const idx = p.concealed.indexOf(tile);
    const after16 = p.concealed.slice(0, idx).concat(p.concealed.slice(idx + 1));
    const waits = findWinningWaits(after16, p.melds);
    if (waits.length === 0) continue;
    // Under per-tile Furiten, block declaring 聽牌 only if ALL waits were previously discarded (0 winnable waits)
    if (state.config.strictFuriten && waits.every((w) => w === tile || p.discardHistory.includes(w))) {
      continue;
    }
    valid.push(tile);
  }
  return valid;
}

function buildWinScore(
  state: GameState,
  winnerSeat: SeatIndex,
  winningTile: StandardTileId,
  selfDraw: boolean,
  isQiangGang: boolean,
): ScoreResult {
  const p = state.players[winnerSeat];
  const concealed = selfDraw ? [...p.concealed] : [...p.concealed, winningTile];
  const isFirstTurnUninterrupted = !state.anyMeldOrKongOccurred && p.discards.length === 0;

  const tianHu =
    selfDraw && winnerSeat === state.dealerSeat && state.totalTableDiscards === 0 && !state.anyMeldOrKongOccurred;
  const diHu = !selfDraw && winnerSeat !== state.dealerSeat && state.totalTableDiscards === 1 && !state.anyMeldOrKongOccurred;
  const renHu =
    selfDraw &&
    winnerSeat !== state.dealerSeat &&
    isFirstTurnUninterrupted &&
    state.totalTableDiscards <= 3;

  return scoreWinningHand({
    concealed,
    declaredMelds: p.melds,
    winningTile,
    selfDraw,
    seatWind: seatWindOf(winnerSeat, state.dealerSeat),
    roundWind: roundWindTile(state.roundWindIndex),
    isDealer: winnerSeat === state.dealerSeat,
    dealerStreak: state.dealerStreak,
    revealedFlowers: p.flowers,
    declaredTing: p.declaredTing,
    tianDiTing: p.declaredTianDiTing,
    yiFa: p.yiFaEligible,
    gangMo: selfDraw && state.lastDrawSource === 'kong',
    huaMo: selfDraw && state.lastDrawSource === 'flower',
    qiangGang: isQiangGang,
    haiDiLaoYue: selfDraw && state.wall.length === 0,
    heDiLaoYu: !selfDraw && state.wall.length === 0,
    totalTableDiscards: state.totalTableDiscards,
    tianHu,
    diHu,
    renHu,
    config: state.config,
  });
}

function finalizeWin(
  state: GameState,
  winnerSeat: SeatIndex,
  discarderSeat: SeatIndex | null,
  winningTile: StandardTileId,
  isQiangGang: boolean,
): GameState {
  const selfDraw = discarderSeat === null;
  const scoreRes = buildWinScore(state, winnerSeat, winningTile, selfDraw, isQiangGang);

  const laOutcome = settleHandWithLa({
    winner: winnerSeat,
    discarder: discarderSeat,
    winnerHandFaanWithBase: scoreRes.totalWithBase,
    dealerSeat: state.dealerSeat,
    dealerStreak: state.dealerStreak,
    existingDebts: state.laDebts,
    config: state.config,
  });

  for (const tr of laOutcome.transfers) {
    state.players[tr.from].score -= tr.amount;
    state.players[tr.to].score += tr.amount;
  }
  state.laDebts = laOutcome.nextDebts;

  const dealerKept = winnerSeat === state.dealerSeat;
  const winnerName = state.players[winnerSeat].name;
  pushLog(
    state,
    `🏆 ${winnerName}${selfDraw ? '自摸' : `食 ${state.players[discarderSeat!].name} 出沖`}【${TILE_SHORT_ZH[winningTile]}】！共 ${scoreRes.totalFaan} 番 (+${scoreRes.baseFaan}底 = ${scoreRes.totalWithBase}分)`,
    'win',
  );

  if (!selfDraw) {
    state.players[winnerSeat].concealed.push(winningTile);
    state.players[winnerSeat].concealed = sortTileIds(state.players[winnerSeat].concealed);
  }

  state.phase = 'hand_over';
  state.pendingClaim = null;
  state.handOver = {
    outcome: 'win',
    winner: winnerSeat,
    discarder: discarderSeat,
    winningTile,
    scoreResult: scoreRes,
    transfers: laOutcome.transfers,
    laEvents: laOutcome.events,
    dealerKept,
  };

  return state;
}

function finalizeDraw(state: GameState): GameState {
  pushLog(state, '🌊 牌牆摸盡，本局流局！莊家連莊，拉數保留至下局。', 'alert');
  state.phase = 'hand_over';
  state.pendingClaim = null;
  state.handOver = {
    outcome: 'draw',
    transfers: [],
    laEvents: state.laDebts.length > 0 ? ['流局保留現有拉數'] : [],
    dealerKept: true,
  };
  return state;
}

/** Human or Bot declares self-draw Hu! */
export function executeSelfDrawHu(prevState: GameState, seat: SeatIndex): GameState {
  if (!canSeatSelfDrawHu(prevState, seat)) return prevState;
  const state = cloneState(prevState);
  // Note 8: 花摸另計 — if the flower-win trigger seat self-draws Hu, pay their flower cash bonus too!
  if (state.pendingFlowerWin) {
    if (state.pendingFlowerWin.winner === seat) {
      payPendingFlowerWinCash(state, state.pendingFlowerWin);
    }
    state.pendingFlowerWin = null;
  }
  const winTile = state.lastDrawnTile ?? state.players[seat].concealed[state.players[seat].concealed.length - 1]!;
  return finalizeWin(state, seat, null, winTile, false);
}

/** Human or Bot executes An-Kong (暗槓) or Add-Kong (加槓). */
export function executeSelfKong(
  prevState: GameState,
  seat: SeatIndex,
  kind: 'an_kong' | 'add_kong',
  tile: StandardTileId,
): GameState {
  const state = cloneState(prevState);
  const p = state.players[seat];

  if (kind === 'an_kong') {
    for (let k = 0; k < 4; k++) {
      const idx = p.concealed.indexOf(tile);
      if (idx >= 0) p.concealed.splice(idx, 1);
    }
    p.melds.push({ kind: 'an_kong', tiles: [tile, tile, tile, tile], open: false });
    state.anyMeldOrKongOccurred = true;
    state.players.forEach((pl) => { pl.yiFaEligible = false; });
    pushLog(state, `${p.name} 開暗槓【${TILE_SHORT_ZH[tile]}】`, 'action');
  } else {
    const idx = p.concealed.indexOf(tile);
    if (idx >= 0) p.concealed.splice(idx, 1);
    const mIdx = p.melds.findIndex((m) => m.kind === 'pung' && m.open && m.tiles[0] === tile);
    if (mIdx >= 0) {
      p.melds[mIdx] = { kind: 'add_kong', tiles: [tile, tile, tile, tile], open: true, claimedTile: tile };
    }
    state.anyMeldOrKongOccurred = true;
    state.players.forEach((pl) => { pl.yiFaEligible = false; });
    pushLog(state, `${p.name} 加槓【${TILE_SHORT_ZH[tile]}】`, 'action');

    // Check 搶槓 (Robbing the Kong) by other players in turn order!
    for (let offset = 1; offset <= 3; offset++) {
      const other = ((seat + offset) % 4) as SeatIndex;
      if (!canSeatRonTile(state, other, tile)) continue;
      if (other === 0) {
        const robQueue: SeatIndex[] = [];
        for (let rem = offset + 1; rem <= 3; rem++) {
          robQueue.push(((seat + rem) % 4) as SeatIndex);
        }
        state.phase = 'await_claim';
        state.pendingClaim = {
          discarder: seat,
          tile,
          canHu: true,
          canPung: false,
          canMingKong: false,
          chowOptions: [],
          isQiangGang: true,
          robQueue,
        };
        return state;
      } else {
        return finalizeWin(state, other, seat, tile, true);
      }
    }
  }

  // Draw replacement tile from tail
  const drawRes = drawWithFlowerReplacement(state, seat, true, 'kong');
  if (drawRes.endedByFlowerWin) return state;
  if (!drawRes.tile) return finalizeDraw(state);
  // Note 6: 暗槓時若不能補牌則不能數錢 (pay cash only after replacement tile is successfully drawn!)
  if (kind === 'an_kong') {
    payInstantCashAll(state, seat, getFaanValue('cash_an_gang', state.config), '暗槓');
  }
  state.phase = 'await_discard';
  state.activeSeat = seat;
  return state;
}

/** Records human discard decision quality against AI coach before applying discard! */
function recordHumanDiscardDecision(state: GameState, tile: StandardTileId, declareTing: boolean) {
  if (state.players[0].declaredTing) return; // Forced discard while Ting -> no choice to grade
  const coachCtx = buildCoachContext(state, 0, 'balanced');
  const report = analyzeDiscardOptions(coachCtx);
  const chosenEval = report.candidates.find((c) => c.tile === tile);
  if (!chosenEval) return;

  const evLoss = Math.max(0, Number((report.bestDiscard.netEv - chosenEval.netEv).toFixed(2)));
  const grade = gradeEvLoss(evLoss);
  let category: DecisionRecord['category'] = 'efficiency';
  if (report.stance === 'full_fold' || chosenEval.safety.expectedDealInLoss - report.bestDiscard.safety.expectedDealInLoss >= 2.0) {
    category = 'defense';
  } else if (report.bestDiscard.expectedWinFaan - chosenEval.expectedWinFaan >= 6) {
    category = 'value';
  }

  const explanationZh =
    evLoss <= 0.4
      ? `完美切牌！${chosenEval.reasonZh}`
      : `切 ${TILE_SHORT_ZH[tile]}（EV ${chosenEval.netEv.toFixed(1)}）略遜於最佳切牌 ${TILE_SHORT_ZH[report.bestDiscard.tile]}（EV ${report.bestDiscard.netEv.toFixed(1)}）。${report.bestDiscard.reasonZh}`;

  state.decisionHistory.push({
    turn: state.turnNumber,
    kind: declareTing ? 'ting' : 'discard',
    chosenLabel: declareTing ? `報聽切 ${TILE_SHORT_ZH[tile]}` : `切 ${TILE_SHORT_ZH[tile]}`,
    bestLabel: `切 ${TILE_SHORT_ZH[report.bestDiscard.tile]}`,
    chosenEv: chosenEval.netEv,
    bestEv: report.bestDiscard.netEv,
    evLoss,
    grade,
    category,
    explanationZh,
    handSnapshot: [...state.players[0].concealed],
    meldsSnapshot: state.players[0].melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
    wallRemaining: state.wall.length,
    stanceLabelZh: report.stanceLabelZh,
  });
}

function getLegalChowsForTile(concealed: readonly StandardTileId[], tile: StandardTileId): [StandardTileId, StandardTileId, StandardTileId][] {
  const ps = parseSuited(tile);
  if (!ps) return [];
  const counts = new Map<StandardTileId, number>();
  for (const t of concealed) counts.set(t, (counts.get(t) ?? 0) + 1);

  const res: [StandardTileId, StandardTileId, StandardTileId][] = [];
  const { suit, rank } = ps;
  const make = (r: number) => `${suit}-${r}` as StandardTileId;

  if (rank >= 3 && (counts.get(make(rank - 2)) ?? 0) > 0 && (counts.get(make(rank - 1)) ?? 0) > 0) {
    res.push([make(rank - 2), make(rank - 1), tile]);
  }
  if (rank >= 2 && rank <= 8 && (counts.get(make(rank - 1)) ?? 0) > 0 && (counts.get(make(rank + 1)) ?? 0) > 0) {
    res.push([make(rank - 1), tile, make(rank + 1)]);
  }
  if (rank <= 7 && (counts.get(make(rank + 1)) ?? 0) > 0 && (counts.get(make(rank + 2)) ?? 0) > 0) {
    res.push([tile, make(rank + 1), make(rank + 2)]);
  }
  return res;
}

/**
 * Executes a discard by `seat` (optionally declaring 聽牌), then resolves claims from the other 3 seats!
 * If the human player (seat 0) has a legal claim (Hu / Pung / Kong / Chow), pauses in `await_claim`.
 */
export function executeDiscard(
  prevState: GameState,
  seat: SeatIndex,
  tile: StandardTileId,
  declareTing = false,
): GameState {
  if (prevState.phase !== 'await_discard' || prevState.activeSeat !== seat) return prevState;
  const prevPlayer = prevState.players[seat];
  if (!prevPlayer.concealed.includes(tile)) return prevState;
  // P0-3: Validate that declaring Ting genuinely leaves a tenpai hand
  if (declareTing && (prevPlayer.declaredTing || !getTingDiscardCandidates(prevState, seat).includes(tile))) {
    return prevState;
  }
  // P0-6: Enforce 食換 (食替) unless every tile in hand is forbidden
  if (
    prevPlayer.lastClaimForbiddenDiscards.includes(tile) &&
    prevPlayer.concealed.some((t) => !prevPlayer.lastClaimForbiddenDiscards.includes(t))
  ) {
    return prevState;
  }

  const state = cloneState(prevState);
  const p = state.players[seat];

  // Record human decision before mutating hand
  if (seat === 0) {
    recordHumanDiscardDecision(state, tile, declareTing);
  }

  // If a Ting player passed a self-draw win when discarding, enforce ron 過水 (self-draw stays legal)
  if (canSeatSelfDrawHu(state, seat) && p.declaredTing) {
    p.permanentlyPassedAfterTing = true;
  }

  // Check freshness BEFORE pushing to discardHistory (for 跟打/圍打 cash rule)
  const tileWasFresh = isTileFreshOnTable(state, tile);
  const prevStreak = state.freshDiscardStreak;

  const idx = p.concealed.indexOf(tile);
  if (idx < 0) return state;
  p.concealed.splice(idx, 1);
  p.discards.push(tile);
  p.discardHistory.push(tile);
  p.lastClaimForbiddenDiscards = [];
  p.passedWinThisTurn = false; // resets own pass lock after discarding
  state.lastDrawnTile = null;
  state.lastDrawSource = null;

  if (declareTing && !p.declaredTing) {
    p.declaredTing = true;
    p.tingDiscardIndex = p.discards.length - 1;
    p.yiFaEligible = true;
    const isTianDi = p.tingDiscardIndex === 0 && !state.anyMeldOrKongOccurred;
    p.declaredTianDiTing = isTianDi;
    pushLog(state, `🔔 ${p.name} 宣告【${isTianDi ? '天/地聽' : '聽牌 (報聽)'}】並打出 ${TILE_SHORT_ZH[tile]}！`, 'alert');
  } else {
    // Once a Ting player discards again without winning, 一發 expires!
    if (p.declaredTing) p.yiFaEligible = false;
    pushLog(state, `${p.name} 打出 ${TILE_SHORT_ZH[tile]}`, 'info');
  }

  // Resolve or update 3-in-a-row fresh-tile follow cash rule (跟打/圍打):
  // - 3 consecutive players discard the same FRESH tile -> 4th player MUST follow or pay 5 to everyone;
  //   if 4th player follows -> 1st player pays 5 to everyone!
  const nextSeatExpected = ((seat + 1) % 4) as SeatIndex;
  const genDaFaan = getFaanValue('cash_gen_da', state.config);
  if (prevStreak && prevStreak.count === 3 && prevStreak.expectedNextSeat === seat) {
    state.freshDiscardStreak = null;
    if (tile === prevStreak.tile) {
      const firstPlayer = state.players[prevStreak.firstSeat];
      payInstantPenaltyAll(
        state,
        prevStreak.firstSeat,
        genDaFaan,
        `💸 四家跟打生張【${TILE_SHORT_ZH[tile]}】！首家 ${firstPlayer.name} 賠三家各 ${genDaFaan} 番（共 -${genDaFaan * 3}）`,
      );
    } else {
      payInstantPenaltyAll(
        state,
        seat,
        genDaFaan,
        `💸 三家圍打【${TILE_SHORT_ZH[prevStreak.tile]}】斷纜！${p.name} 未能跟打，賠三家各 ${genDaFaan} 番（共 -${genDaFaan * 3}）`,
      );
      if (tileWasFresh) {
        state.freshDiscardStreak = { tile, firstSeat: seat, count: 1, expectedNextSeat: nextSeatExpected };
      }
    }
  } else if (prevStreak && prevStreak.expectedNextSeat === seat && tile === prevStreak.tile && prevStreak.count < 3) {
    const newCount = prevStreak.count + 1;
    state.freshDiscardStreak = {
      ...prevStreak,
      count: newCount,
      expectedNextSeat: nextSeatExpected,
    };
    if (newCount === 3 && state.config.enableInstantCash && genDaFaan > 0) {
      pushLog(
        state,
        `🔥 三家連打生張【${TILE_SHORT_ZH[tile]}】！${state.players[nextSeatExpected].name} 須跟打否則賠三家各 ${genDaFaan} 番`,
        'alert',
      );
    }
  } else if (tileWasFresh) {
    state.freshDiscardStreak = { tile, firstSeat: seat, count: 1, expectedNextSeat: nextSeatExpected };
  } else {
    state.freshDiscardStreak = null;
  }

  state.totalTableDiscards++;
  state.lastDiscard = { seat, tile };
  if (state.players.some((pl) => pl.declaredTing)) {
    state.discardsAfterTing.push(tile);
  }

  // Evaluate claims from the other 3 players in priority order: 胡 > 碰/槓 > 上
  return resolveClaimsAfterDiscard(state, seat, tile);
}

function resolveClaimsAfterDiscard(state: GameState, discarder: SeatIndex, tile: StandardTileId): GameState {
  const isFlowerWinEnd = Boolean(state.pendingFlowerWin);

  // 1. Check if human (seat 0) has any legal claim on this discard
  if (discarder !== 0) {
    const human = state.players[0];
    const canHu = canSeatRonTile(state, 0, tile);

    const sameCount = human.concealed.filter((t) => t === tile).length;
    const canPung = !isFlowerWinEnd && !human.declaredTing && sameCount >= 2;
    const canMingKong = !isFlowerWinEnd && !human.declaredTing && sameCount >= 3 && state.wall.length > 0;
    const isNextPlayer = ((discarder + 1) % 4) === 0;
    const chowOptions =
      !isFlowerWinEnd && !human.declaredTing && isNextPlayer ? getLegalChowsForTile(human.concealed, tile) : [];

    // Before prompting human for pung/chow, check if a BOT can 胡 (Hu beats Pung/Chow!)
    if (!canHu) {
      for (let offset = 1; offset <= 3; offset++) {
        const s = ((discarder + offset) % 4) as SeatIndex;
        if (s === 0) continue;
        if (canSeatRonTile(state, s, tile)) {
          if (state.pendingFlowerWin) {
            pushLog(state, `⚠️ 補花後打出出沖，取消【${state.pendingFlowerWin.label}】現金獎！`, 'alert');
            state.pendingFlowerWin = null;
          }
          return finalizeWin(state, s, discarder, tile, false);
        }
      }
    }

    if (canHu || canPung || canMingKong || chowOptions.length > 0) {
      state.phase = 'await_claim';
      state.pendingClaim = {
        discarder,
        tile,
        canHu,
        canPung,
        canMingKong,
        chowOptions,
        isQiangGang: false,
      };
      return state;
    }
  }

  return resolveBotClaimsAndAdvance(state, discarder, tile);
}

function resolveBotClaimsAndAdvance(state: GameState, discarder: SeatIndex, tile: StandardTileId): GameState {
  // Priority 1: Bot Hu
  for (let offset = 1; offset <= 3; offset++) {
    const s = ((discarder + offset) % 4) as SeatIndex;
    if (s === 0) continue;
    if (canSeatRonTile(state, s, tile)) {
      if (state.pendingFlowerWin) {
        pushLog(state, `⚠️ 補花後打出出沖，取消【${state.pendingFlowerWin.label}】現金獎！`, 'alert');
        state.pendingFlowerWin = null;
      }
      return finalizeWin(state, s, discarder, tile, false);
    }
  }

  // Note 8: Pending 七搶一 / 八仙過海 — discard did NOT deal in, so pay cash and end hand now!
  if (state.pendingFlowerWin) {
    return resolvePendingFlowerWin(state);
  }

  // Priority 2: Bot Pung / Ming-Kong
  for (let offset = 1; offset <= 3; offset++) {
    const s = ((discarder + offset) % 4) as SeatIndex;
    if (s === 0) continue;
    const bp = state.players[s];
    if (bp.declaredTing) continue;
    const sameCount = bp.concealed.filter((t) => t === tile).length;
    if (sameCount < 2) continue;

    const opts: CallOption[] = [
      { kind: 'pass', labelZh: '過水', tile },
      { kind: 'pung', labelZh: `碰 ${TILE_SHORT_ZH[tile]}`, tile },
    ];
    if (sameCount >= 3 && state.wall.length > 0) {
      opts.push({ kind: 'ming_kong', labelZh: `明槓 ${TILE_SHORT_ZH[tile]}`, tile });
    }
    const callReport = analyzeCallOptions(buildCoachContext(state, s), opts);
    if (callReport.bestOption.option.kind !== 'pass') {
      return applyClaimToSeat(state, s, discarder, callReport.bestOption.option);
    }
  }

  // Priority 3: Next-seat Bot Chow
  const nextSeat = ((discarder + 1) % 4) as SeatIndex;
  if (nextSeat !== 0 && !state.players[nextSeat].declaredTing) {
    const chows = getLegalChowsForTile(state.players[nextSeat].concealed, tile);
    if (chows.length > 0) {
      const opts: CallOption[] = [
        { kind: 'pass', labelZh: '過水', tile },
        ...chows.map((c) => ({
          kind: 'chow' as const,
          labelZh: `上 ${c.map((x) => TILE_SHORT_ZH[x]).join('')}`,
          tile,
          chowTiles: c,
        })),
      ];
      const callReport = analyzeCallOptions(buildCoachContext(state, nextSeat), opts);
      if (callReport.bestOption.option.kind !== 'pass') {
        return applyClaimToSeat(state, nextSeat, discarder, callReport.bestOption.option);
      }
    }
  }

  // No claims -> next seat draws from wall!
  return advanceTurnAndDraw(state, nextSeat);
}

function computeForbiddenDiscardsForClaim(opt: CallOption): StandardTileId[] {
  const forbidden: StandardTileId[] = [opt.tile];
  if (opt.kind === 'chow' && opt.chowTiles) {
    // Standard 食替 (kuikae): forbid both the claimed tile AND the opposite end of the run when claiming an end tile.
    const [low, , high] = opt.chowTiles;
    const pLow = parseSuited(low);
    const pHigh = parseSuited(high);
    if (pLow && pHigh) {
      if (opt.tile === low && pHigh.rank < 9) {
        forbidden.push(`${pHigh.suit}-${pHigh.rank + 1}` as StandardTileId);
      } else if (opt.tile === high && pLow.rank > 1) {
        forbidden.push(`${pLow.suit}-${pLow.rank - 1}` as StandardTileId);
      }
    }
  }
  return forbidden;
}

function applyClaimToSeat(
  state: GameState,
  claimer: SeatIndex,
  discarder: SeatIndex,
  opt: CallOption,
): GameState {
  const p = state.players[claimer];
  // Remove claimed tile from discarder's visual river (note: totalTableDiscards stays incremented per Note 4!).
  // If the discarder's Ting declaration discard is claimed, tingDiscardIndex naturally stays at dRiver.length
  // so their next uncalled discard is rotated sideways (standard Mahjong rule).
  const dRiver = state.players[discarder].discards;
  if (dRiver.length > 0 && dRiver[dRiver.length - 1] === opt.tile) {
    dRiver.pop();
  }
  state.anyMeldOrKongOccurred = true;
  state.players.forEach((pl) => { pl.yiFaEligible = false; });
  state.pendingClaim = null;
  state.freshDiscardStreak = null; // Claiming a discard breaks any consecutive follow streak

  if (opt.kind === 'pung') {
    for (let k = 0; k < 2; k++) {
      const idx = p.concealed.indexOf(opt.tile);
      if (idx >= 0) p.concealed.splice(idx, 1);
    }
    p.melds.push({ kind: 'pung', tiles: [opt.tile, opt.tile, opt.tile], open: true, claimedTile: opt.tile, fromSeat: discarder });
    p.lastClaimForbiddenDiscards = computeForbiddenDiscardsForClaim(opt);
    state.lastDrawnTile = null;
    state.lastDrawSource = null;
    pushLog(state, `${p.name} 碰【${TILE_SHORT_ZH[opt.tile]}】`, 'action');
    state.activeSeat = claimer;
    state.phase = 'await_discard';
    state.turnNumber++;
    return state;
  }

  if (opt.kind === 'chow' && opt.chowTiles) {
    let skipped = false;
    for (const t of opt.chowTiles) {
      if (!skipped && t === opt.tile) {
        skipped = true;
        continue;
      }
      const idx = p.concealed.indexOf(t);
      if (idx >= 0) p.concealed.splice(idx, 1);
    }
    p.melds.push({ kind: 'chow', tiles: [...opt.chowTiles], open: true, claimedTile: opt.tile, fromSeat: discarder });
    p.lastClaimForbiddenDiscards = computeForbiddenDiscardsForClaim(opt);
    state.lastDrawnTile = null;
    state.lastDrawSource = null;
    pushLog(state, `${p.name} 上【${opt.chowTiles.map((x) => TILE_SHORT_ZH[x]).join('')}】`, 'action');
    state.activeSeat = claimer;
    state.phase = 'await_discard';
    state.turnNumber++;
    return state;
  }

  if (opt.kind === 'ming_kong') {
    for (let k = 0; k < 3; k++) {
      const idx = p.concealed.indexOf(opt.tile);
      if (idx >= 0) p.concealed.splice(idx, 1);
    }
    p.melds.push({ kind: 'ming_kong', tiles: [opt.tile, opt.tile, opt.tile, opt.tile], open: true, claimedTile: opt.tile, fromSeat: discarder });
    pushLog(state, `${p.name} 明槓【${TILE_SHORT_ZH[opt.tile]}】`, 'action');
    const drawRes = drawWithFlowerReplacement(state, claimer, true, 'kong');
    if (drawRes.endedByFlowerWin) return state;
    if (!drawRes.tile) return finalizeDraw(state);
    state.activeSeat = claimer;
    state.phase = 'await_discard';
    state.turnNumber++;
    return state;
  }

  return state;
}

function advanceTurnAndDraw(state: GameState, nextSeat: SeatIndex): GameState {
  if (state.wall.length === 0) {
    return finalizeDraw(state);
  }
  state.activeSeat = nextSeat;
  state.turnNumber++;
  state.pendingClaim = null;

  const drawRes = drawWithFlowerReplacement(state, nextSeat, false, 'wall');
  if (drawRes.endedByFlowerWin) return state;
  if (!drawRes.tile) return finalizeDraw(state);

  state.phase = 'await_discard';
  return state;
}

/** Human responds to a pending claim prompt (`hu`, `pung`, `ming_kong`, `chow`, or `pass`). */
export function resolveHumanClaim(
  prevState: GameState,
  action: 'hu' | 'pass' | 'pung' | 'ming_kong' | 'chow',
  chowTiles?: [StandardTileId, StandardTileId, StandardTileId],
): GameState {
  const state = cloneState(prevState);
  const prompt = state.pendingClaim;
  if (!prompt) return state;

  if (action === 'hu') {
    if (state.pendingFlowerWin) {
      pushLog(state, `⚠️ 補花後打出出沖，取消【${state.pendingFlowerWin.label}】現金獎！`, 'alert');
      state.pendingFlowerWin = null;
    }
    return finalizeWin(state, 0, prompt.discarder, prompt.tile, prompt.isQiangGang);
  }

  // Record human call vs pass EV decision if it wasn't a missed Hu
  if (!prompt.canHu && (prompt.canPung || prompt.canMingKong || prompt.chowOptions.length > 0)) {
    const opts: CallOption[] = [{ kind: 'pass', labelZh: '過水', tile: prompt.tile }];
    if (prompt.canPung) opts.push({ kind: 'pung', labelZh: `碰 ${TILE_SHORT_ZH[prompt.tile]}`, tile: prompt.tile });
    if (prompt.canMingKong) opts.push({ kind: 'ming_kong', labelZh: `明槓 ${TILE_SHORT_ZH[prompt.tile]}`, tile: prompt.tile });
    for (const c of prompt.chowOptions) {
      opts.push({ kind: 'chow', labelZh: `上 ${c.map((x) => TILE_SHORT_ZH[x]).join('')}`, tile: prompt.tile, chowTiles: c });
    }
    const callReport = analyzeCallOptions(buildCoachContext(state, 0, 'balanced'), opts);
    const chosenOpt = callReport.options.find(
      (o) =>
        o.option.kind === action &&
        (action !== 'chow' || o.option.chowTiles?.join(',') === chowTiles?.join(',')),
    );
    if (chosenOpt) {
      const evLoss = Math.max(0, Number((callReport.bestOption.netEv - chosenOpt.netEv).toFixed(2)));
      state.decisionHistory.push({
        turn: state.turnNumber,
        kind: 'call',
        chosenLabel: chosenOpt.option.labelZh,
        bestLabel: callReport.bestOption.option.labelZh,
        chosenEv: chosenOpt.netEv,
        bestEv: callReport.bestOption.netEv,
        evLoss,
        grade: gradeEvLoss(evLoss),
        category: 'call',
        explanationZh: callReport.summaryZh,
        handSnapshot: [...state.players[0].concealed],
        meldsSnapshot: state.players[0].melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
        wallRemaining: state.wall.length,
        stanceLabelZh: '鳴牌決策',
      });
    }
  }

  // If human passed a Hu (either by passing or choosing pung/kong/chow instead) -> enforce 過水!
  if (prompt.canHu) {
    state.players[0].passedWinThisTurn = true;
    if (state.players[0].declaredTing) state.players[0].permanentlyPassedAfterTing = true;
  }

  state.pendingClaim = null;

  if (prompt.isQiangGang) {
    // P0-1: Check remaining seats in robQueue before drawing replacement tile!
    for (const other of prompt.robQueue ?? []) {
      if (canSeatRonTile(state, other, prompt.tile)) {
        return finalizeWin(state, other, prompt.discarder, prompt.tile, true);
      }
    }
    // No remaining seat robs -> original seat draws replacement tile from tail
    const drawRes = drawWithFlowerReplacement(state, prompt.discarder, true, 'kong');
    if (drawRes.endedByFlowerWin) return state;
    if (!drawRes.tile) return finalizeDraw(state);
    state.activeSeat = prompt.discarder;
    state.phase = 'await_discard';
    return state;
  }

  // P0-5: When human had Hu available and chose pung/ming_kong/chow instead, check bot Hu priority first!
  if (prompt.canHu) {
    for (let offset = 1; offset <= 3; offset++) {
      const s = ((prompt.discarder + offset) % 4) as SeatIndex;
      if (s === 0) continue;
      if (canSeatRonTile(state, s, prompt.tile)) {
        if (state.pendingFlowerWin) {
          pushLog(state, `⚠️ 補花後打出出沖，取消【${state.pendingFlowerWin.label}】現金獎！`, 'alert');
          state.pendingFlowerWin = null;
        }
        return finalizeWin(state, s, prompt.discarder, prompt.tile, false);
      }
    }
  }

  // Note 8: If pendingFlowerWin is active and human passed Hu (and no bot can Hu), resolve flower win now!
  if (state.pendingFlowerWin) {
    return resolvePendingFlowerWin(state);
  }

  if (action === 'pung') {
    return applyClaimToSeat(state, 0, prompt.discarder, { kind: 'pung', labelZh: '碰', tile: prompt.tile });
  }
  if (action === 'ming_kong') {
    return applyClaimToSeat(state, 0, prompt.discarder, { kind: 'ming_kong', labelZh: '明槓', tile: prompt.tile });
  }
  if (action === 'chow' && chowTiles) {
    // Before applying human chow, check if any bot wants to pung/ming_kong (priority: 碰/槓 > 上)
    for (let offset = 1; offset <= 3; offset++) {
      const s = ((prompt.discarder + offset) % 4) as SeatIndex;
      if (s === 0) continue;
      const bp = state.players[s];
      const sameCount = bp.concealed.filter((t) => t === prompt.tile).length;
      if (!bp.declaredTing && sameCount >= 2) {
        const opts: CallOption[] = [
          { kind: 'pass', labelZh: '過水', tile: prompt.tile },
          { kind: 'pung', labelZh: `碰 ${TILE_SHORT_ZH[prompt.tile]}`, tile: prompt.tile },
        ];
        if (sameCount >= 3 && state.wall.length > 0) {
          opts.push({ kind: 'ming_kong', labelZh: `明槓 ${TILE_SHORT_ZH[prompt.tile]}`, tile: prompt.tile });
        }
        const rep = analyzeCallOptions(buildCoachContext(state, s), opts);
        if (rep.bestOption.option.kind !== 'pass') {
          return applyClaimToSeat(state, s, prompt.discarder, rep.bestOption.option);
        }
      }
    }
    return applyClaimToSeat(state, 0, prompt.discarder, { kind: 'chow', labelZh: '上', tile: prompt.tile, chowTiles });
  }

  // Human passed -> let bots resolve claims or advance turn
  return resolveBotClaimsAndAdvance(state, prompt.discarder, prompt.tile);
}

/** Executes ONE AI bot turn (for `state.activeSeat` when `!players[activeSeat].isHuman`). */
export function stepBotTurn(prevState: GameState): GameState {
  if (prevState.phase !== 'await_discard') return prevState;
  const seat = prevState.activeSeat;
  const p = prevState.players[seat];
  if (p.isHuman) return prevState;

  // 1. Self-draw Hu!
  if (canSeatSelfDrawHu(prevState, seat)) {
    return executeSelfDrawHu(prevState, seat);
  }

  // 2. If already declared Ting -> forced to discard the exact newly drawn tile!
  if (p.declaredTing && prevState.lastDrawnTile && p.concealed.includes(prevState.lastDrawnTile)) {
    return executeDiscard(prevState, seat, prevState.lastDrawnTile, false);
  }

  const coachCtx = buildCoachContext(prevState, seat);
  const report = analyzeDiscardOptions(coachCtx);

  // 3. Check An-Kong / Add-Kong via Coach EV (so bots don't blindly break chows for an-kong!)
  const selfKongs = getSelfKongOptions(prevState, seat);
  if (selfKongs.length > 0) {
    const kongOpts: CallOption[] = [
      { kind: 'pass', labelZh: '不開槓', tile: selfKongs[0]!.tile },
      ...selfKongs
        .filter((k) => k.kind === 'an_kong' || report.stance !== 'full_fold')
        .map((k) => ({
          kind: k.kind,
          labelZh: k.kind === 'an_kong' ? `暗槓 ${TILE_SHORT_ZH[k.tile]}` : `加槓 ${TILE_SHORT_ZH[k.tile]}`,
          tile: k.tile,
        })),
    ];
    if (kongOpts.length > 1) {
      const kongReport = analyzeCallOptions(coachCtx, kongOpts);
      const bestKong = kongReport.bestOption.option;
      if (bestKong.kind === 'an_kong' || bestKong.kind === 'add_kong') {
        return executeSelfKong(prevState, seat, bestKong.kind, bestKong.tile);
      }
    }
  }

  // 4. Pick optimal discard via Coach EV engine with bot's style, respecting all 食替 forbidden tiles!
  const allowedCandidates = report.candidates.filter(
    (c) => !p.lastClaimForbiddenDiscards.includes(c.tile),
  );
  const chosen = (allowedCandidates[0] ?? report.bestDiscard).tile;

  // Decide whether to declare 聽牌
  const shouldTing = Boolean(
    !p.declaredTing &&
      !prevState.pendingFlowerWin &&
      report.bestDiscard.tile === chosen &&
      report.tingRecommendation?.canTing &&
      report.tingRecommendation.shouldTing,
  );

  return executeDiscard(prevState, seat, chosen, shouldTing);
}
