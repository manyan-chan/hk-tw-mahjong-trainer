/**
 * Complete Hong Kong-Style Taiwanese 16-Tile Mahjong Scoring & La/Kick Settlement Engine.
 * Implements 100% of the user's HK-TW scoring PNG chart (including handwritten house rules and all 13 notes)
 * combined with official HKMA structural definitions (La/Kick compounding, wait classification, special hands).
 */

import {
  decomposeWinningHand,
  findWinningWaits,
  getSuitsInTiles,
  isKongMeld,
  isTripletOrKong,
  type HandDecomposition,
  type LiguDecomposition,
  type Meld,
  type ShiliubudaDecomposition,
  type ShisanyaoDecomposition,
  type StandardDecomposition,
} from './handDecomposer';
import {
  DEFAULT_RULES_CONFIG,
  getFaanValue,
  type RulesConfig,
} from './rulesConfig';
import {
  countsFromIds,
  indexToStandardTile,
  isDragonTile,
  isHonorTile,
  isJiangTile,
  isPlantTile,
  isSeasonTile,
  isSeatFlower,
  isSuitedTile,
  isTerminal,
  isTerminalOrHonor,
  isWindTile,
  parseSuited,
  seatWindTile,
  tileToIndex,
  type BonusTileId,
  type SeatIndex,
  type StandardTileId,
  type WindId,
} from './tiles';

export interface FaanLineItem {
  id: string;
  name: string;
  faan: number;
  count?: number;
  detail?: string;
}

export interface WinContext {
  concealed: readonly StandardTileId[]; // 17 tiles minus open/declared melds (includes winningTile)
  declaredMelds: readonly Meld[];
  winningTile: StandardTileId;
  selfDraw: boolean;
  seatWind: SeatIndex; // 0=East, 1=South, 2=West, 3=North
  roundWind: WindId;
  isDealer: boolean;
  dealerStreak: number; // n >= 0 -> 莊家 2n+1
  revealedFlowers: readonly BonusTileId[];
  declaredTing?: boolean;
  tianDiTing?: boolean;
  yiFa?: boolean; // 一發 (即食): 聽牌後一巡內無鳴牌/開槓食糊 (+5番)
  gangMo?: boolean; // 槓摸
  huaMo?: boolean; // 花摸
  qiangGang?: boolean; // 搶槓
  haiDiLaoYue?: boolean; // 海底撈月
  heDiLaoYu?: boolean; // 河底撈魚
  totalTableDiscards?: number; // includes claimed chows/pungs per Note 4
  tianHu?: boolean;
  diHu?: boolean;
  renHu?: boolean;
  config?: RulesConfig;
}

export interface ScoreResult {
  valid: boolean;
  totalFaan: number;
  baseFaan: number;
  totalWithBase: number;
  items: FaanLineItem[];
  decomposition?: HandDecomposition;
  waits: StandardTileId[];
  isSpecialStarredHand: boolean;
}

/** Evaluates a winning hand across all possible decompositions and returns the highest-scoring breakdown (高點法). */
export function scoreWinningHand(ctx: WinContext): ScoreResult {
  const config = ctx.config ?? DEFAULT_RULES_CONFIG;
  const decomps = decomposeWinningHand(ctx.concealed, ctx.declaredMelds, ctx.winningTile);
  if (decomps.length === 0) {
    return {
      valid: false,
      totalFaan: 0,
      baseFaan: config.baseFaan,
      totalWithBase: 0,
      items: [],
      waits: [],
      isSpecialStarredHand: false,
    };
  }

  // Compute waits of the 16-tile hand BEFORE adding winningTile
  const beforeWin = [...ctx.concealed];
  const winIdx = beforeWin.indexOf(ctx.winningTile);
  if (winIdx >= 0) beforeWin.splice(winIdx, 1);
  const waits = findWinningWaits(beforeWin, ctx.declaredMelds);

  let best: ScoreResult | null = null;
  for (const decomp of decomps) {
    const res = scoreSingleDecomposition(decomp, ctx, waits, config);
    if (!best || res.totalFaan > best.totalFaan) {
      best = res;
    }
  }

  return best!;
}

function addItem(items: FaanLineItem[], id: string, name: string, faan: number, count?: number, detail?: string) {
  if (faan <= 0) return;
  items.push({ id, name, faan, count, detail });
}

function scoreFlowers(
  items: FaanLineItem[],
  flowers: readonly BonusTileId[],
  seatWind: SeatIndex,
  config: RulesConfig,
  hasHonors: boolean,
  skipWuZiHua: boolean,
) {
  const f = (id: string) => getFaanValue(id, config);

  if (flowers.length === 0) {
    if (!hasHonors && !skipWuZiHua) {
      addItem(items, 'wu_zi_hua', '無字花', f('wu_zi_hua'));
    } else if (!skipWuZiHua) {
      addItem(items, 'wu_hua', '無花', f('wu_hua'));
    }
    return;
  }

  let seatCount = 0;
  let rotCount = 0;
  for (const fl of flowers) {
    if (isSeatFlower(fl, seatWind)) seatCount++;
    else rotCount++;
  }

  // 六花不正 (20): 6 flowers and 0 seat flowers
  if (flowers.length === 6 && seatCount === 0) {
    addItem(items, 'liu_hua_bu_zheng', '六花不正', f('liu_hua_bu_zheng'));
  } else {
    if (seatCount > 0) {
      addItem(items, 'zheng_hua', '正花', f('zheng_hua') * seatCount, seatCount);
    }
    if (rotCount > 0) {
      addItem(items, 'lan_hua', '爛花', f('lan_hua') * rotCount, rotCount);
    }
  }

  if (!hasHonors && !skipWuZiHua) {
    addItem(items, 'wu_zi', '無字', f('wu_zi'));
  }
}

function scoreTimingAndStates(
  items: FaanLineItem[],
  ctx: WinContext,
  config: RulesConfig,
  isStarred: boolean,
  isConcealed: boolean,
  suppressMenQing: boolean,
) {
  const f = (id: string) => getFaanValue(id, config);

  // 莊家 2n+1
  if (ctx.isDealer) {
    const zhuangFaan = 2 * ctx.dealerStreak + 1;
    addItem(
      items,
      'zhuang_jia',
      ctx.dealerStreak > 0 ? `莊家 (連${ctx.dealerStreak}拉${ctx.dealerStreak})` : '莊家',
      zhuangFaan,
    );
  }

  // 天胡 / 地胡 / 人胡
  let hasOpeningHu = false;
  if (ctx.tianHu) {
    addItem(items, 'tian_hu', '天胡', f('tian_hu'));
    hasOpeningHu = true;
  } else if (ctx.diHu) {
    addItem(items, 'di_hu', '地胡', f('di_hu'));
    hasOpeningHu = true;
  } else if (ctx.renHu) {
    addItem(items, 'ren_hu', '人胡', f('ren_hu'));
    hasOpeningHu = true;
  }

  // 門前清 / 自摸 / 門清自摸 (User confirmed: 門清自摸 = 8; * special hands = 自摸 +1 only!)
  // Note: * starred special hands (嚦咕/十六不搭/十三么) are inherently concealed-only so they do not add 門前清(+3) on ron;
  // 坎坎胡 (120番) already subsumes 對對胡+五暗刻+門清自摸 so suppressMenQing intentionally omits 門前清/自摸.
  if (!ctx.tianHu && !suppressMenQing) {
    if (isStarred) {
      if (ctx.selfDraw) {
        addItem(items, 'zi_mo', '自摸 (*特殊牌型)', f('zi_mo'));
      }
    } else {
      if (isConcealed && ctx.selfDraw) {
        addItem(items, 'men_qing_zi_mo', '門清自摸', f('men_qing_zi_mo'));
      } else if (isConcealed && !ctx.selfDraw) {
        addItem(items, 'men_qian_qing', '門前清', f('men_qian_qing'));
      } else if (!isConcealed && ctx.selfDraw) {
        addItem(items, 'zi_mo', '自摸', f('zi_mo'));
      }
    }
  }

  // 聽牌 / 天地聽 / 一發 (即食)
  if (ctx.tianDiTing) {
    addItem(items, 'tian_di_ting', '天/地聽*', f('tian_di_ting'));
  } else if (ctx.declaredTing) {
    addItem(items, 'ting_pai', '聽牌', f('ting_pai'));
  }
  if (ctx.yiFa && (ctx.declaredTing || ctx.tianDiTing)) {
    addItem(items, 'yi_fa', '一發 (即食)', f('yi_fa'));
  }

  // 槓摸 / 花摸 / 搶槓
  if (ctx.gangMo) addItem(items, 'gang_mo', '槓摸', f('gang_mo'));
  if (ctx.huaMo) addItem(items, 'hua_mo', '花摸', f('hua_mo'));
  if (ctx.qiangGang) addItem(items, 'qiang_gang', '搶槓', f('qiang_gang'));

  // 海底撈月 / 河底撈魚
  if (ctx.haiDiLaoYue) addItem(items, 'hai_di_lao_yue', '海底撈月', f('hai_di_lao_yue'));
  if (ctx.heDiLaoYu) addItem(items, 'he_di_lao_yu', '河底撈魚', f('he_di_lao_yu'));

  // 七只牌內 / 十只牌內 (Note 4: includes claimed chows/pungs)
  if (!hasOpeningHu && ctx.totalTableDiscards !== undefined && ctx.totalTableDiscards > 0) {
    if (ctx.totalTableDiscards <= 7) {
      addItem(items, 'qi_zhi_pai_nei', '七只牌內', f('qi_zhi_pai_nei'));
    } else if (ctx.totalTableDiscards <= 10) {
      addItem(items, 'shi_zhi_pai_nei', '十只牌內', f('shi_zhi_pai_nei'));
    }
  }
}

function applyJiHuYaHuCheck(items: FaanLineItem[], ctx: WinContext, config: RulesConfig): FaanLineItem[] {
  // Note 13: 雞胡: 只有1番之牌形; 鴨糊: 除自摸外只有1番 (莊家 / 聽牌 另計)
  const excludedIds = new Set(['zhuang_jia', 'ting_pai', 'tian_di_ting', 'zi_mo']);
  const coreItems = items.filter((it) => !excludedIds.has(it.id));
  const coreSum = coreItems.reduce((s, it) => s + it.faan, 0);

  if (coreSum === 1) {
    const kept = items.filter((it) => excludedIds.has(it.id));
    if (!ctx.selfDraw) {
      return [
        { id: 'ji_hu', name: '雞胡 (僅1番改計)', faan: getFaanValue('ji_hu', config) },
        ...kept,
      ];
    } else {
      return [
        { id: 'ya_hu', name: '鴨糊 (除自摸僅1番改計)', faan: getFaanValue('ya_hu', config) },
        ...kept,
      ];
    }
  }
  return items;
}

type WinningTileAssignment =
  | { target: 'pair' }
  | { target: 'meld'; meldIndex: number };

function enumerateWinningTileAssignments(
  decomp: StandardDecomposition,
  winningTile: StandardTileId,
): WinningTileAssignment[] {
  const out: WinningTileAssignment[] = [];
  if (decomp.pair === winningTile) {
    out.push({ target: 'pair' });
  }
  for (let i = 0; i < decomp.concealedMelds.length; i++) {
    if (decomp.concealedMelds[i]!.tiles.includes(winningTile)) {
      out.push({ target: 'meld', meldIndex: i });
    }
  }
  if (out.length === 0) out.push({ target: 'pair' });
  return out;
}

function scoreSingleDecomposition(
  decomp: HandDecomposition,
  ctx: WinContext,
  waits: StandardTileId[],
  config: RulesConfig,
): ScoreResult {
  if (decomp.kind === 'ligu') return scoreLigu(decomp, ctx, waits, config);
  if (decomp.kind === 'shiliubuda') return scoreShiliubuda(decomp, ctx, waits, config);
  if (decomp.kind === 'shisanyao') return scoreShisanyao(decomp, ctx, waits, config);

  // Evaluate every legal assignment of winningTile (pair or each concealed meld containing it) and pick best (高點法)
  const assignments = enumerateWinningTileAssignments(decomp, ctx.winningTile);
  let best: ScoreResult | null = null;
  for (const assignment of assignments) {
    const res = scoreStandard(decomp, ctx, waits, config, assignment);
    if (!best || res.totalFaan > best.totalFaan) {
      best = res;
    }
  }
  return best!;
}

function scoreLigu(
  decomp: LiguDecomposition,
  ctx: WinContext,
  waits: StandardTileId[],
  config: RulesConfig,
): ScoreResult {
  const f = (id: string) => getFaanValue(id, config);
  const items: FaanLineItem[] = [];
  const allTiles = [...ctx.concealed];
  const hasHonors = allTiles.some(isHonorTile);
  const suits = getSuitsInTiles(allTiles);

  // 八面聽嚦咕嚦咕* (60番): 聽牌時為全八對子（含1~3組四張同牌作兩對，聽8/6/4/2面），胡張正好成刻子 (winningTile === tripletTile)
  if (ctx.winningTile === decomp.tripletTile) {
    addItem(items, 'li_gu_li_gu_ba_fei', '八面聽嚦咕嚦咕*', f('li_gu_li_gu_ba_fei'));
  } else {
    addItem(items, 'li_gu_li_gu', '嚦咕嚦咕*', f('li_gu_li_gu'));
  }

  // Note 10: 嚦咕嚦咕不計將眼; 可加計明/暗四歸一 (Note 1: 除嚦咕嚦咕外，相同組合只計一次 -> 嚦咕可計多個四歸一!)
  if (decomp.fourOfAKinds.length > 0) {
    addItem(
      items,
      'si_gui_yi_an',
      '四歸一(暗)',
      f('si_gui_yi_an') * decomp.fourOfAKinds.length,
      decomp.fourOfAKinds.length,
    );
  }

  // Suit / terminal bonuses that apply to 嚦咕嚦咕
  if (allTiles.every(isHonorTile)) {
    addItem(items, 'zi_yi_se', '字一色', f('zi_yi_se'));
  } else if (suits.size === 1 && !hasHonors) {
    addItem(items, 'qing_yi_se', '清一色', f('qing_yi_se'));
  } else if (suits.size === 1 && hasHonors) {
    addItem(items, 'hun_yi_se', '混一色', f('hun_yi_se'));
  } else if (suits.size === 2 && !hasHonors) {
    addItem(items, 'que_yi_men', '缺一門', f('que_yi_men'));
  }

  if (allTiles.every((t) => !isTerminalOrHonor(t))) {
    addItem(items, 'duan_yao_jiu', '斷么九', f('duan_yao_jiu'));
  } else if (allTiles.every(isTerminal)) {
    addItem(items, 'quan_yao_jiu', '全么九', f('quan_yao_jiu'));
  } else if (allTiles.every(isTerminalOrHonor) && suits.size > 0 && hasHonors) {
    addItem(items, 'hua_yao_jiu', '花么九', f('hua_yao_jiu'));
  }

  scoreFlowers(items, ctx.revealedFlowers, ctx.seatWind, config, hasHonors, false);
  scoreTimingAndStates(items, ctx, config, true, true, false);

  const totalFaan = items.reduce((s, it) => s + it.faan, 0);
  return {
    valid: true,
    totalFaan,
    baseFaan: config.baseFaan,
    totalWithBase: totalFaan + config.baseFaan,
    items,
    decomposition: decomp,
    waits,
    isSpecialStarredHand: true,
  };
}

function scoreShiliubuda(
  decomp: ShiliubudaDecomposition,
  ctx: WinContext,
  waits: StandardTileId[],
  config: RulesConfig,
): ScoreResult {
  const f = (id: string) => getFaanValue(id, config);
  const items: FaanLineItem[] = [];

  addItem(items, 'shi_liu_bu_da', '十六不搭*', f('shi_liu_bu_da'));

  // Note 2: 十六不搭可計雜龍及三相逢
  if (decomp.hasZaLong) {
    addItem(items, 'za_long_an', '雜龍(暗)', f('za_long_an'));
  }
  if (decomp.hasSanXiangFeng) {
    addItem(items, 'san_xiang_feng_an', '三相逢(暗)', f('san_xiang_feng_an'));
  }

  scoreFlowers(items, ctx.revealedFlowers, ctx.seatWind, config, true, false);
  scoreTimingAndStates(items, ctx, config, true, true, false);

  const totalFaan = items.reduce((s, it) => s + it.faan, 0);
  return {
    valid: true,
    totalFaan,
    baseFaan: config.baseFaan,
    totalWithBase: totalFaan + config.baseFaan,
    items,
    decomposition: decomp,
    waits,
    isSpecialStarredHand: true,
  };
}

function scoreShisanyao(
  decomp: ShisanyaoDecomposition,
  ctx: WinContext,
  waits: StandardTileId[],
  config: RulesConfig,
): ScoreResult {
  const f = (id: string) => getFaanValue(id, config);
  const items: FaanLineItem[] = [];

  addItem(items, 'shi_san_yao', '十三么*', f('shi_san_yao'));

  // Note 9: 十三么可加計混帶么 / 全帶么 / 明暗四歸一
  // In 16-tile 十三么 (13 unique orphans + 1 pair + 1 extra meld), a chow can contribute at most 1 copy of any tile
  // (max 3 total), so count === 4 is uniquely achieved by an extra pung of a terminal/honor + its 1 orphan copy.
  const extraTiles = decomp.extraMeld.tiles;
  if (extraTiles.some(isTerminalOrHonor)) {
    // All 13 tiles are already terminals/honors, and extra meld contains terminal/honor -> 混帶么!
    addItem(items, 'hun_dai_yao', '混帶么', f('hun_dai_yao'));
  }
  if (decomp.fourOfAKinds.length > 0) {
    addItem(items, 'si_gui_yi_an', '四歸一(暗)', f('si_gui_yi_an'));
  }

  scoreFlowers(items, ctx.revealedFlowers, ctx.seatWind, config, true, false);
  scoreTimingAndStates(items, ctx, config, true, true, false);

  const totalFaan = items.reduce((s, it) => s + it.faan, 0);
  return {
    valid: true,
    totalFaan,
    baseFaan: config.baseFaan,
    totalWithBase: totalFaan + config.baseFaan,
    items,
    decomposition: decomp,
    waits,
    isSpecialStarredHand: true,
  };
}

function scoreStandard(
  decomp: StandardDecomposition,
  ctx: WinContext,
  waits: StandardTileId[],
  config: RulesConfig,
  winAssignment: WinningTileAssignment,
): ScoreResult {
  const f = (id: string) => getFaanValue(id, config);
  let items: FaanLineItem[] = [];

  const allMelds = decomp.allMelds;
  const openMelds = ctx.declaredMelds.filter((m) => m.open);
  const isConcealed = openMelds.length === 0;
  const allTiles: StandardTileId[] = [decomp.pair, decomp.pair];
  for (const m of allMelds) allTiles.push(...m.tiles);

  const hasHonors = allTiles.some(isHonorTile);
  const suits = getSuitsInTiles(allTiles);

  const chows = allMelds.filter((m) => m.kind === 'chow');
  const tripletsOrKongs = allMelds.filter(isTripletOrKong);
  const mingKongs = ctx.declaredMelds.filter((m) => m.kind === 'ming_kong' || m.kind === 'add_kong');
  const anKongs = ctx.declaredMelds.filter((m) => m.kind === 'an_kong');

  // Identify exact concealed meld (if any) completed by discard under this winningTile assignment
  const claimedConcealedMeld: Meld | null =
    !ctx.selfDraw && winAssignment.target === 'meld'
      ? (decomp.concealedMelds[winAssignment.meldIndex] ?? null)
      : null;

  const winningWaitInfo = classifyWaitForDecomposition(decomp, ctx.winningTile, waits, winAssignment);

  // Count true concealed triplets (暗刻): concealed pungs + an_kongs (excluding ONLY the assigned discard-completed pung!)
  let concealedTripletCount = anKongs.length;
  for (const m of decomp.concealedMelds) {
    if (m.kind === 'pung' && m !== claimedConcealedMeld) {
      concealedTripletCount++;
    }
  }

  // === 1. 平胡 / 無字花大平胡 ===
  const isAllChows = chows.length === 5;
  const isWuZiHuaDaPingHu = isAllChows && !hasHonors && ctx.revealedFlowers.length === 0;
  if (isWuZiHuaDaPingHu) {
    addItem(items, 'wu_zi_hua_da_ping_hu', '無字花大平胡', f('wu_zi_hua_da_ping_hu'));
  } else if (isAllChows) {
    addItem(items, 'ping_hu', '平胡', f('ping_hu'));
  }

  // === 2. 花牌 / 無字 / 無花 / 無字花 ===
  scoreFlowers(items, ctx.revealedFlowers, ctx.seatWind, config, hasHonors, isWuZiHuaDaPingHu);

  // === 3. 將眼 ===
  const isQuanJiangPeng = allTiles.every(isJiangTile) && tripletsOrKongs.length === 5;
  if (isJiangTile(decomp.pair) && !isQuanJiangPeng) {
    addItem(items, 'jiang_yan', '將眼', f('jiang_yan'));
  }

  // === 4. 風牌 & 三元牌 ===
  const windTriplets = tripletsOrKongs.filter((m) => isWindTile(m.tiles[0]!));
  const dragonTriplets = tripletsOrKongs.filter((m) => isDragonTile(m.tiles[0]!));
  const pairIsWind = isWindTile(decomp.pair);
  const pairIsDragon = isDragonTile(decomp.pair);

  if (windTriplets.length === 4) {
    addItem(items, 'da_si_xi', '大四喜', f('da_si_xi'));
  } else if (windTriplets.length === 3 && pairIsWind) {
    addItem(items, 'xiao_si_xi', '小四喜', f('xiao_si_xi'));
  } else if (windTriplets.length === 3) {
    addItem(items, 'da_san_feng', '大三風', f('da_san_feng'));
  } else if (windTriplets.length === 2 && pairIsWind) {
    addItem(items, 'xiao_san_feng', '小三風', f('xiao_san_feng'));
  } else {
    const mySeatWindTile = seatWindTile(ctx.seatWind);
    for (const wm of windTriplets) {
      const wId = wm.tiles[0] as WindId;
      let wFaan = f('zi_si_feng');
      const tags: string[] = [];
      if (wId === mySeatWindTile) {
        wFaan += f('zheng_wei_zi');
        tags.push('正位');
      }
      if (wId === ctx.roundWind) {
        wFaan += f('zheng_quan_zi');
        tags.push('正圈');
      }
      const label = tags.length > 0 ? `風牌刻(${tags.join('+')})` : '字(四風)';
      addItem(items, tags.length > 0 ? 'zheng_wei_zi' : 'zi_si_feng', label, wFaan);
    }
  }

  if (dragonTriplets.length === 3) {
    addItem(items, 'da_san_yuan', '大三元', f('da_san_yuan'));
  } else if (dragonTriplets.length === 2 && pairIsDragon) {
    addItem(items, 'xiao_san_yuan', '小三元', f('xiao_san_yuan'));
  } else if (dragonTriplets.length > 0) {
    addItem(items, 'san_yuan_pai', '三元牌', f('san_yuan_pai') * dragonTriplets.length, dragonTriplets.length);
  }

  // === 5. 全求人 / 半求人 (Note 5: 不含明槓) ===
  const hasAnyKong = mingKongs.length > 0 || anKongs.length > 0;
  const isAllOpenNoKong = ctx.declaredMelds.length === 5 && openMelds.length === 5 && !hasAnyKong;
  if (isAllOpenNoKong) {
    if (ctx.selfDraw) {
      addItem(items, 'ban_qiu_ren', '半求人', f('ban_qiu_ren'));
    } else {
      addItem(items, 'quan_qiu_ren', '全求人', f('quan_qiu_ren'));
    }
  }

  // === 6. 胡牌型式 (獨獨 / 假獨 / 對碰) ===
  if (!isAllOpenNoKong) {
    if (winningWaitInfo.type === 'du_du') {
      addItem(items, 'du_du', '獨獨', f('du_du'));
    } else if (winningWaitInfo.type === 'jia_du') {
      addItem(items, 'jia_du', '假獨', f('jia_du'));
    } else if (winningWaitInfo.type === 'dui_peng') {
      addItem(items, 'dui_peng', '對碰', f('dui_peng'));
    }
  }

  // === 7. 對對胡 / 坎坎胡 / 暗刻 / 槓 ===
  const isAllTriplets = tripletsOrKongs.length === 5;
  const isKanKanHu =
    isAllTriplets &&
    isConcealed &&
    !hasAnyKong &&
    concealedTripletCount === 5 &&
    (ctx.selfDraw || winningWaitInfo.wonOnPair);

  if (isKanKanHu) {
    addItem(items, 'kan_kan_hu', '坎坎胡', f('kan_kan_hu'));
  } else {
    if (isAllTriplets) {
      addItem(items, 'dui_dui_hu', '對對胡', f('dui_dui_hu'));
    }
    if (concealedTripletCount === 5) addItem(items, 'wu_an_ke', '五暗刻', f('wu_an_ke'));
    else if (concealedTripletCount === 4) addItem(items, 'si_an_ke', '四暗刻', f('si_an_ke'));
    else if (concealedTripletCount === 3) addItem(items, 'san_an_ke', '三暗刻', f('san_an_ke'));
    else if (concealedTripletCount === 2) addItem(items, 'liang_an_ke', '兩暗刻', f('liang_an_ke'));
  }

  if (mingKongs.length > 0) {
    addItem(items, 'ming_gang', '明槓', f('ming_gang') * mingKongs.length, mingKongs.length);
  }
  if (anKongs.length > 0) {
    addItem(items, 'an_gang', '暗槓', f('an_gang') * anKongs.length, anKongs.length);
  }

  // === 8. 花色與五門 ===
  if (allTiles.every(isHonorTile)) {
    addItem(items, 'zi_yi_se', '字一色', f('zi_yi_se'));
  } else if (suits.size === 1 && !hasHonors) {
    addItem(items, 'qing_yi_se', '清一色', f('qing_yi_se'));
  } else if (suits.size === 1 && hasHonors) {
    addItem(items, 'hun_yi_se', '混一色', f('hun_yi_se'));
  } else if (suits.size === 2 && !hasHonors) {
    addItem(items, 'que_yi_men', '缺一門', f('que_yi_men'));
  }

  // 小五門 / 大五門 / 小七門 (10) / 大七門 (20) — 七門額外要求同時持有四季花(春夏秋冬)與植物花(梅蘭菊竹)
  const hasWinds = allTiles.some(isWindTile);
  const hasDragons = allTiles.some(isDragonTile);
  if (suits.size === 3 && hasWinds && hasDragons) {
    const meldCats = new Set<string>();
    for (const m of allMelds) {
      const t0 = m.tiles[0]!;
      const ps = parseSuited(t0);
      if (ps) meldCats.add(ps.suit);
      else if (isWindTile(t0)) meldCats.add('wind');
      else if (isDragonTile(t0)) meldCats.add('dragon');
    }
    const hasBothFlowerGroups =
      ctx.revealedFlowers.some(isSeasonTile) && ctx.revealedFlowers.some(isPlantTile);
    if (meldCats.size === 5) {
      if (hasBothFlowerGroups) {
        addItem(items, 'da_qi_men', '大七門', f('da_qi_men'));
      } else {
        addItem(items, 'da_wu_men', '大五門', f('da_wu_men'));
      }
    } else {
      if (hasBothFlowerGroups) {
        addItem(items, 'xiao_qi_men', '小七門', f('xiao_qi_men'));
      } else {
        addItem(items, 'xiao_wu_men', '小五門', f('xiao_wu_men'));
      }
    }
  }

  // === 9. 么九 / 全將碰 / 滿庭芳 ===
  if (isQuanJiangPeng) {
    addItem(items, 'quan_jiang_peng', '全將碰', f('quan_jiang_peng'));
  } else if (allTiles.every(isTerminal)) {
    addItem(items, 'quan_yao_jiu', '全么九', f('quan_yao_jiu'));
  } else if (allTiles.every(isTerminalOrHonor) && suits.size > 0 && hasHonors && isAllTriplets) {
    addItem(items, 'hua_yao_jiu', '花么九 (+30)', f('hua_yao_jiu'));
  } else if (allTiles.every((t) => !isTerminalOrHonor(t))) {
    addItem(items, 'duan_yao_jiu', '斷么九', f('duan_yao_jiu'));
  } else {
    const everyGroupHasTerminal =
      isTerminal(decomp.pair) && allMelds.every((m) => m.tiles.some(isTerminal));
    const everyGroupHasTermOrHonor =
      isTerminalOrHonor(decomp.pair) && allMelds.every((m) => m.tiles.some(isTerminalOrHonor));
    if (everyGroupHasTerminal && !hasHonors) {
      addItem(items, 'quan_dai_yao', '全帶么', f('quan_dai_yao'));
    } else if (everyGroupHasTermOrHonor && suits.size > 0 && hasHonors && !isAllTriplets) {
      addItem(items, 'hun_dai_yao', '混帶么', f('hun_dai_yao'));
    }
  }

  // 全帶X / 滿庭芳 (skip x=1 and x=9 because all-1 / all-9 hands are already scored as 全帶么 / 全么九; Note 1)
  if (!hasHonors) {
    for (let x = 2; x <= 8; x++) {
      const pairP = parseSuited(decomp.pair);
      if (!pairP || pairP.rank !== x) continue;
      const allHaveX = allMelds.every((m) => m.tiles.some((t) => parseSuited(t)?.rank === x));
      if (allHaveX) {
        addItem(items, 'quan_dai_x', `全帶${x} / 滿庭芳`, f('quan_dai_x'));
        break;
      }
    }
  }

  // === 10. 組合(順子): 清龍 / 雜龍 / 同順 / 相逢 ===
  scoreSequencePatterns(items, chows, claimedConcealedMeld, config);

  // === 11. 組合(般高) ===
  scoreBanGaoPatterns(items, chows, config);

  // === 12. 組合(刻子): 姊妹 & 兄弟 ===
  scoreTripletPatterns(items, tripletsOrKongs, decomp.pair, config);

  // === 12b. 老少 (2番): 同花色 (123順 / 111刻槓) + (789順 / 999刻槓)，眼不計 ===
  scoreLaoShaoPattern(items, allMelds, config);

  // === 13. 組合(四歸) ===
  scoreSiGuiPatterns(items, allMelds, decomp.pair, claimedConcealedMeld, winningWaitInfo.wonOnPair, ctx.selfDraw, config);

  // === 14. 胡牌狀態 & 時態 ===
  scoreTimingAndStates(items, ctx, config, false, isConcealed, isKanKanHu);

  // === 15. 雞胡 / 鴨糊 (Note 13) ===
  items = applyJiHuYaHuCheck(items, ctx, config);

  const totalFaan = items.reduce((s, it) => s + it.faan, 0);
  return {
    valid: true,
    totalFaan,
    baseFaan: config.baseFaan,
    totalWithBase: totalFaan + config.baseFaan,
    items,
    decomposition: decomp,
    waits,
    isSpecialStarredHand: false,
  };
}

function classifyWaitForDecomposition(
  decomp: StandardDecomposition,
  winningTile: StandardTileId,
  waits: StandardTileId[],
  winAssignment: WinningTileAssignment,
): { type: 'du_du' | 'jia_du' | 'dui_peng' | 'normal'; wonOnPair: boolean } {
  const wonOnPair = winAssignment.target === 'pair';

  if (waits.length === 1) {
    return { type: 'du_du', wonOnPair };
  }

  // Check if the assigned winning target forms a single-wait shape (單釣 / 卡窿 / 邊張) or 對碰
  let hasSingleShape = wonOnPair;
  let wonOnConcealedPung = false;

  if (winAssignment.target === 'meld') {
    const m = decomp.concealedMelds[winAssignment.meldIndex];
    if (m?.kind === 'pung' && m.tiles[0] === winningTile) {
      wonOnConcealedPung = true;
    } else if (m?.kind === 'chow' && m.tiles.includes(winningTile)) {
      const idx = m.tiles.indexOf(winningTile);
      const r0 = parseSuited(m.tiles[0]!)?.rank ?? 0;
      // Middle of chow (卡窿) or 3 of 123 (邊張) or 7 of 789 (邊張)
      if (idx === 1 || (r0 === 1 && idx === 2) || (r0 === 7 && idx === 0)) {
        hasSingleShape = true;
      }
    }
  }

  if (hasSingleShape) {
    return { type: 'jia_du', wonOnPair };
  }

  // 對碰: 2 waits where both are pairs -> winning tile completes concealed pung AND decomp.pair is the other wait!
  if (wonOnConcealedPung && waits.length === 2 && waits.includes(decomp.pair)) {
    return { type: 'dui_peng', wonOnPair: false };
  }

  return { type: 'normal', wonOnPair };
}

function isMeldDark(m: Meld, claimedConcealedMeld: Meld | null): boolean {
  return !m.open && m !== claimedConcealedMeld;
}

function scoreSequencePatterns(
  items: FaanLineItem[],
  chows: readonly Meld[],
  claimedConcealedMeld: Meld | null,
  config: RulesConfig,
) {
  if (chows.length < 2) return;
  const f = (id: string) => getFaanValue(id, config);

  const chowInfo = chows.map((m) => {
    const p = parseSuited(m.tiles[0]!)!;
    return { meld: m, suit: p.suit, start: p.rank };
  });

  // 清龍 (same suit 1-4-7) & 雜龍 (3 different suits 1-4-7) — Note 1: count at most once (highest)
  let bestDragon: { id: string; name: string; faan: number } | null = null;
  for (const suit of ['wan', 'tong', 'suo'] as const) {
    const c1 = chowInfo.filter((c) => c.suit === suit && c.start === 1);
    const c4 = chowInfo.filter((c) => c.suit === suit && c.start === 4);
    const c7 = chowInfo.filter((c) => c.suit === suit && c.start === 7);
    if (c1.length > 0 && c4.length > 0 && c7.length > 0) {
      const dark =
        c1.some((c) => isMeldDark(c.meld, claimedConcealedMeld)) &&
        c4.some((c) => isMeldDark(c.meld, claimedConcealedMeld)) &&
        c7.some((c) => isMeldDark(c.meld, claimedConcealedMeld));
      const cand = dark
        ? { id: 'qing_long_an', name: '清龍(暗)', faan: f('qing_long_an') }
        : { id: 'qing_long_ming', name: '清龍(明)', faan: f('qing_long_ming') };
      if (!bestDragon || cand.faan > bestDragon.faan) bestDragon = cand;
    }
  }

  if (!bestDragon) {
    const perms: [string, string, string][] = [
      ['wan', 'tong', 'suo'], ['wan', 'suo', 'tong'],
      ['tong', 'wan', 'suo'], ['tong', 'suo', 'wan'],
      ['suo', 'wan', 'tong'], ['suo', 'tong', 'wan'],
    ];
    for (const [s1, s4, s7] of perms) {
      const c1 = chowInfo.filter((c) => c.suit === s1 && c.start === 1);
      const c4 = chowInfo.filter((c) => c.suit === s4 && c.start === 4);
      const c7 = chowInfo.filter((c) => c.suit === s7 && c.start === 7);
      if (c1.length > 0 && c4.length > 0 && c7.length > 0) {
        const dark =
          c1.some((c) => isMeldDark(c.meld, claimedConcealedMeld)) &&
          c4.some((c) => isMeldDark(c.meld, claimedConcealedMeld)) &&
          c7.some((c) => isMeldDark(c.meld, claimedConcealedMeld));
        const cand = dark
          ? { id: 'za_long_an', name: '雜龍(暗)', faan: f('za_long_an') }
          : { id: 'za_long_ming', name: '雜龍(明)', faan: f('za_long_ming') };
        if (!bestDragon || cand.faan > bestDragon.faan) bestDragon = cand;
      }
    }
  }
  if (bestDragon) addItem(items, bestDragon.id, bestDragon.name, bestDragon.faan);

  // 同數字跨花色順子: 五同順(60) / 四同順(25) / 三相逢(明10/暗20) / 二相逢(2)
  // Note 1: count each pattern family once (highest value)
  let bestSameNum: { id: string; name: string; faan: number } | null = null;
  for (let start = 1; start <= 7; start++) {
    const group = chowInfo.filter((c) => c.start === start);
    if (group.length < 2) continue;
    const distinctSuits = new Set(group.map((g) => g.suit));
    if (distinctSuits.size < 2) continue; // same-suit identical chows are handled by 般高

    let cand: { id: string; name: string; faan: number } | null = null;
    if (group.length === 5) {
      cand = { id: 'wu_tong_shun', name: '五同順', faan: f('wu_tong_shun') };
    } else if (group.length === 4) {
      cand = { id: 'si_tong_shun', name: '四同順', faan: f('si_tong_shun') };
    } else if (distinctSuits.size === 3) {
      const allDark = (['wan', 'tong', 'suo'] as const).every((s) =>
        group.some((g) => g.suit === s && isMeldDark(g.meld, claimedConcealedMeld)),
      );
      cand = allDark
        ? { id: 'san_xiang_feng_an', name: '三相逢(暗)', faan: f('san_xiang_feng_an') }
        : { id: 'san_xiang_feng_ming', name: '三相逢(明)', faan: f('san_xiang_feng_ming') };
    } else if (distinctSuits.size === 2) {
      cand = { id: 'er_xiang_feng', name: '二相逢', faan: f('er_xiang_feng') };
    }

    if (cand && (!bestSameNum || cand.faan > bestSameNum.faan)) {
      bestSameNum = cand;
    }
  }
  if (bestSameNum) addItem(items, bestSameNum.id, bestSameNum.name, bestSameNum.faan);
}

function scoreBanGaoPatterns(items: FaanLineItem[], chows: readonly Meld[], config: RulesConfig) {
  if (chows.length < 2) return;
  const f = (id: string) => getFaanValue(id, config);
  const map = new Map<string, number>();
  for (const c of chows) {
    const key = c.tiles[0]!;
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  const counts = [...map.values()].sort((a, b) => b - a);
  const maxC = counts[0] ?? 0;

  if (maxC >= 4) {
    addItem(items, 'chao_ban_gao', '超般高', f('chao_ban_gao'));
  } else if (maxC === 3) {
    addItem(items, 'da_ban_gao', '大般高', f('da_ban_gao'));
  } else if (maxC === 2 && (counts[1] ?? 0) >= 2) {
    addItem(items, 'shuang_ban_gao', '雙般高', f('shuang_ban_gao'));
  } else if (maxC === 2) {
    addItem(items, 'yi_ban_gao', '一般高', f('yi_ban_gao'));
  }
}

function scoreTripletPatterns(
  items: FaanLineItem[],
  triplets: readonly Meld[],
  pair: StandardTileId,
  config: RulesConfig,
) {
  if (triplets.length < 2) return;
  const f = (id: string) => getFaanValue(id, config);
  const pairInfo = parseSuited(pair);

  // 1. 姊妹 (same suit consecutive ranks)
  let bestSister: { id: string; name: string; faan: number } | null = null;
  for (const suit of ['wan', 'tong', 'suo'] as const) {
    const tripRanks = new Set<number>();
    for (const m of triplets) {
      const p = parseSuited(m.tiles[0]!);
      if (p && p.suit === suit) tripRanks.add(p.rank);
    }
    const pairRank = pairInfo?.suit === suit ? pairInfo.rank : -1;

    // Scan consecutive runs of length L where at least L-1 are triplets and optional 1 is pair
    for (let start = 1; start <= 9; start++) {
      let len = 0;
      let usedPair = false;
      for (let r = start; r <= 9; r++) {
        if (tripRanks.has(r)) {
          len++;
        } else if (!usedPair && r === pairRank) {
          usedPair = true;
          len++;
        } else {
          break;
        }
      }
      if (len < 3) continue;
      let cand: { id: string; name: string; faan: number } | null = null;
      if (len >= 6 && usedPair) {
        cand = { id: 'xiao_liu_zi_mei_xiong_di', name: '小六姊妹', faan: f('xiao_liu_zi_mei_xiong_di') };
      } else if (len >= 5 && !usedPair) {
        cand = { id: 'da_wu_zi_mei_xiong_di', name: '大五姊妹', faan: f('da_wu_zi_mei_xiong_di') };
      } else if (len >= 5 && usedPair) {
        cand = { id: 'xiao_wu_zi_mei_xiong_di', name: '小五姊妹', faan: f('xiao_wu_zi_mei_xiong_di') };
      } else if (len >= 4 && !usedPair) {
        cand = { id: 'da_si_zi_mei_xiong_di', name: '大四姊妹', faan: f('da_si_zi_mei_xiong_di') };
      } else if (len >= 4 && usedPair) {
        cand = { id: 'xiao_si_zi_mei_xiong_di', name: '小四姊妹', faan: f('xiao_si_zi_mei_xiong_di') };
      } else if (len === 3 && !usedPair) {
        cand = { id: 'da_san_zi_mei', name: '大三姊妹', faan: f('da_san_zi_mei') };
      } else if (len === 3 && usedPair) {
        cand = { id: 'xiao_san_zi_mei', name: '小三姊妹', faan: f('xiao_san_zi_mei') };
      }
      if (cand && (!bestSister || cand.faan > bestSister.faan)) {
        bestSister = cand;
      }
    }
  }
  if (bestSister) addItem(items, bestSister.id, bestSister.name, bestSister.faan);

  // 2. 兄弟 (same rank across suits)
  let bestBrother: { id: string; name: string; faan: number } | null = null;
  for (let rank = 1; rank <= 9; rank++) {
    const suitsWithTrip = new Set<string>();
    for (const m of triplets) {
      const p = parseSuited(m.tiles[0]!);
      if (p && p.rank === rank) suitsWithTrip.add(p.suit);
    }
    const pairMatches = pairInfo && pairInfo.rank === rank && !suitsWithTrip.has(pairInfo.suit);
    let cand: { id: string; name: string; faan: number } | null = null;
    if (suitsWithTrip.size === 3) {
      cand = { id: 'da_san_xiong_di', name: '大三兄弟', faan: f('da_san_xiong_di') };
    } else if (suitsWithTrip.size === 2 && pairMatches) {
      cand = { id: 'xiao_san_xiong_di', name: '小三兄弟', faan: f('xiao_san_xiong_di') };
    }
    if (cand && (!bestBrother || cand.faan > bestBrother.faan)) {
      bestBrother = cand;
    }
  }
  if (bestBrother) addItem(items, bestBrother.id, bestBrother.name, bestBrother.faan);
}

/**
 * 老少 (2番): Same suit has a 1-meld (123 chow or 111 triplet/kong) AND a 9-meld (789 chow or 999 triplet/kong).
 * Pairs (eyes) do NOT count (e.g. 123 + 99 does NOT trigger).
 * Does not double-count with 清龍 (123+456+789 in the same suit unless a 111 or 999 triplet/kong is also present).
 */
function scoreLaoShaoPattern(
  items: FaanLineItem[],
  allMelds: readonly Meld[],
  config: RulesConfig,
) {
  const f = (id: string) => getFaanValue(id, config);
  const hasQingLong = items.some((it) => it.id === 'qing_long_an' || it.id === 'qing_long_ming');

  for (const suit of ['wan', 'tong', 'suo'] as const) {
    let has123 = false;
    let has456 = false;
    let has789 = false;
    let has111 = false;
    let has999 = false;

    for (const m of allMelds) {
      const p = parseSuited(m.tiles[0]!);
      if (!p || p.suit !== suit) continue;
      if (m.kind === 'chow') {
        if (p.rank === 1) has123 = true;
        else if (p.rank === 4) has456 = true;
        else if (p.rank === 7) has789 = true;
      } else {
        if (p.rank === 1) has111 = true;
        else if (p.rank === 9) has999 = true;
      }
    }

    const isQingLongSuit = hasQingLong && has123 && has456 && has789;
    const validPair =
      (has111 && has999) ||
      (has111 && has789) ||
      (has123 && has999) ||
      (!isQingLongSuit && has123 && has789);

    if (validPair) {
      addItem(items, 'lao_shao', '老少', f('lao_shao'));
      return; // Note 1: count once
    }
  }
}

function scoreSiGuiPatterns(
  items: FaanLineItem[],
  allMelds: readonly Meld[],
  pair: StandardTileId,
  claimedConcealedMeld: Meld | null,
  wonOnPair: boolean,
  selfDraw: boolean,
  config: RulesConfig,
) {
  const f = (id: string) => getFaanValue(id, config);
  const nonKongMelds = allMelds.filter((m) => !isKongMeld(m));
  const counts = new Uint8Array(34);
  counts[tileToIndex(pair)]! += 2;
  for (const m of nonKongMelds) {
    for (const t of m.tiles) counts[tileToIndex(t)]!++;
  }

  // Note 1: count once (highest value)
  let bestSiGui: { id: string; name: string; faan: number } | null = null;
  for (let i = 0; i < 34; i++) {
    if (counts[i] !== 4) continue;
    const tId = indexToStandardTile(i);
    const containingMelds = nonKongMelds.filter((m) => m.tiles.includes(tId));
    const hasPair = pair === tId;
    const pairOpenedByRon = hasPair && !selfDraw && wonOnPair && pair === tId;
    const allDark = !pairOpenedByRon && containingMelds.every((m) => isMeldDark(m, claimedConcealedMeld));

    let cand: { id: string; name: string; faan: number } | null = null;
    if (containingMelds.length === 4 && !hasPair) {
      cand = allDark
        ? { id: 'si_gui_si_an', name: '四歸四(暗)', faan: f('si_gui_si_an') }
        : { id: 'si_gui_si_ming', name: '四歸四(明)', faan: f('si_gui_si_ming') };
    } else if (containingMelds.length === 2 && hasPair) {
      cand = allDark
        ? { id: 'si_gui_san_an', name: '四歸三(暗)', faan: f('si_gui_san_an') }
        : { id: 'si_gui_san_ming', name: '四歸三(明)', faan: f('si_gui_san_ming') };
    } else if (containingMelds.length === 2 && !hasPair) {
      cand = allDark
        ? { id: 'si_gui_yi_an', name: '四歸一(暗)', faan: f('si_gui_yi_an') }
        : { id: 'si_gui_yi_ming', name: '四歸一(明)', faan: f('si_gui_yi_ming') };
    }

    if (cand && (!bestSiGui || cand.faan > bestSiGui.faan)) {
      bestSiGui = cand;
    }
  }
  if (bestSiGui) addItem(items, bestSiGui.id, bestSiGui.name, bestSiGui.faan);
}

// ============================================================
// Official HKMA La / Kick (拉/踢) Compounding Settlement Engine
// ============================================================

export interface LaDebt {
  debtor: SeatIndex;
  creditor: SeatIndex;
  amount: number;
  streakCount: number; // 口數 (1=拉一口, 2=拉兩口, 3+=可斬拉)
}

export interface SettlementTransfer {
  from: SeatIndex;
  to: SeatIndex;
  amount: number;
  reason: string;
}

export interface LaSettlementOutcome {
  transfers: SettlementTransfer[];
  nextDebts: LaDebt[];
  events: string[];
}

/**
 * Resolves a winning hand's payment under official HKMA La/Kick rules (Rulebook p.17):
 * - Winner collects `handScore` (plus extra 2n+1 from dealer if loser is dealer and winner is non-dealer).
 * - If enableLaKick is false: immediate settlement!
 * - If enableLaKick is true:
 *   - For each existing debt D(B -> A):
 *     (c) A wins off B or A self-draws: D = ceil(D * (1 + laMultiplier)) + newPayment, streakCount++
 *     (d) B wins off A or B self-draws: B pays floor(D / 2) ("踢半"), clear D, then create new debt A -> B
 *     (a) Third party wins OR B wins off third party: settle D immediately (B pays A full D)
 *     (b) A wins off third party (not B): D remains pending
 */
export function settleHandWithLa(params: {
  winner: SeatIndex;
  discarder: SeatIndex | null; // null = self-draw (all 3 pay)
  winnerHandFaanWithBase: number;
  dealerSeat: SeatIndex;
  dealerStreak: number;
  existingDebts: readonly LaDebt[];
  config: RulesConfig;
}): LaSettlementOutcome {
  const { winner, discarder, winnerHandFaanWithBase, dealerSeat, dealerStreak, existingDebts, config } = params;
  const transfers: SettlementTransfer[] = [];
  const events: string[] = [];

  // Calculate base payment owed by each loser for THIS hand
  const payers: SeatIndex[] =
    discarder === null
      ? ([0, 1, 2, 3].filter((s) => s !== winner) as SeatIndex[])
      : [discarder];

  const paymentForPayer = (payer: SeatIndex): number => {
    // If winner is NOT dealer, but payer IS dealer, dealer pays extra 2n+1 (Rulebook p.12)
    const dealerExtra = winner !== dealerSeat && payer === dealerSeat ? 2 * dealerStreak + 1 : 0;
    return winnerHandFaanWithBase + dealerExtra;
  };

  if (!config.enableLaKick) {
    for (const p of payers) {
      const amt = paymentForPayer(p);
      transfers.push({
        from: p,
        to: winner,
        amount: amt,
        reason: discarder === null ? '自摸結算' : '出沖結算',
      });
    }
    return { transfers, nextDebts: [], events };
  }

  const nextDebts: LaDebt[] = [];
  const handledPairs = new Set<string>();
  const keyOf = (debtor: SeatIndex, creditor: SeatIndex) => `${debtor}->${creditor}`;

  for (const debt of existingDebts) {
    const { debtor: B, creditor: A, amount: D, streakCount } = debt;
    const isBPayingWinner = payers.includes(B);

    if (winner === A && isBPayingWinner) {
      // Case (c): A wins off B again (or self-draw) -> Compound! ceil(D * 1.5) + newPayment
      const newPay = paymentForPayer(B);
      const compounded = Math.ceil(D * (1 + config.laMultiplier)) + newPay;
      nextDebts.push({ debtor: B, creditor: A, amount: compounded, streakCount: streakCount + 1 });
      handledPairs.add(keyOf(B, A));
      events.push(`拉${streakCount + 1}口！滾存累計 ${compounded} 分`);
    } else if (winner === B && (discarder === null || discarder === A)) {
      // Case (d): B wins off A or B self-draws -> 踢半! B pays floor(D / 2)
      const kickHalf = Math.floor(D / 2);
      if (kickHalf > 0) {
        transfers.push({ from: B, to: A, amount: kickHalf, reason: `踢半結算 (原拉${D})` });
      }
      events.push(`踢半成功！原拉 ${D} 分折半結算 ${kickHalf} 分`);
    } else if (winner === A && !isBPayingWinner) {
      // Case (b): A wins off someone else -> D stays pending
      nextDebts.push({ ...debt });
    } else {
      // Case (a): Third party wins or B wins off third party -> settle D in full
      transfers.push({ from: B, to: A, amount: D, reason: `拉數結算 (拉${streakCount}口)` });
      events.push(`拉數結算：${D} 分`);
    }
  }

  // Create new La debts for payers not already compounded above
  for (const p of payers) {
    if (handledPairs.has(keyOf(p, winner))) continue;
    const amt = paymentForPayer(p);
    nextDebts.push({
      debtor: p,
      creditor: winner,
      amount: amt,
      streakCount: 1,
    });
    events.push(`記下拉數 ${amt} 分 (待下局結算)`);
  }

  return { transfers, nextDebts, events };
}
