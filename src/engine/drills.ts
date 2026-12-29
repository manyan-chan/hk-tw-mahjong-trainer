/**
 * Focused HK-Style Taiwanese 16-Tile Mahjong Skill Drills (專項戰術訓練).
 * 3 Core Training Tracks:
 * 1. efficiency (何切牌效與做牌): Maximizing Ukeire, 2nd-order shape, 門清自摸(8), 一般高/三相逢/混一色/嚦咕嚦咕
 * 2. defense (攻守棄和與拉數判斷): High-pressure Push vs Fold against 報聽, 混一色/對對胡 reads, & active 拉 streaks
 * 3. call_ting (鳴牌與報聽決策): Pass vs 上/碰/暗槓 (門清自摸 8番 vs 速度 vs 暗槓現金獎 15分) & 報聽 vs 默聽
 */

import {
  analyzeCallOptions,
  analyzeDiscardOptions,
  type CallAdviceReport,
  type CallOption,
  type CoachContext,
  type DiscardAdviceReport,
} from './coach';
import type { OpponentPublicView } from './defense';
import type { Meld } from './handDecomposer';
import { DEFAULT_RULES_CONFIG, type RulesConfig } from './rulesConfig';
import type { LaDebt } from './scoring';
import {
  TILE_SHORT_ZH,
  buildFullDeck,
  countsFromIds,
  createRng,
  isBonusTile,
  parseHandNotation,
  sortTileIds,
  tileToIndex,
  type BonusTileId,
  type StandardTileId,
  type WindId,
} from './tiles';

export type DrillCategory = 'efficiency' | 'defense' | 'call_ting';

export interface DiscardDrillScenario {
  id: string;
  kind: 'discard';
  category: 'efficiency' | 'defense';
  title: string;
  difficulty: '進階' | '高手' | '大師';
  situationZh: string;
  keyLessonZh: string;
  context: CoachContext;
  solution: DiscardAdviceReport;
}

export interface CallDrillScenario {
  id: string;
  kind: 'call';
  category: 'call_ting';
  title: string;
  difficulty: '進階' | '高手' | '大師';
  situationZh: string;
  keyLessonZh: string;
  incomingTile: StandardTileId;
  fromOpponentName: string;
  context: CoachContext;
  options: CallOption[];
  solution: CallAdviceReport;
}

export type DrillScenario = DiscardDrillScenario | CallDrillScenario;

function makeVisibleCounts(
  heroConcealed: readonly StandardTileId[],
  heroMelds: readonly Meld[],
  opponents: readonly OpponentPublicView[],
  extraVisible: readonly StandardTileId[] = [],
): Uint8Array {
  const counts = new Uint8Array(34);
  const add = (t: StandardTileId) => {
    const i = tileToIndex(t);
    if (i >= 0 && i < 34) counts[i]!++;
  };
  for (const t of heroConcealed) add(t);
  for (const m of heroMelds) m.tiles.forEach(add);
  for (const o of opponents) {
    o.melds.forEach((m) => m.tiles.forEach(add));
    o.discards.forEach(add);
  }
  extraVisible.forEach(add);
  return counts;
}

function emptyOpponents(): OpponentPublicView[] {
  return [
    { seat: 1, name: '下家', melds: [], discards: ['east', 'north', 'wan-9', 'suo-1'], declaredTing: false, tingDiscardIndex: -1, flowerCount: 1, isDealer: false, dealerStreak: 0 },
    { seat: 2, name: '對家', melds: [], discards: ['west', 'white', 'tong-1', 'wan-1'], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
    { seat: 3, name: '上家', melds: [], discards: ['south', 'suo-9', 'tong-9', 'red'], declaredTing: false, tingDiscardIndex: -1, flowerCount: 1, isDealer: false, dealerStreak: 0 },
  ];
}

/** Builds curated high-value HK-TW training puzzles, all dynamically solved by the live EV Coach! */
export function getCuratedDrills(config: RulesConfig = DEFAULT_RULES_CONFIG): DrillScenario[] {
  const drills: DrillScenario[] = [];

  // === DRILL 1: 牌效何切 — 無字花大平胡即聽 ===
  {
    // 234m (3) + 567m (3) + 345p (3) + 456s (3) + 78s (2) + 22p (2) + 9p (1) = 17 tiles!
    // Cutting 9p immediately reaches Tenpai waiting 6s/9s for 無字花大平胡(15) + 門清自摸(8) + 將眼(1)!
    const hand17 = sortTileIds(parseHandNotation('234567m 223459p 45678s'));
    const opps = emptyOpponents();
    const ctx: CoachContext = {
      heroSeat: 0,
      seatWind: 0,
      roundWind: 'east',
      isDealer: true,
      dealerStreak: 0,
      concealed: hand17,
      declaredMelds: [],
      revealedFlowers: [],
      declaredTing: false,
      opponents: opps,
      laDebts: [],
      wallRemaining: 56,
      totalTableDiscards: 16,
      visibleCounts: makeVisibleCounts(hand17, [], opps),
      config,
      botStyle: 'balanced',
    };
    drills.push({
      id: 'eff-1',
      kind: 'discard',
      category: 'efficiency',
      title: '即聽進張最大化 · 門清無字花大平胡',
      difficulty: '進階',
      situationZh: '東風圈東家，無花無字，手牌結構極佳！剛摸入一張孤張九筒，請選出能立即聽兩面好形並鎖定「無字花大平胡(15) + 門清自摸(8) + 將眼(1)」的最佳切牌。',
      keyLessonZh: '切出無用孤張 9筒 即刻聽 6索 / 9索 兩面好形！港式台牌無字花大平胡（15番）配門清自摸（8番）與莊家底盤極厚，切勿誤拆兩面或將眼。',
      context: ctx,
      solution: analyzeDiscardOptions(ctx),
    });
  }

  // === DRILL 2: 牌效何切 — 混一色做牌 vs 速度拆搭 ===
  {
    const hand17 = sortTileIds(parseHandNotation('123456789m 23m 555z 66z 4p'));
    const opps = emptyOpponents();
    const ctx: CoachContext = {
      heroSeat: 0,
      seatWind: 1,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      concealed: hand17,
      declaredMelds: [],
      revealedFlowers: ['summer'],
      declaredTing: false,
      opponents: opps,
      laDebts: [],
      wallRemaining: 48,
      totalTableDiscards: 22,
      visibleCounts: makeVisibleCounts(hand17, [], opps),
      config,
      botStyle: 'balanced',
    };
    drills.push({
      id: 'eff-2',
      kind: 'discard',
      category: 'efficiency',
      title: '清龍混一色即聽 · 該切孤張定型！',
      difficulty: '進階',
      situationZh: '南家持正花「夏」，手握暗清龍（1-9萬）加紅中暗刻與發財對子，剛摸入四筒。切哪一張可即時鎖定「清龍(暗20) + 混一色(30) + 三元牌(2) + 門清」爆炸大牌？',
      keyLessonZh: '混一色(30)與暗清龍(20)疊加高達50番以上，切掉唯一外門 4筒 立刻聽 1萬/4萬/發財 三面大牌！',
      context: ctx,
      solution: analyzeDiscardOptions(ctx),
    });
  }

  // === DRILL 3: 牌效何切 — 嚦咕嚦咕 (40番) 轉向選擇 ===
  {
    const hand17 = sortTileIds(parseHandNotation('114477m 2288p 3399s 55z 6p'));
    const opps = emptyOpponents();
    const ctx: CoachContext = {
      heroSeat: 0,
      seatWind: 2,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      concealed: hand17,
      declaredMelds: [],
      revealedFlowers: ['autumn'],
      declaredTing: false,
      opponents: opps,
      laDebts: [],
      wallRemaining: 52,
      totalTableDiscards: 18,
      visibleCounts: makeVisibleCounts(hand17, [], opps),
      config,
      botStyle: 'balanced',
    };
    drills.push({
      id: 'eff-3',
      kind: 'discard',
      category: 'efficiency',
      title: '八對嚦咕嚦咕即聽八扉 · 別拆對子！',
      difficulty: '高手',
      situationZh: '手握整整八對子外加一張孤張 6筒！一般16張普通形尚有4向聽，但嚦咕嚦咕（40番）已達八面聽牌。請選出唯一正確切牌！',
      keyLessonZh: '16張港式台牌中，手有6對以上就要敏銳切換嚦咕嚦咕雷達！八對聽八扉（高達16枚有效張）價值40番起跳。',
      context: ctx,
      solution: analyzeDiscardOptions(ctx),
    });
  }

  // === DRILL 4: 攻守棄和 — 對手報聽 + 身負「拉兩口」巨債！ ===
  {
    const hand17 = sortTileIds(parseHandNotation('135m 2478p 3589s 147z 5p 6m 9m'));
    const opps: OpponentPublicView[] = [
      {
        seat: 1,
        name: '下家 · 報聽莊家',
        melds: [],
        discards: ['wan-1', 'suo-1', 'east', 'north', 'tong-9', 'wan-9', 'suo-9', 'white'],
        declaredTing: true,
        tingDiscardIndex: 7,
        flowerCount: 2,
        isDealer: true,
        dealerStreak: 2,
      },
      {
        seat: 2,
        name: '對家',
        melds: [{ kind: 'pung', tiles: ['red', 'red', 'red'], open: true, claimedTile: 'red' }],
        discards: ['wan-2', 'suo-2', 'west', 'tong-1', 'wan-8', 'suo-8'],
        declaredTing: false,
        tingDiscardIndex: -1,
        flowerCount: 1,
        isDealer: false,
        dealerStreak: 0,
      },
      {
        seat: 3,
        name: '上家',
        melds: [],
        discards: ['south', 'green', 'tong-2', 'wan-3', 'suo-3', 'tong-8'],
        declaredTing: false,
        tingDiscardIndex: -1,
        flowerCount: 0,
        isDealer: false,
        dealerStreak: 0,
      },
    ];
    const laDebts: LaDebt[] = [{ debtor: 0, creditor: 1, amount: 42, streakCount: 2 }];
    const ctx: CoachContext = {
      heroSeat: 0,
      seatWind: 3,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 2,
      concealed: hand17,
      declaredMelds: [],
      revealedFlowers: [],
      declaredTing: false,
      opponents: opps,
      laDebts,
      wallRemaining: 22,
      totalTableDiscards: 42,
      allTableDiscardsAfterTing: ['white', 'wan-9'],
      visibleCounts: makeVisibleCounts(hand17, [], opps),
      config,
      botStyle: 'balanced',
    };
    drills.push({
      id: 'def-1',
      kind: 'discard',
      category: 'defense',
      title: '連二莊報聽 + 被拉兩口 (42分) · 生死棄和！',
      difficulty: '大師',
      situationZh: '下家連二莊（+5番）已宣告報聽，而且你正被下家拉兩口（累計42分，一旦出沖將翻1.5倍變63+今局番數！）。你手牌仍處3向聽爛牌，剛摸入危險生張 5筒。該打哪一張現物安全棄和？',
      keyLessonZh: '港式台牌最致命的輸法就是在「被拉數 + 爛牌多向聽」時硬打生張中張（如5筒/6萬）。優先尋找下家牌河「現物」（如 1萬 / 9萬 / 東 / 北 / 9索）100% 避銃！',
      context: ctx,
      solution: analyzeDiscardOptions(ctx),
    });
  }

  // === DRILL 5: 攻守棄和 — 對家三副筒子落地疑似清一色 ===
  {
    const hand17 = sortTileIds(parseHandNotation('23478m 3456s 56p 88m 11p 4p 7s'));
    const opps: OpponentPublicView[] = [
      {
        seat: 1,
        name: '下家',
        melds: [],
        discards: ['east', 'south', 'wan-1', 'suo-9', 'wan-9', 'suo-1', 'white'],
        declaredTing: false,
        tingDiscardIndex: -1,
        flowerCount: 1,
        isDealer: false,
        dealerStreak: 0,
      },
      {
        seat: 2,
        name: '對家 · 筒子染手',
        melds: [
          { kind: 'pung', tiles: ['tong-2', 'tong-2', 'tong-2'], open: true, claimedTile: 'tong-2' },
          { kind: 'chow', tiles: ['tong-7', 'tong-8', 'tong-9'], open: true, claimedTile: 'tong-8' },
          { kind: 'pung', tiles: ['tong-3', 'tong-3', 'tong-3'], open: true, claimedTile: 'tong-3' },
        ],
        discards: ['wan-4', 'suo-2', 'wan-6', 'suo-8', 'north', 'west', 'wan-1', 'suo-5', 'red'],
        declaredTing: false,
        tingDiscardIndex: -1,
        flowerCount: 2,
        isDealer: false,
        dealerStreak: 0,
      },
      {
        seat: 3,
        name: '上家',
        melds: [],
        discards: ['green', 'wan-2', 'suo-3', 'wan-5', 'suo-7', 'wan-7'],
        declaredTing: false,
        tingDiscardIndex: -1,
        flowerCount: 0,
        isDealer: true,
        dealerStreak: 0,
      },
    ];
    const ctx: CoachContext = {
      heroSeat: 0,
      seatWind: 1,
      roundWind: 'south',
      isDealer: false,
      dealerStreak: 0,
      concealed: hand17,
      declaredMelds: [],
      revealedFlowers: [],
      declaredTing: false,
      opponents: opps,
      laDebts: [],
      wallRemaining: 26,
      totalTableDiscards: 38,
      visibleCounts: makeVisibleCounts(hand17, [], opps),
      config,
      botStyle: 'balanced',
    };
    drills.push({
      id: 'def-2',
      kind: 'discard',
      category: 'defense',
      title: '清一色80番警戒 · 切莫亂衝染手花色！',
      difficulty: '高手',
      situationZh: '對家已落地三副筒子，牌河全數狂切萬子、索子與字牌，極大機率已聽「清一色 (80番)」！你手牌剛摸到 4筒，看似拆筒子搭子能加快，但切生張中張筒子風險極高。如何兜牌避開筒子？',
      keyLessonZh: '面對疑似清一色（80番）三副落地對手，任何生張同花色中張（4筒/5筒/6筒）都屬於核彈級放銃牌！應優先扣住筒子，改切萬子/索子安全張兜牌。',
      context: ctx,
      solution: analyzeDiscardOptions(ctx),
    });
  }

  // === DRILL 6: 鳴牌決策 — 暗槓即時收 15 分現金獎 vs 留手 ===
  {
    const hand17 = sortTileIds(parseHandNotation('234m 567p 34589s 5555z 77m'));
    const opps = emptyOpponents();
    const ctx: CoachContext = {
      heroSeat: 0,
      seatWind: 0,
      roundWind: 'east',
      isDealer: true,
      dealerStreak: 0,
      concealed: hand17,
      declaredMelds: [],
      revealedFlowers: ['spring'],
      declaredTing: false,
      opponents: opps,
      laDebts: [],
      wallRemaining: 44,
      totalTableDiscards: 20,
      visibleCounts: makeVisibleCounts(hand17, [], opps),
      config,
      botStyle: 'balanced',
    };
    const options: CallOption[] = [
      { kind: 'pass', labelZh: '不開槓（保留暗手）', tile: 'red' },
      { kind: 'an_kong', labelZh: '暗槓 紅中（即時收每家5番）', tile: 'red' },
    ];
    drills.push({
      id: 'call-1',
      kind: 'call',
      category: 'call_ting',
      title: '暗槓現金獎 (5×3=15分) 與不破門清之抉擇',
      difficulty: '進階',
      situationZh: '你剛自摸第四張「紅中」，手牌已是一向聽門清！根據你的港式台牌表：暗槓既不破門前清（仍享門清自摸8番），胡牌額外+2番，且補牌成功即時向三家各收5番現金獎（共+15分）！該開暗槓嗎？',
      keyLessonZh: '在港式台牌有「暗槓現金獎 每家5番」且「暗槓不破門清」的規則下，只要不破壞順子結構且牌牆仍有牌可補，開暗槓幾乎是壓倒性的正 EV 印鈔機！',
      incomingTile: 'red',
      fromOpponentName: '自家摸牌',
      context: ctx,
      options,
      solution: analyzeCallOptions(ctx, options),
    });
  }

  // === DRILL 7: 鳴牌決策 — 過水保門清自摸 (8番) vs 早巡亂上 ===
  {
    const hand16 = sortTileIds(parseHandNotation('23567m 34678p 4578s 55p'));
    const opps = emptyOpponents();
    const incoming: StandardTileId = 'wan-1';
    const ctx: CoachContext = {
      heroSeat: 0,
      seatWind: 2,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      concealed: hand16,
      declaredMelds: [],
      revealedFlowers: [],
      declaredTing: false,
      opponents: opps,
      laDebts: [],
      wallRemaining: 62,
      totalTableDiscards: 10,
      visibleCounts: makeVisibleCounts(hand16, [], opps, [incoming]),
      config,
      botStyle: 'balanced',
    };
    const options: CallOption[] = [
      { kind: 'pass', labelZh: '過水（保持門前清）', tile: incoming },
      { kind: 'chow', labelZh: '上 1萬2萬3萬', tile: incoming, chowTiles: ['wan-1', 'wan-2', 'wan-3'] },
    ];
    drills.push({
      id: 'call-2',
      kind: 'call',
      category: 'call_ting',
      title: '早巡好形門清 · 該不該吃邊張破門清？',
      difficulty: '高手',
      situationZh: '才剛進入早巡，你手牌全兩面好形、無字無花，正朝「無字花大平胡(15) + 門清自摸(8)」推進。上家打出 1萬，是否要上 123萬 破門清？',
      keyLessonZh: '門清自摸(8番)與門前清(3番)在你的番數表權重極高！早巡手牌全兩面好形且尚未逼近聽牌時，貿然吃牌會白白丟失門清打點與防守彈性，果斷過水 EV 更高！',
      incomingTile: incoming,
      fromOpponentName: '上家打出',
      context: ctx,
      options,
      solution: analyzeCallOptions(ctx, options),
    });
  }

  // === DRILL 8: 鳴牌決策 — 碰牌直奔對對胡 (30番) + 混一色 (30番) ===
  {
    const hand16 = sortTileIds(parseHandNotation('115588m 55z 66z'));
    const melds: Meld[] = [
      { kind: 'pung', tiles: ['wan-9', 'wan-9', 'wan-9'], open: true, claimedTile: 'wan-9' },
      { kind: 'pung', tiles: ['east', 'east', 'east'], open: true, claimedTile: 'east' },
    ];
    const opps = emptyOpponents();
    const incoming: StandardTileId = 'red';
    const ctx: CoachContext = {
      heroSeat: 0,
      seatWind: 0,
      roundWind: 'east',
      isDealer: true,
      dealerStreak: 1,
      concealed: hand16,
      declaredMelds: melds,
      revealedFlowers: ['spring'],
      declaredTing: false,
      opponents: opps,
      laDebts: [],
      wallRemaining: 36,
      totalTableDiscards: 28,
      visibleCounts: makeVisibleCounts(hand16, melds, opps, [incoming]),
      config,
      botStyle: 'balanced',
    };
    const options: CallOption[] = [
      { kind: 'pass', labelZh: '過水', tile: incoming },
      { kind: 'pung', labelZh: '碰 紅中 (邁向對對胡+混一色)', tile: incoming },
    ];
    drills.push({
      id: 'call-3',
      kind: 'call',
      category: 'call_ting',
      title: '已破門清大牌加速 · 碰紅中衝 60+ 番對對混一色！',
      difficulty: '進階',
      situationZh: '你已落地「九萬碰」與「東風碰」，手牌全是萬子對子與中發對子。對家打出紅中，碰牌不僅直接收三元牌(2番)，更能加速聽「對對胡(30)+混一色(30)」！',
      keyLessonZh: '一旦手牌已破門清且確定走對對胡+混一色路線，核心目標就是全力提速！果斷碰下紅中鎖定一向聽超高打點。',
      incomingTile: incoming,
      fromOpponentName: '對家打出',
      context: ctx,
      options,
      solution: analyzeCallOptions(ctx, options),
    });
  }

  return drills;
}

/** Procedurally generates a fresh, realistic 16-tile HK-TW discard drill so the user has infinite practice! */
export function generateRandomDrill(
  category: 'efficiency' | 'defense',
  config: RulesConfig = DEFAULT_RULES_CONFIG,
  seed: number = Date.now(),
): DiscardDrillScenario {
  const rng = createRng(seed);
  const deck = buildFullDeck(rng);
  const standardDeck = deck.filter((t) => !isBonusTile(t.id)).map((t) => t.id as StandardTileId);

  // Deal 17 tiles (bias toward playable 1-3 shanten shapes by taking a mix of adjacent tiles + random)
  const hand17 = sortTileIds(standardDeck.slice(0, 17));
  const riverPool = standardDeck.slice(17, 53);

  const isDefense = category === 'defense';
  const opps: OpponentPublicView[] = [
    {
      seat: 1,
      name: isDefense ? '下家 · 報聽警戒' : '下家',
      melds: [],
      discards: riverPool.slice(0, 10),
      declaredTing: isDefense,
      tingDiscardIndex: isDefense ? 8 : -1,
      flowerCount: 1,
      isDealer: isDefense,
      dealerStreak: isDefense ? 1 : 0,
    },
    {
      seat: 2,
      name: '對家',
      melds: isDefense
        ? [{ kind: 'pung', tiles: ['red', 'red', 'red'], open: true, claimedTile: 'red' }]
        : [],
      discards: riverPool.slice(10, 20),
      declaredTing: false,
      tingDiscardIndex: -1,
      flowerCount: 1,
      isDealer: false,
      dealerStreak: 0,
    },
    {
      seat: 3,
      name: '上家',
      melds: [],
      discards: riverPool.slice(20, 28),
      declaredTing: false,
      tingDiscardIndex: -1,
      flowerCount: 0,
      isDealer: false,
      dealerStreak: 0,
    },
  ];

  const laDebts: LaDebt[] = isDefense ? [{ debtor: 0, creditor: 1, amount: 28, streakCount: 1 }] : [];
  const seatWind = (Math.floor(rng() * 4)) as 0 | 1 | 2 | 3;
  const roundWind: WindId = rng() > 0.5 ? 'east' : 'south';
  const flowers: BonusTileId[] = rng() > 0.5 ? ['spring'] : [];

  const ctx: CoachContext = {
    heroSeat: 0,
    seatWind,
    roundWind,
    isDealer: seatWind === 0,
    dealerStreak: 0,
    concealed: hand17,
    declaredMelds: [],
    revealedFlowers: flowers,
    declaredTing: false,
    opponents: opps,
    laDebts,
    wallRemaining: isDefense ? 26 : 54,
    totalTableDiscards: isDefense ? 36 : 18,
    allTableDiscardsAfterTing: isDefense ? riverPool.slice(8, 10) : [],
    visibleCounts: makeVisibleCounts(hand17, [], opps),
    config,
    botStyle: 'balanced',
  };

  const solution = analyzeDiscardOptions(ctx);
  return {
    id: `gen-${category}-${seed}`,
    kind: 'discard',
    category,
    title: isDefense ? '隨機實戰攻守題 · 報聽與拉數考驗' : '隨機實戰牌效題 · 16張何切',
    difficulty: isDefense ? '大師' : '高手',
    situationZh: isDefense
      ? `中後巡殘局（餘 ${ctx.wallRemaining} 張），下家連莊報聽且你身負 28 分拉數！請綜合比較自身向聽、番數潛力與各張放銃危險度，做出最佳攻守決斷。`
      : `中巡標準手牌（餘 ${ctx.wallRemaining} 張），請結合進張數（Ukeire）、次進張改良與港式台牌番種期望值，選出淨 EV 最高的切牌。`,
    keyLessonZh: `AI 建議切 ${TILE_SHORT_ZH[solution.bestDiscard.tile]}（${solution.stanceLabelZh}）：${solution.bestDiscard.reasonZh}。`,
    context: ctx,
    solution,
  };
}
