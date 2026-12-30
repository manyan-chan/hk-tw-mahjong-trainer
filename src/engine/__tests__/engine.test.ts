import { describe, expect, it } from 'vitest';
import {
  analyzeCallOptions,
  analyzeDiscardOptions,
  estimateExpectedWinFaan,
  evaluateSecondSwapDecision,
  evaluateTingDecision,
  recommendSwapTiles,
} from '../coach';
import { generateRandomDrill, getCuratedDrills, type DrillScenario } from '../drills';
import {
  createNewHand,
  executeDiscard,
  executeSelfDrawHu,
  executeSelfKong,
  executeTileSwap,
  finishSwapPhase,
  getTingDiscardCandidates,
  isSeatSelfDrawFuriten,
  resolveHumanClaim,
  startNextSwapRound,
  stepBotTurn,
  canSeatSelfDrawHu,
} from '../game';
import {
  decomposeWinningHand,
  findWinningWaits,
  type Meld,
} from '../handDecomposer';
import { DEFAULT_RULES_CONFIG } from '../rulesConfig';
import { scoreWinningHand, settleHandWithLa } from '../scoring';
import { computeSecondOrderQuality, computeShanten, computeUkeire } from '../shanten';
import { countsFromIds, parseHandNotation, type StandardTileId } from '../tiles';

describe('16-Tile Hand Decomposition & Waits', () => {
  it('decomposes standard 5-meld + 1-pair 17-tile hand', () => {
    const hand = parseHandNotation('123456789m 234p 567s 88p');
    const decomps = decomposeWinningHand(hand, []);
    expect(decomps.some((d) => d.kind === 'standard')).toBe(true);
  });

  it('detects 嚦咕嚦咕 (7 pairs + 1 triplet = 17 tiles)', () => {
    const hand = parseHandNotation('111m 3355m 2244p 6688s 55z');
    const decomps = decomposeWinningHand(hand, []);
    expect(decomps.some((d) => d.kind === 'ligu')).toBe(true);
  });

  it('detects 十六不搭 (7 honors + 3 non-adjacent per suit + 1 pair = 17 tiles)', () => {
    const hand = parseHandNotation('147m 258p 369s 1234567z 1z');
    const decomps = decomposeWinningHand(hand, [], 'east');
    const buda = decomps.find((d) => d.kind === 'shiliubuda');
    expect(buda).toBeDefined();
    if (buda && buda.kind === 'shiliubuda') {
      expect(buda.isSixteenWayWait).toBe(true);
      expect(buda.hasZaLong).toBe(true);
    }
  });

  it('detects 十三么九 (13 unique terminals/honors + 1 pair + 1 extra meld = 17 tiles)', () => {
    const hand = parseHandNotation('19m 19p 19s 1234567z 1m 123m');
    const decomps = decomposeWinningHand(hand, []);
    expect(decomps.some((d) => d.kind === 'shisanyao')).toBe(true);
  });

  it('finds exact waits on a 16-tile tenpai hand', () => {
    const hand16 = parseHandNotation('123456789m 234p 56s 88p');
    const waits = findWinningWaits(hand16, []);
    expect(waits.sort()).toEqual(['suo-4', 'suo-7']);
  });
});

describe('Exact HK-TW PNG Scoring Sheet Verification', () => {
  it('scores 門清自摸 as 8 faan on standard hand', () => {
    const hand = parseHandNotation('123m 456p 789s 234m 555z 33p');
    const res = scoreWinningHand({
      concealed: hand,
      declaredMelds: [],
      winningTile: 'wan-4',
      selfDraw: true,
      seatWind: 1,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'], // 爛花 1
    });
    expect(res.valid).toBe(true);
    const mqzm = res.items.find((i) => i.id === 'men_qing_zi_mo');
    expect(mqzm?.faan).toBe(8);
  });

  it('scores * special hands (嚦咕嚦咕 40 / 八面聽嚦咕 60 incl. quad-6-way / 十六不搭 / 十三么) self-draw as +1 only (not 8)', () => {
    // 1. 1 quad (1111m) + 6 pairs -> winning on suo-6 completes triplet (6-way multi-pair wait) => 八面聽嚦咕 60 + 暗四歸一 10!
    const liguHand = parseHandNotation('1111m 3355m 2244p 666s 55z');
    const res = scoreWinningHand({
      concealed: liguHand,
      declaredMelds: [],
      winningTile: 'suo-6',
      selfDraw: true,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['summer'],
    });
    expect(res.valid).toBe(true);
    expect(res.isSpecialStarredHand).toBe(true);
    expect(res.items.find((i) => i.id === 'li_gu_li_gu_ba_fei')?.faan).toBe(60);
    expect(res.items.find((i) => i.id === 'li_gu_li_gu')).toBeUndefined();
    expect(res.items.find((i) => i.id === 'men_qing_zi_mo')).toBeUndefined();
    expect(res.items.find((i) => i.id === 'zi_mo')?.faan).toBe(1);
    expect(res.items.find((i) => i.id === 'jiang_yan')).toBeUndefined();
    expect(res.items.find((i) => i.id === 'si_gui_yi_an')?.faan).toBe(10);

    // 2. Same hand winning on wan-3 (單吊 1-way wait while 666s was already a triplet) => standard 嚦咕 40!
    const resSingle = scoreWinningHand({
      concealed: liguHand,
      declaredMelds: [],
      winningTile: 'wan-3',
      selfDraw: true,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['summer'],
    });
    expect(resSingle.items.find((i) => i.id === 'li_gu_li_gu')?.faan).toBe(40);
    expect(resSingle.items.find((i) => i.id === 'li_gu_li_gu_ba_fei')).toBeUndefined();

    // 3. Pure 8-way 嚦咕 (screenshot hand: 111m 3355m 4477p 447788s, win on 1m) => 八面聽嚦咕 60!
    const eightWayHand = parseHandNotation('1113355m 4477p 447788s');
    const res8 = scoreWinningHand({
      concealed: eightWayHand,
      declaredMelds: [],
      winningTile: 'wan-1',
      selfDraw: true,
      seatWind: 0,
      roundWind: 'east',
      isDealer: true,
      dealerStreak: 0,
      revealedFlowers: [],
    });
    expect(res8.items.find((i) => i.id === 'li_gu_li_gu_ba_fei')?.faan).toBe(60);
    expect(res8.totalFaan).toBe(67); // 60 + 無字花 5 + 莊家 1 + 自摸 1
  });

  it('scores 十六不搭 40 + 雜龍(暗10) per Note 2', () => {
    const hand = parseHandNotation('147m 258p 369s 1234567z 7z');
    const res = scoreWinningHand({
      concealed: hand,
      declaredMelds: [],
      winningTile: 'white',
      selfDraw: true,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(res.valid).toBe(true);
    expect(res.items.find((i) => i.id === 'shi_liu_bu_da')?.faan).toBe(40);
    expect(res.items.find((i) => i.id === 'za_long_an')?.faan).toBe(10);
    expect(res.items.find((i) => i.id === 'zi_mo')?.faan).toBe(1);
  });

  it('scores 十三么 (100) + 混帶么 (20) per Note 9', () => {
    const hand = parseHandNotation('19m 19p 19s 1234567z 1m 123p');
    const res = scoreWinningHand({
      concealed: hand,
      declaredMelds: [],
      winningTile: 'wan-1',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(res.valid).toBe(true);
    expect(res.items.find((i) => i.id === 'shi_san_yao')?.faan).toBe(100);
    expect(res.items.find((i) => i.id === 'hun_dai_yao')?.faan).toBe(20);
  });

  it('scores 無字花大平胡 (15) + 門清自摸 (8) + 斷么九 (5) cleanly', () => {
    const hand = parseHandNotation('234m 345p 456s 567m 678p 33s');
    const res = scoreWinningHand({
      concealed: hand,
      declaredMelds: [],
      winningTile: 'suo-4',
      selfDraw: true,
      seatWind: 1,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: [],
    });
    expect(res.valid).toBe(true);
    expect(res.items.find((i) => i.id === 'wu_zi_hua_da_ping_hu')?.faan).toBe(15);
    expect(res.items.find((i) => i.id === 'men_qing_zi_mo')?.faan).toBe(8);
    expect(res.items.find((i) => i.id === 'duan_yao_jiu')?.faan).toBe(5);
  });

  it('scores 雞胡 (20) when discard win has only 1 faan, and 鴨糊 (10) on self-draw with 1 non-tsumo faan', () => {
    const openMeld: Meld = { kind: 'pung', tiles: ['wan-9', 'wan-9', 'wan-9'], open: true };
    const hand = parseHandNotation('234m 456p 678s 23p 1p 66z');
    // 1-faan from 爛花 only, has honors (66z = green pair), no 雜龍/平胡/斷么/將眼/獨獨 (23p waits 1p/4p)
    const jiRes = scoreWinningHand({
      concealed: hand,
      declaredMelds: [openMeld],
      winningTile: 'tong-1',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['summer'], // 爛花 = 1 faan ONLY!
    });
    expect(jiRes.items.find((i) => i.id === 'ji_hu')?.faan).toBe(20);

    const yaRes = scoreWinningHand({
      concealed: hand,
      declaredMelds: [openMeld],
      winningTile: 'tong-1',
      selfDraw: true,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['summer'],
    });
    expect(yaRes.items.find((i) => i.id === 'ya_hu')?.faan).toBe(10);
    expect(yaRes.items.find((i) => i.id === 'zi_mo')?.faan).toBe(1);
  });

  it('scores handwritten patterns: 二相逢(2), 四同順(25), 五同順(60), 小六姊妹(110), 花么九(+30)', () => {
    // 五同順 (60): 234m x2, 234p x2, 234s x1 + 99p pair
    const fiveSeqHand = parseHandNotation('234234m 234234p 234s 99p');
    const r5 = scoreWinningHand({
      concealed: fiveSeqHand,
      declaredMelds: [],
      winningTile: 'suo-2',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(r5.items.find((i) => i.id === 'wu_tong_shun')?.faan).toBe(60);
    expect(r5.items.find((i) => i.id === 'shuang_ban_gao')?.faan).toBe(15);

    // 小六姊妹 (110): 111 222 333 444 555 + 66 wan
    const sixSisHand = parseHandNotation('11122233344455566m');
    const r6 = scoreWinningHand({
      concealed: sixSisHand,
      declaredMelds: [],
      winningTile: 'wan-6',
      selfDraw: true,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(r6.items.find((i) => i.id === 'xiao_liu_zi_mei_xiong_di')?.faan).toBe(110);
    expect(r6.items.find((i) => i.id === 'qing_yi_se')?.faan).toBe(80);
    expect(r6.items.find((i) => i.id === 'kan_kan_hu')?.faan).toBe(120);
  });

  it('scores 全求人(20) only without kongs (Note 5)', () => {
    const melds: Meld[] = [
      { kind: 'chow', tiles: ['wan-1', 'wan-2', 'wan-3'], open: true },
      { kind: 'chow', tiles: ['wan-4', 'wan-5', 'wan-6'], open: true },
      { kind: 'pung', tiles: ['tong-2', 'tong-2', 'tong-2'], open: true },
      { kind: 'pung', tiles: ['suo-5', 'suo-5', 'suo-5'], open: true },
      { kind: 'pung', tiles: ['east', 'east', 'east'], open: true },
    ];
    const r = scoreWinningHand({
      concealed: ['red', 'red'],
      declaredMelds: melds,
      winningTile: 'red',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(r.items.find((i) => i.id === 'quan_qiu_ren')?.faan).toBe(20);

    // Replace one pung with a ming_kong -> NO 全求人!
    const meldsWithKong: Meld[] = [
      ...melds.slice(0, 4),
      { kind: 'ming_kong', tiles: ['east', 'east', 'east', 'east'], open: true },
    ];
    const rKong = scoreWinningHand({
      concealed: ['red', 'red'],
      declaredMelds: meldsWithKong,
      winningTile: 'red',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(rKong.items.find((i) => i.id === 'quan_qiu_ren')).toBeUndefined();
  });

  it('calculates official HKMA La/Kick compounding accurately', () => {
    // Hand 1: Seat 0 wins 20 off Seat 1 -> creates pending debt 1->0 = 20
    const s1 = settleHandWithLa({
      winner: 0,
      discarder: 1,
      winnerHandFaanWithBase: 20,
      dealerSeat: 0,
      dealerStreak: 0,
      existingDebts: [],
      config: DEFAULT_RULES_CONFIG,
    });
    expect(s1.transfers.length).toBe(0);
    expect(s1.nextDebts).toEqual([{ debtor: 1, creditor: 0, amount: 20, streakCount: 1 }]);

    // Hand 2: Seat 0 wins 15 off Seat 1 again -> ceil(20 * 1.5) + 15 = 45 (拉兩口!)
    const s2 = settleHandWithLa({
      winner: 0,
      discarder: 1,
      winnerHandFaanWithBase: 15,
      dealerSeat: 0,
      dealerStreak: 1,
      existingDebts: s1.nextDebts,
      config: DEFAULT_RULES_CONFIG,
    });
    expect(s2.nextDebts).toEqual([{ debtor: 1, creditor: 0, amount: 45, streakCount: 2 }]);

    // Hand 3: Seat 1 wins off Seat 0 -> 踢半! Seat 1 pays floor(45/2) = 22, and Seat 0 now owes Seat 1!
    const s3 = settleHandWithLa({
      winner: 1,
      discarder: 0,
      winnerHandFaanWithBase: 18,
      dealerSeat: 0,
      dealerStreak: 2,
      existingDebts: s2.nextDebts,
      config: DEFAULT_RULES_CONFIG,
    });
    expect(s3.transfers[0]?.amount).toBe(22);
    expect(s3.transfers[0]?.from).toBe(1);
    expect(s3.transfers[0]?.to).toBe(0);
    // Seat 0 was dealer with streak 2 -> extra 2*2+1 = 5 added to 18 = 23!
    expect(s3.nextDebts[0]).toEqual({ debtor: 0, creditor: 1, amount: 23, streakCount: 1 });

    // Hand 4: Third party (Seat 2) wins off Seat 3 -> settles existing 0->1 debt (23) in full!
    const s4 = settleHandWithLa({
      winner: 2,
      discarder: 3,
      winnerHandFaanWithBase: 12,
      dealerSeat: 1,
      dealerStreak: 0,
      existingDebts: s3.nextDebts,
      config: DEFAULT_RULES_CONFIG,
    });
    expect(s4.transfers).toEqual([{ from: 0, to: 1, amount: 23, reason: '拉數結算 (拉1口)' }]);
    expect(s4.nextDebts).toEqual([{ debtor: 3, creditor: 2, amount: 12, streakCount: 1 }]);
  });

  it('verifies additional PNG chart patterns: 花么九(+30 on 對對胡), 大三元, 大四喜, 大五門, 全將碰, 六花不正, 缺一門+無字, 斷么九+無字', () => {
    // 花么九 (+30) stacked on 對對胡 (30) with 1 open meld
    const huaYao = parseHandNotation('999m 111p 999s 555z 11z');
    const rHua = scoreWinningHand({
      concealed: huaYao,
      declaredMelds: [{ kind: 'pung', tiles: ['wan-1', 'wan-1', 'wan-1'], open: true }],
      winningTile: 'east',
      selfDraw: false,
      seatWind: 1,
      roundWind: 'south',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(rHua.items.find((i) => i.id === 'dui_dui_hu')?.faan).toBe(30);
    expect(rHua.items.find((i) => i.id === 'hua_yao_jiu')?.faan).toBe(30);

    // 大三元 (60) + 大五門 (15)
    const dsy = parseHandNotation('123m 456p 789s 111z 555z 666z 77z'.replace('123m 456p 789s 111z 555z 666z 77z', '234m 456p 567s 111z 555z 66z'));
    // Wait: 5 melds max! For 大三元 (3 dragon melds) + 2 suited melds = 5 melds (17 tiles)
    const dsy17 = parseHandNotation('234m 567p 555666777z 88s');
    const rDsy = scoreWinningHand({
      concealed: dsy17,
      declaredMelds: [],
      winningTile: 'suo-8',
      selfDraw: true,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(rDsy.items.find((i) => i.id === 'da_san_yuan')?.faan).toBe(60);

    // 大五門 (15): 1 wan, 1 tong, 1 suo, 1 wind, 1 dragon meld + pair
    const dwm17 = parseHandNotation('234m 456p 678s 111z 555z 22m');
    const rDwm = scoreWinningHand({
      concealed: dwm17,
      declaredMelds: [],
      winningTile: 'wan-2',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(rDwm.items.find((i) => i.id === 'da_wu_men')?.faan).toBe(15);

    // 大七門 (20): 大五門 + 四季花 + 植物花 (replaces 大五門)
    const rDqm = scoreWinningHand({
      concealed: dwm17,
      declaredMelds: [],
      winningTile: 'wan-2',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring', 'plum'],
    });
    expect(rDqm.items.find((i) => i.id === 'da_qi_men')?.faan).toBe(20);
    expect(rDqm.items.find((i) => i.id === 'da_wu_men')).toBeUndefined();

    // 小七門 (10): 小五門 (dragons as pair only) + 四季花 + 植物花 (replaces 小五門)
    const xwm17 = parseHandNotation('234m 456p 678s 234p 111z 55z');
    const rXqm = scoreWinningHand({
      concealed: xwm17,
      declaredMelds: [],
      winningTile: 'red',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['summer', 'bamboo'],
    });
    expect(rXqm.items.find((i) => i.id === 'xiao_qi_men')?.faan).toBe(10);
    expect(rXqm.items.find((i) => i.id === 'xiao_wu_men')).toBeUndefined();

    // 全將碰 (100): all 2/5/8 triplets + pair
    const qjp = parseHandNotation('222555888m 222p 555s 88s');
    const rQjp = scoreWinningHand({
      concealed: qjp,
      declaredMelds: [],
      winningTile: 'suo-8',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(rQjp.items.find((i) => i.id === 'quan_jiang_peng')?.faan).toBe(100);

    // 六花不正 (20): seatWind=0 (East -> 1=spring/plum), holding 6 non-East flowers!
    // Plus Note 3: 缺一門 (5) + 斷么九 (5) + 無字 (1) stacked!
    const qym = parseHandNotation('234567m 345678p 222m 44p');
    const r6fl = scoreWinningHand({
      concealed: qym,
      declaredMelds: [],
      winningTile: 'tong-4',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: true,
      dealerStreak: 2, // 莊家 2*2+1 = 5番!
      revealedFlowers: ['summer', 'autumn', 'winter', 'orchid', 'chrysanthemum', 'bamboo'],
    });
    expect(r6fl.items.find((i) => i.id === 'liu_hua_bu_zheng')?.faan).toBe(20);
    expect(r6fl.items.find((i) => i.id === 'que_yi_men')?.faan).toBe(5);
    expect(r6fl.items.find((i) => i.id === 'duan_yao_jiu')?.faan).toBe(5);
    expect(r6fl.items.find((i) => i.id === 'wu_zi')?.faan).toBe(1);
    expect(r6fl.items.find((i) => i.id === 'zhuang_jia')?.faan).toBe(5);

    // 老少 (2番): 123+789, 111+789, 123+999 all trigger; 123+99(eye) does NOT; 清龍 does NOT double-count
    const laoShaoCases = [
      parseHandNotation('123789m 345p 456s 234p 66z'),
      parseHandNotation('111789m 345p 456s 234p 66z'),
      parseHandNotation('123999m 345p 456s 234p 66z'),
      parseHandNotation('111999m 345p 456s 234p 66z'),
    ];
    for (const h of laoShaoCases) {
      const res = scoreWinningHand({
        concealed: h,
        declaredMelds: [],
        winningTile: 'suo-4',
        selfDraw: false,
        seatWind: 0,
        roundWind: 'east',
        isDealer: false,
        dealerStreak: 0,
        revealedFlowers: ['spring'],
      });
      expect(res.items.find((i) => i.id === 'lao_shao')?.faan).toBe(2);
    }

    // 123m + 99m (eye only) MUST NOT trigger 老少!
    const eyeOnlyHand = parseHandNotation('123m 345p 456s 234p 567s 99m');
    const rEye = scoreWinningHand({
      concealed: eyeOnlyHand,
      declaredMelds: [],
      winningTile: 'suo-4',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(rEye.items.find((i) => i.id === 'lao_shao')).toBeUndefined();

    const qingLongHand = parseHandNotation('123456789m 345p 456s 66z');
    const rQl = scoreWinningHand({
      concealed: qingLongHand,
      declaredMelds: [],
      winningTile: 'suo-4',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(rQl.items.find((i) => i.id === 'qing_long_an')?.faan).toBe(20);
    expect(rQl.items.find((i) => i.id === 'lao_shao')).toBeUndefined();

    // 一發 (+5) stacks on 聽牌 (+5)
    const rYf = scoreWinningHand({
      concealed: qingLongHand,
      declaredMelds: [],
      winningTile: 'suo-4',
      selfDraw: true,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
      declaredTing: true,
      yiFa: true,
    });
    expect(rYf.items.find((i) => i.id === 'ting_pai')?.faan).toBe(5);
    expect(rYf.items.find((i) => i.id === 'yi_fa')?.faan).toBe(5);
  });
});

describe('16-Tile Shanten, Ukeire & EV Coach Engine', () => {
  it('computes exact shanten for standard 16-tile hands and special shapes', () => {
    // 16-tile tenpai (standard)
    const tenpai16 = parseHandNotation('123456789m 234p 56s 88p');
    const sh0 = computeShanten(tenpai16, 0);
    expect(sh0.shanten).toBe(0);
    expect(sh0.bestShape).toBe('standard');

    // 16-tile 1-shanten
    const oneSh = parseHandNotation('123456789m 23p 56s 88p 1z');
    expect(computeShanten(oneSh, 0).shanten).toBe(1);

    // 16-tile 嚦咕嚦咕 8 pairs -> shanten 0 (tenpai on all 8 pairs!)
    const ligu16 = parseHandNotation('114477m 2288p 3399s 55z');
    const shLigu = computeShanten(ligu16, 0);
    expect(shLigu.shanten).toBe(0);
    expect(shLigu.bestShape).toBe('ligu');
    const ukeLigu = computeUkeire(ligu16, 0, countsFromIds(ligu16));
    expect(ukeLigu.distinctTypes).toBe(8);
    expect(ukeLigu.totalRemaining).toBe(16);

    // 16-tile 十六不搭 16 distinct -> shanten 0 (16 waits!)
    const buda16 = parseHandNotation('147m 258p 369s 1234567z');
    const shBuda = computeShanten(buda16, 0);
    expect(shBuda.shanten).toBe(0);
    expect(shBuda.bestShape).toBe('shiliubuda');
  });

  it('solves all curated drills accurately and fast', () => {
    const t0 = performance.now();
    const drills = getCuratedDrills(DEFAULT_RULES_CONFIG);
    const elapsed = performance.now() - t0;
    expect(drills.length).toBeGreaterThanOrEqual(8);
    expect(elapsed).toBeLessThan(1500);

    // Drill eff-1 (無字花大平胡即聽): best discard MUST be tong-9 (shanten 0)!
    const eff1 = drills.find((d) => d.id === 'eff-1');
    if (eff1?.kind === 'discard') {
      expect(eff1.solution.bestDiscard.tile).toBe('tong-9');
      expect(eff1.solution.bestDiscard.shanten).toBe(0);
    }

    // Drill eff-3 (嚦咕嚦咕 8 pairs + 6p): best discard MUST be 6p!
    const eff3 = drills.find((d) => d.id === 'eff-3');
    expect(eff3?.kind).toBe('discard');
    if (eff3?.kind === 'discard') {
      expect(eff3.solution.bestDiscard.tile).toBe('tong-6');
      expect(eff3.solution.bestDiscard.shanten).toBe(0);
    }

    // Drill def-1 (報聽連莊 + 拉兩口): stance MUST be full_fold and best discard MUST be safe!
    const def1 = drills.find((d) => d.id === 'def-1');
    if (def1?.kind === 'discard') {
      expect(def1.solution.stance).toBe('full_fold');
      expect(def1.solution.bestDiscard.safety.dangerScore).toBeLessThanOrEqual(10);
    }

    // Drill call-1 (暗槓現金獎 5x3=15): AI MUST recommend an_kong!
    const call1 = drills.find((d) => d.id === 'call-1');
    if (call1?.kind === 'call') {
      expect(call1.solution.bestOption.option.kind).toBe('an_kong');
      expect(call1.solution.bestOption.instantCashBonus).toBe(15);
    }

    // Drill call-2 (早巡門清好形): AI MUST recommend pass!
    const call2 = drills.find((d) => d.id === 'call-2');
    if (call2?.kind === 'call') {
      expect(call2.solution.bestOption.option.kind).toBe('pass');
    }

    // Drill call-3 (對對混一色加速): AI MUST recommend pung!
    const call3 = drills.find((d) => d.id === 'call-3');
    if (call3?.kind === 'call') {
      expect(call3.solution.bestOption.option.kind).toBe('pung');
    }

    // Strict physical deck invariant: NEVER > 4 copies of ANY tile across all curated & 30 generated drills!
    const assertMax4Copies = (d: DrillScenario) => {
      const all: StandardTileId[] = [
        ...d.context.concealed,
        ...d.context.declaredMelds.flatMap((m) => m.tiles),
        ...d.context.opponents.flatMap((o) => [...o.melds.flatMap((m) => m.tiles), ...o.discards]),
      ];
      if (d.kind === 'call' && d.fromOpponentName !== '自家摸牌') {
        all.push(d.incomingTile);
      }
      const counts = countsFromIds(all);
      for (let i = 0; i < 34; i++) {
        expect(counts[i]!).toBeLessThanOrEqual(4);
      }
    };
    for (const d of drills) assertMax4Copies(d);
    for (let s = 1; s <= 30; s++) {
      assertMax4Copies(generateRandomDrill('all', DEFAULT_RULES_CONFIG, 5000 + s * 97));
    }
  });

  it('never backslides shanten for inflated raw ukeire and cuts isolated guest winds (南/西) over 1萬', () => {
    const hand = parseHandNotation('1378m 778p 124789s 2377z');
    const rep = analyzeDiscardOptions({
      heroSeat: 0,
      seatWind: 0,
      roundWind: 'east',
      isDealer: true,
      dealerStreak: 0,
      concealed: hand,
      declaredMelds: [],
      revealedFlowers: ['chrysanthemum'],
      declaredTing: false,
      opponents: [
        { seat: 1, name: '下家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 3, isDealer: false, dealerStreak: 0 },
        { seat: 2, name: '對家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
        { seat: 3, name: '上家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 1, isDealer: false, dealerStreak: 0 },
      ],
      laDebts: [],
      wallRemaining: 74,
      totalTableDiscards: 0,
      visibleCounts: countsFromIds(hand),
    });
    expect(['south', 'west']).toContain(rep.bestDiscard.tile);
    expect(rep.bestDiscard.shanten).toBe(3);
    const wan1 = rep.candidates.find((c) => c.tile === 'wan-1')!;
    expect(wan1.shanten).toBe(4);
    expect(rep.bestDiscard.netEv).toBeGreaterThan(wan1.netEv + 3);
  });

  it('preserves 3 live pairs (66m, 33p, 77p) for 對對胡(30) by cutting 8筒/5萬 instead of breaking 77筒', () => {
    const hand = parseHandNotation('566m 33778p');
    const melds: Meld[] = [
      { kind: 'pung', tiles: ['south', 'south', 'south'], open: true },
      { kind: 'pung', tiles: ['tong-1', 'tong-1', 'tong-1'], open: true },
      { kind: 'pung', tiles: ['suo-8', 'suo-8', 'suo-8'], open: true },
    ];
    const rep = analyzeDiscardOptions({
      heroSeat: 0,
      seatWind: 0,
      roundWind: 'east',
      isDealer: true,
      dealerStreak: 0,
      concealed: hand,
      declaredMelds: melds,
      revealedFlowers: [],
      declaredTing: false,
      opponents: [
        { seat: 1, name: '下家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
        { seat: 2, name: '對家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
        { seat: 3, name: '上家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
      ],
      laDebts: [],
      wallRemaining: 55,
      totalTableDiscards: 24,
      visibleCounts: countsFromIds([...hand, ...melds.flatMap((m) => m.tiles)]),
    });
    expect(['tong-8', 'wan-5']).toContain(rep.bestDiscard.tile);
    const tong7 = rep.candidates.find((c) => c.tile === 'tong-7')!;
    expect(rep.bestDiscard.netEv).toBeGreaterThan(tong7.netEv + 5);
  });

  it('verifies 16-tile edge cases: 4-quad ligu not false-tenpai, kong-safe flush, no false 對對胡 threat with chow', async () => {
    const { liguShanten16 } = await import('../shanten');
    const { analyzeOpponentThreats } = await import('../defense');

    // 4 quads (1111m 2222m 3333m 4444m) CANNOT win in 1 draw as 嚦咕嚦咕 (needs to break a quad)
    const fourQuads = parseHandNotation('1111222233334444m');
    expect(liguShanten16(countsFromIds(fourQuads), 0)).toBeGreaterThanOrEqual(1);

    // Opponent with 3 pungs + 1 chow in 16-tile Mahjong MUST NOT trigger 對對胡警戒!
    const threats = analyzeOpponentThreats(
      [
        {
          seat: 1,
          name: '下家',
          melds: [
            { kind: 'pung', tiles: ['wan-1', 'wan-1', 'wan-1'], open: true },
            { kind: 'pung', tiles: ['wan-9', 'wan-9', 'wan-9'], open: true },
            { kind: 'pung', tiles: ['east', 'east', 'east'], open: true },
            { kind: 'chow', tiles: ['tong-2', 'tong-3', 'tong-4'], open: true },
          ],
          discards: ['suo-1', 'suo-9', 'north', 'west'],
          declaredTing: false,
          tingDiscardIndex: -1,
          flowerCount: 0,
          isDealer: false,
          dealerStreak: 0,
        },
      ],
      0,
      [],
      5,
      40,
    );
    expect(threats[0]!.suspectedPatterns.some((p) => p.includes('對對胡'))).toBe(false);

    // Opponent with all 5 melds open -> guaranteed single-wait Tenpai (threat >= 0.95)!
    const threats5 = analyzeOpponentThreats(
      [
        {
          seat: 1,
          name: '下家',
          melds: [
            { kind: 'chow', tiles: ['wan-1', 'wan-2', 'wan-3'], open: true },
            { kind: 'chow', tiles: ['wan-4', 'wan-5', 'wan-6'], open: true },
            { kind: 'chow', tiles: ['tong-2', 'tong-3', 'tong-4'], open: true },
            { kind: 'pung', tiles: ['suo-5', 'suo-5', 'suo-5'], open: true },
            { kind: 'pung', tiles: ['red', 'red', 'red'], open: true },
          ],
          discards: ['north', 'west'],
          declaredTing: false,
          tingDiscardIndex: -1,
          flowerCount: 0,
          isDealer: false,
          dealerStreak: 0,
        },
      ],
      0,
      [],
      5,
      30,
    );
    expect(threats5[0]!.threatScore).toBeGreaterThanOrEqual(0.95);
    expect(threats5[0]!.suspectedPatterns.some((p) => p.includes('五副全落地'))).toBe(true);
  });
});

describe('Full 4-Player Headless Simulation (No Dead Wall)', () => {
  it('completes 6 full games cleanly with zero errors', () => {
    let prev = undefined;
    for (let g = 0; g < 6; g++) {
      let state = createNewHand({ prevState: prev, seed: 1000 + g * 37 });
      let steps = 0;
      while (state.phase !== 'hand_over' && steps < 400) {
        steps++;
        if (state.phase === 'await_swap' && state.swapState) {
          if (state.swapState.step === 'selecting') {
            const rec = recommendSwapTiles({
              concealed16: state.players[0].concealed,
              swapCount: state.swapState.swapCount,
              seatWind: 0,
              roundWind: 'east',
              revealedFlowers: state.players[0].flowers,
            });
            state = executeTileSwap(state, rec.indices);
          } else {
            state = g % 2 === 0 ? startNextSwapRound(state) : finishSwapPhase(state);
          }
        } else if (state.phase === 'await_claim') {
          if (state.pendingClaim?.canHu) {
            state = resolveHumanClaim(state, 'hu');
          } else {
            state = resolveHumanClaim(state, 'pass');
          }
        } else if (state.activeSeat === 0) {
          if (canSeatSelfDrawHu(state, 0)) {
            state = executeSelfDrawHu(state, 0);
          } else {
            const p = state.players[0];
            const tile = p.declaredTing && state.lastDrawnTile ? state.lastDrawnTile : p.concealed[p.concealed.length - 1]!;
            state = executeDiscard(state, 0, tile, false);
          }
        } else {
          state = stepBotTurn(state);
        }
      }
      expect(state.phase).toBe('hand_over');
      expect(state.handOver).not.toBeNull();
      // Zero-sum score conservation across 4 players!
      const scoreSum = state.players.reduce((s, p) => s + p.score, 0);
      expect(scoreSum).toBe(0);
      prev = state;
    }
  }, 30_000);
});

describe('Audit Regression Tests (P0 / P1 / P2)', () => {
  it('P0-1: 搶槓 continues to remaining seats after human passes', () => {
    const state = createNewHand({ seed: 42 });
    state.activeSeat = 3;
    state.phase = 'await_discard';
    // Seat 3 has open pung 5m + holds 4th 5m to add-kong
    state.players[3].melds = [{ kind: 'pung', tiles: ['wan-5', 'wan-5', 'wan-5'], open: true }];
    state.players[3].concealed = parseHandNotation('5m 123p 456p 789s 123s 99s');
    // Seat 0 (human) waits on 5m
    state.players[0].melds = [];
    state.players[0].concealed = parseHandNotation('34m 123p 456p 789s 123s 22m');
    // Seat 1 (bot) ALSO waits on 5m
    state.players[1].melds = [];
    state.players[1].concealed = parseHandNotation('46m 123p 456p 789s 123s 88p');

    const afterAddKong = executeSelfKong(state, 3, 'add_kong', 'wan-5');
    expect(afterAddKong.phase).toBe('await_claim');
    expect(afterAddKong.pendingClaim?.isQiangGang).toBe(true);
    expect(afterAddKong.pendingClaim?.robQueue).toEqual([1, 2]);

    // Human passes -> Seat 1 MUST rob the kong!
    const afterPass = resolveHumanClaim(afterAddKong, 'pass');
    expect(afterPass.phase).toBe('hand_over');
    expect(afterPass.handOver?.outcome).toBe('win');
    expect(afterPass.handOver?.winner).toBe(1);
    expect(afterPass.handOver?.scoreResult?.items.some((i) => i.id === 'qiang_gang')).toBe(true);
  });

  it('P0-2: 過水 after Ting blocks Ron but keeps self-draw Hu legal', () => {
    const state = createNewHand({ seed: 43 });
    state.activeSeat = 0;
    state.phase = 'await_discard';
    state.lastDrawSource = 'wall';
    state.lastDrawnTile = 'wan-5';
    state.players[0].declaredTing = true;
    state.players[0].permanentlyPassedAfterTing = true;
    state.players[0].melds = [];
    state.players[0].concealed = parseHandNotation('345m 123p 456p 789s 123s 22m');

    expect(canSeatSelfDrawHu(state, 0)).toBe(true);
    const won = executeSelfDrawHu(state, 0);
    expect(won.phase).toBe('hand_over');
    expect(won.handOver?.winner).toBe(0);
    expect(won.handOver?.discarder).toBeNull();
  });

  it('P0-3: executeDiscard(declareTing=true) rejects non-tenpai hand', () => {
    const state = createNewHand({ seed: 44 });
    state.activeSeat = 0;
    state.phase = 'await_discard';
    state.players[0].melds = [];
    state.players[0].concealed = parseHandNotation('13579m 2468p 1357s 1234z');

    const next = executeDiscard(state, 0, 'east', true);
    expect(next.players[0].declaredTing).toBe(false);
    expect(next.players[0].concealed.length).toBe(17);
  });

  it('P0-4 & P0-5: bot Hu overrides human pung when human declines Hu, and no self-draw after pung claim', () => {
    // P0-5: Seat 2 discards 5m; BOTH Seat 0 (human) and Seat 3 (bot) can Hu, and Seat 0 can pung
    const s1 = createNewHand({ seed: 45 });
    s1.activeSeat = 2;
    s1.phase = 'await_discard';
    s1.players[2].melds = [];
    s1.players[2].concealed = parseHandNotation('5m 123p 456p 789s 123s 147z 99p').slice(0, 17);
    s1.players[0].melds = [];
    s1.players[0].concealed = parseHandNotation('55m 123p 456p 789s 123s 88p');
    s1.players[3].melds = [];
    s1.players[3].concealed = parseHandNotation('34m 123p 456p 789s 123s 22p');

    const afterDisc = executeDiscard(s1, 2, 'wan-5', false);
    expect(afterDisc.phase).toBe('await_claim');
    expect(afterDisc.pendingClaim?.canHu).toBe(true);
    expect(afterDisc.pendingClaim?.canPung).toBe(true);

    // Human picks pung instead of Hu -> bot Seat 3 MUST win by Hu!
    const afterPung = resolveHumanClaim(afterDisc, 'pung');
    expect(afterPung.phase).toBe('hand_over');
    expect(afterPung.handOver?.winner).toBe(3);

    // P0-4: Same scenario but no bot can Hu -> human picks pung, now holds complete hand, MUST NOT be able to self-draw Hu!
    const s2 = createNewHand({ seed: 46 });
    s2.activeSeat = 2;
    s2.phase = 'await_discard';
    s2.players[2].melds = [];
    s2.players[2].concealed = parseHandNotation('5m 123p 456p 789s 123s 147z 99p').slice(0, 17);
    s2.players[0].melds = [];
    s2.players[0].concealed = parseHandNotation('55m 123p 456p 789s 123s 88p');
    s2.players[1].concealed = parseHandNotation('13579m 2468p 1357s 123z');
    s2.players[3].concealed = parseHandNotation('13579m 2468p 1357s 234z');

    const afterDisc2 = executeDiscard(s2, 2, 'wan-5', false);
    const afterPung2 = resolveHumanClaim(afterDisc2, 'pung');
    expect(afterPung2.phase).toBe('await_discard');
    expect(afterPung2.activeSeat).toBe(0);
    expect(afterPung2.lastDrawSource).toBeNull();
    expect(canSeatSelfDrawHu(afterPung2, 0)).toBe(false);
    expect(executeSelfDrawHu(afterPung2, 0)).toBe(afterPung2);
  });

  it('P0-6: 食替 forbids both claimed tile and opposite end of chow (e.g. chow 3m with 45m forbids 3m and 6m)', () => {
    const s = createNewHand({ seed: 47 });
    s.activeSeat = 3;
    s.phase = 'await_discard';
    s.players[3].melds = [];
    s.players[3].concealed = parseHandNotation('3m 13579p 2468s 1234567z').slice(0, 17);
    s.players[0].melds = [];
    s.players[0].concealed = parseHandNotation('3456m 13579p 2468s 123z');
    s.players[1].concealed = parseHandNotation('13579m 2468p 1357s 123z');
    s.players[2].concealed = parseHandNotation('13579m 2468p 1357s 234z');

    const afterDisc = executeDiscard(s, 3, 'wan-3', false);
    const afterChow = resolveHumanClaim(afterDisc, 'chow', ['wan-3', 'wan-4', 'wan-5']);
    expect(afterChow.players[0].lastClaimForbiddenDiscards).toContain('wan-3');
    expect(afterChow.players[0].lastClaimForbiddenDiscards).toContain('wan-6');
    // Attempting to discard 6m must be rejected!
    expect(executeDiscard(afterChow, 0, 'wan-6', false)).toBe(afterChow);
    // Discarding another tile is allowed
    const afterValid = executeDiscard(afterChow, 0, 'east', false);
    expect(afterValid).not.toBe(afterChow);
  });

  it('P0-7 & Note 6: deferred flower win (七搶一/八仙過海), deal-in voids cash, empty transfers, and failed 暗槓 replacement gives no cash', () => {
    // Case A: 八仙過海 deferred until replacement + safe discard, transfers empty, zero-sum
    const sA = createNewHand({ seed: 48 });
    sA.activeSeat = 3;
    sA.phase = 'await_discard';
    sA.players[0].flowers = ['spring', 'summer', 'autumn', 'winter', 'plum', 'orchid', 'chrysanthemum'];
    sA.players[0].paidPlantsYiTaiHua = false;
    sA.players[0].paidSeasonsYiTaiHua = true;
    sA.players[0].melds = [];
    sA.players[0].concealed = parseHandNotation('13579m 2468p 1357s 123z');
    sA.players[1].concealed = parseHandNotation('13579m 2468p 1357s 123z');
    sA.players[2].concealed = parseHandNotation('13579m 2468p 1357s 234z');
    sA.players[3].concealed = parseHandNotation('9s 13579m 2468p 135s 1234z').slice(0, 17);
    sA.wall = [
      { uid: 'bamboo#900', id: 'bamboo' },
      { uid: 'white#901', id: 'white' },
    ];
    // Seat 3 discards -> Seat 0 draws bamboo (8th flower) -> replaces with white -> pendingFlowerWin active!
    const afterDraw = executeDiscard(sA, 3, 'suo-9', false);
    expect(afterDraw.phase).toBe('await_discard');
    expect(afterDraw.activeSeat).toBe(0);
    expect(afterDraw.pendingFlowerWin?.kind).toBe('ba_xian_guo_hai');
    // Seat 0 safely discards white -> hand ends with flower_win, transfers empty!
    const afterSafeDisc = executeDiscard(afterDraw, 0, 'white', false);
    expect(afterSafeDisc.phase).toBe('hand_over');
    expect(afterSafeDisc.handOver?.outcome).toBe('flower_win');
    expect(afterSafeDisc.handOver?.transfers).toEqual([]);
    expect(afterSafeDisc.players.reduce((s, p) => s + p.score, 0)).toBe(0);

    // Case B: 七搶一 discard deals into opponent -> voids flower cash bonus!
    const sB = createNewHand({ seed: 49 });
    sB.activeSeat = 3;
    sB.phase = 'await_discard';
    sB.players[0].flowers = ['spring', 'summer', 'autumn', 'winter', 'plum', 'orchid'];
    sB.players[0].paidSeasonsYiTaiHua = true;
    sB.players[1].flowers = ['bamboo'];
    sB.players[0].concealed = parseHandNotation('13579m 2468p 1357s 123z');
    sB.players[1].concealed = parseHandNotation('13579m 2468p 1357s 123z');
    sB.players[2].melds = [];
    sB.players[2].concealed = parseHandNotation('34m 123p 456p 789s 123s 88p'); // waits on 2m/5m
    sB.players[3].concealed = parseHandNotation('9s 13579m 2468p 135s 1234z').slice(0, 17);
    sB.wall = [
      { uid: 'chrysanthemum#902', id: 'chrysanthemum' },
      { uid: 'wan-5#903', id: 'wan-5' },
    ];
    const sB2 = executeDiscard(sB, 3, 'suo-9', false);
    expect(sB2.pendingFlowerWin?.kind).toBe('qi_qiang_yi');
    const scoreBefore = sB2.players[1].score;
    // Seat 0 discards wan-5 -> deals into Seat 2!
    const sB3 = executeDiscard(sB2, 0, 'wan-5', false);
    expect(sB3.phase).toBe('hand_over');
    expect(sB3.handOver?.outcome).toBe('win');
    expect(sB3.handOver?.winner).toBe(2);
    // Seat 1 did NOT pay 七搶一 cash (only paid 一台花 earlier before deal-in)
    expect(sB3.players[1].score).toBe(scoreBefore);

    // Case C (Note 6): 暗槓 when last wall tile is a flower -> replacement fails, NO 暗槓 cash!
    const sC = createNewHand({ seed: 50 });
    sC.activeSeat = 0;
    sC.phase = 'await_discard';
    sC.players[0].melds = [];
    sC.players[0].concealed = parseHandNotation('5555z 123m 456p 789s 234m 88p');
    sC.wall = [{ uid: 'spring#904', id: 'spring' }];
    const beforeScore = sC.players[0].score;
    const afterKong = executeSelfKong(sC, 0, 'an_kong', 'red');
    expect(afterKong.phase).toBe('hand_over');
    expect(afterKong.handOver?.outcome).toBe('draw');
    expect(afterKong.players[0].score).toBe(beforeScore);
  });

  it('P1-1, P1-2, P1-3: winning-tile assignment for 暗刻/清龍暗 and 全帶么 vs 全帶X', () => {
    // P1-1: 3333m 45m 111p 555s 999s 77p, ron on 3m -> 3m completes 345m chow, giving 四暗刻(30)!
    const h1 = parseHandNotation('333345m 11177p 555999s');
    const r1 = scoreWinningHand({
      concealed: h1,
      declaredMelds: [],
      winningTile: 'wan-3',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(r1.items.find((i) => i.id === 'si_an_ke')?.faan).toBe(30);

    // P1-2: 12345556789m 234p 567p, ron on 5m -> 5m completes 55m pair, giving 清龍(暗 20)!
    const h2 = parseHandNotation('12345556789m 234567p');
    const r2 = scoreWinningHand({
      concealed: h2,
      declaredMelds: [],
      winningTile: 'wan-5',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(r2.items.find((i) => i.id === 'qing_long_an')?.faan).toBe(20);

    // P1-3: 全帶么 does NOT double-count 全帶1, while 全帶5 still scores 30!
    const h3 = parseHandNotation('111123m 111123p 11123s');
    const r3 = scoreWinningHand({
      concealed: h3,
      declaredMelds: [],
      winningTile: 'suo-1',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(r3.items.find((i) => i.id === 'quan_dai_yao')?.faan).toBe(40);
    expect(r3.items.find((i) => i.id === 'quan_dai_x')).toBeUndefined();

    const h4 = parseHandNotation('345555m 456555p 56755s');
    const r4 = scoreWinningHand({
      concealed: h4,
      declaredMelds: [],
      winningTile: 'suo-5',
      selfDraw: false,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      revealedFlowers: ['spring'],
    });
    expect(r4.items.find((i) => i.id === 'quan_dai_x')?.faan).toBe(30);
    expect(r4.items.find((i) => i.id === 'duan_yao_jiu')?.faan).toBe(5);
  });

  it('P1-4, P1-5, P1-6, P1-8, P1-9: kara-tenpai, dead waits, self-turn an_kong baseline, 天/地聽, special-shape 2nd-order', () => {
    // P1-4: Kara-tenpai (holding all 4 copies of its only wait 1m) -> NOT tenpai!
    const kara = parseHandNotation('1111m 234567p 234567s');
    const uKara = computeUkeire(kara, 0, countsFromIds(kara));
    expect(uKara.shanten).toBe(1);
    expect(uKara.improvingTiles.length).toBe(0);
    expect(uKara.distinctTypes).toBe(0);

    // P1-9 & P2: Dead wait has distinctTypes 0 and expectedFaan 0
    const deadTenpai = parseHandNotation('234567m 234567p 555s 9m');
    const visAll9m = countsFromIds([...deadTenpai, 'wan-9', 'wan-9', 'wan-9']);
    const uDead = computeUkeire(deadTenpai, 0, visAll9m);
    expect(uDead.totalRemaining).toBe(0);
    expect(uDead.distinctTypes).toBe(0);
    const estDead = estimateExpectedWinFaan(
      deadTenpai,
      {
        heroSeat: 0, seatWind: 0, roundWind: 'east', isDealer: false, dealerStreak: 0,
        concealed: deadTenpai, declaredMelds: [], revealedFlowers: [], declaredTing: false,
        opponents: [], laDebts: [], wallRemaining: 40, totalTableDiscards: 20, visibleCounts: visAll9m,
      },
      0,
      'standard',
      uDead.improvingTiles,
    );
    expect(estDead.expectedFaan).toBe(0);

    // P1-5: call-1 pass branch uses 17-tile best discard baseline (shanten 0, realistic EV > 40)
    const drills = getCuratedDrills(DEFAULT_RULES_CONFIG);
    const call1 = drills.find((d) => d.id === 'call-1')!;
    expect(call1.kind).toBe('call');
    if (call1.kind === 'call') {
      const passOpt = call1.solution.options.find((o) => o.option.kind === 'pass')!;
      const kongOpt = call1.solution.options.find((o) => o.option.kind === 'an_kong')!;
      expect(passOpt.shantenAfter).toBe(0);
      expect(passOpt.expectedFaanAfter).toBeGreaterThan(20);
      expect(kongOpt.netEv).toBeGreaterThan(passOpt.netEv);
    }

    // P1-6: 天/地聽 (+30) is recognized on turn 1 with 0 melds
    const tenpai16 = parseHandNotation('234567m 234567p 45s 88p');
    const vis16 = countsFromIds(tenpai16);
    const u16 = computeUkeire(tenpai16, 0, vis16);
    const tingRec = evaluateTingDecision(
      tenpai16,
      {
        heroSeat: 0, seatWind: 0, roundWind: 'east', isDealer: true, dealerStreak: 0,
        concealed: tenpai16, declaredMelds: [], revealedFlowers: [], declaredTing: false,
        opponents: [
          { seat: 1, name: '下家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
          { seat: 2, name: '對家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
          { seat: 3, name: '上家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
        ],
        laDebts: [], wallRemaining: 74, totalTableDiscards: 0, visibleCounts: vis16,
      },
      u16.improvingTiles,
      [],
    );
    expect(tingRec.shouldTing).toBe(true);
    expect(tingRec.reasonZh).toContain('天/地聽');
    expect(tingRec.avgFaanWithTing - tingRec.avgFaanSilent).toBeGreaterThan(40);

    // P1-8: computeSecondOrderQuality returns > 0 for 1-shanten ligu hand
    const ligu1sh = parseHandNotation('114477m 2288p 333s 159s');
    const visLigu = countsFromIds(ligu1sh);
    const uLigu1 = computeUkeire(ligu1sh, 0, visLigu);
    expect(uLigu1.bestShape).toBe('ligu');
    expect(uLigu1.shanten).toBe(1);
    expect(computeSecondOrderQuality(ligu1sh, 0, visLigu, uLigu1)).toBeGreaterThan(0);
  });

  it('P2: curated def-2 folds/pivots away from tong, random drills maintain dealer/wind invariants, and bots cut La at 3+ streak', () => {
    const drills = getCuratedDrills(DEFAULT_RULES_CONFIG);
    const def2 = drills.find((d) => d.id === 'def-2')!;
    expect(def2.kind).toBe('discard');
    if (def2.kind === 'discard') {
      expect(def2.solution.stance).not.toBe('all_in_attack');
      expect(['tong-4', 'tong-5']).not.toContain(def2.solution.bestDiscard.tile);
    }

    // Verify 50 random drills across all categories have exactly 1 dealer matching seatWind
    for (let s = 1; s <= 50; s++) {
      const cat = (['efficiency', 'defense', 'call_ting'] as const)[s % 3]!;
      const d = generateRandomDrill(cat, DEFAULT_RULES_CONFIG, 10000 + s * 131);
      expect(d.context.isDealer).toBe(d.context.seatWind === 0);
      const totalDealers = (d.context.isDealer ? 1 : 0) + d.context.opponents.filter((o) => o.isDealer).length;
      expect(totalDealers).toBe(1);
    }

    // Bot 三口斬拉 settles bot debt at streak >= 3 and preserves zero-sum
    const prev = createNewHand({ seed: 51 });
    prev.laDebts = [{ debtor: 1, creditor: 0, amount: 60, streakCount: 3 }];
    prev.handOver = { outcome: 'win', winner: 0, discarder: 1, transfers: [], laEvents: [], dealerKept: true };
    const next = createNewHand({ prevState: prev, seed: 52 });
    expect(next.laDebts.length).toBe(0);
    expect(next.players[0].score).toBe(60);
    expect(next.players[1].score).toBe(-60);
    expect(next.players.reduce((s, p) => s + p.score, 0)).toBe(0);
  });

  it('recommends ponging round-wind East on slow hand instead of chasing 4-shanten 十六不搭', () => {
    // Exact screenshot scenario: 49m 15679p 15568s 1156z (standard 5-shanten, 十六不搭 4-shanten / 20 tiles)
    // Round wind = east (正圈東 +2番), Seat wind = north (3), wallRemaining = 71
    const hand16 = parseHandNotation('49m 15679p 15568s 1156z');
    const vis = countsFromIds([...hand16, 'east', 'suo-1', 'tong-2']);
    const report = analyzeCallOptions(
      {
        heroSeat: 0,
        seatWind: 3,
        roundWind: 'east',
        isDealer: false,
        dealerStreak: 0,
        concealed: hand16,
        declaredMelds: [],
        revealedFlowers: [],
        declaredTing: false,
        opponents: [
          { seat: 1, name: '下家', melds: [], discards: ['tong-2'], declaredTing: false, tingDiscardIndex: -1, flowerCount: 4, isDealer: true, dealerStreak: 0 },
          { seat: 2, name: '對家', melds: [], discards: ['suo-1'], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
          { seat: 3, name: '上家', melds: [], discards: ['east'], declaredTing: false, tingDiscardIndex: -1, flowerCount: 2, isDealer: false, dealerStreak: 0 },
        ],
        laDebts: [],
        wallRemaining: 71,
        totalTableDiscards: 3,
        visibleCounts: vis,
        config: DEFAULT_RULES_CONFIG,
        botStyle: 'balanced',
      },
      [
        { kind: 'pass', labelZh: '過水', tile: 'east' },
        { kind: 'pung', labelZh: '碰 東', tile: 'east' },
      ],
    );
    expect(report.bestOption.option.kind).toBe('pung');
    const passOpt = report.options.find((o) => o.option.kind === 'pass')!;
    expect(passOpt.bestShapeAfter).toBe('shiliubuda');
    expect(report.bestOption.netEv).toBeGreaterThan(passOpt.netEv + 1.5);
  });

  it('never recommends breaking Tenpai (cutting 3m from 34m) when cutting 7s reaches Tenpai AND keeps identical 對對胡 pivot', () => {
    // Exact screenshot scenario: open pungs 中/8m/9s + concealed 34m 888p 117s, wallRemaining = 49
    const hand = parseHandNotation('34m 888p 117s');
    const melds: Meld[] = [
      { kind: 'pung', tiles: ['red', 'red', 'red'], open: true },
      { kind: 'pung', tiles: ['wan-8', 'wan-8', 'wan-8'], open: true },
      { kind: 'pung', tiles: ['suo-9', 'suo-9', 'suo-9'], open: true },
    ];
    const vis = countsFromIds([...hand, ...melds.flatMap((m) => m.tiles)]);
    const rep = analyzeDiscardOptions({
      heroSeat: 0,
      seatWind: 0,
      roundWind: 'east',
      isDealer: false,
      dealerStreak: 0,
      concealed: hand,
      declaredMelds: melds,
      revealedFlowers: [],
      declaredTing: false,
      opponents: [
        { seat: 1, name: '下家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
        { seat: 2, name: '對家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
        { seat: 3, name: '上家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
      ],
      laDebts: [],
      wallRemaining: 49,
      totalTableDiscards: 28,
      visibleCounts: vis,
    });
    expect(rep.bestDiscard.tile).toBe('suo-7');
    expect(rep.bestDiscard.shanten).toBe(0);
    const wan3 = rep.candidates.find((c) => c.tile === 'wan-3')!;
    expect(rep.bestDiscard.netEv).toBeGreaterThan(wan3.netEv + 5);
  });

  it('per-tile Furiten (HK-TW): blocks Ron & self-draw on previously discarded tile (3p) while keeping other waits (6p) legal', () => {
    // Hold 4p 5p waiting on 3p and 6p; previously discarded 3p (NOT 6p)
    const s1 = createNewHand({ seed: 60 });
    s1.activeSeat = 2;
    s1.phase = 'await_discard';
    s1.players[0].melds = [];
    s1.players[0].concealed = parseHandNotation('45p 123m 456m 789s 123s 88m');
    s1.players[0].discardHistory = ['tong-3'];
    s1.players[2].melds = [];
    s1.players[2].concealed = parseHandNotation('36p 13579m 2468s 123456z').slice(0, 17);
    s1.players[1].concealed = parseHandNotation('13579m 2468p 1357s 123z');
    s1.players[3].concealed = parseHandNotation('13579m 2468p 1357s 234z');

    // 1. Opponent discards 3p -> Seat 0 CANNOT Ron 3p!
    const after3p = executeDiscard(s1, 2, 'tong-3', false);
    expect(after3p.pendingClaim?.canHu ?? false).toBe(false);

    // 2. Opponent discards 6p -> Seat 0 CAN still Ron 6p!
    const after6p = executeDiscard(s1, 2, 'tong-6', false);
    expect(after6p.phase).toBe('await_claim');
    expect(after6p.pendingClaim?.canHu).toBe(true);

    // 3. Self-draw 3p -> blocked; Self-draw 6p -> legal!
    const s2 = createNewHand({ seed: 61 });
    s2.activeSeat = 0;
    s2.phase = 'await_discard';
    s2.lastDrawSource = 'wall';
    s2.lastDrawnTile = 'tong-3';
    s2.players[0].melds = [];
    s2.players[0].concealed = parseHandNotation('345p 123m 456m 789s 123s 88m');
    s2.players[0].discardHistory = ['tong-3'];
    expect(canSeatSelfDrawHu(s2, 0)).toBe(false);
    expect(isSeatSelfDrawFuriten(s2, 0)).toBe(true);
    expect(executeSelfDrawHu(s2, 0)).toBe(s2);

    s2.lastDrawnTile = 'tong-6';
    s2.players[0].concealed = parseHandNotation('456p 123m 456m 789s 123s 88m');
    expect(canSeatSelfDrawHu(s2, 0)).toBe(true);
    expect(isSeatSelfDrawFuriten(s2, 0)).toBe(false);

    // 4. getTingDiscardCandidates allows Ting if 6p is still winnable, blocks Ting if BOTH 3p and 6p were discarded
    const s3 = createNewHand({ seed: 62 });
    s3.activeSeat = 0;
    s3.phase = 'await_discard';
    s3.players[0].melds = [];
    s3.players[0].concealed = parseHandNotation('45p 123m 456m 789s 123s 88m 9s');
    s3.players[0].discardHistory = ['tong-3'];
    expect(getTingDiscardCandidates(s3, 0)).toContain('suo-9');
    s3.players[0].discardHistory = ['tong-3', 'tong-6'];
    expect(getTingDiscardCandidates(s3, 0)).not.toContain('suo-9');

    // 5. Coach counts ONLY non-discarded wait (6p) in ukeireCount, and flags 100%-discarded wait as 振聽(不可胡)
    const handCoach = parseHandNotation('45p 123m 456m 789s 123s 88m 9s');
    const visCoach = countsFromIds([...handCoach, 'tong-3']);
    const repPartial = analyzeDiscardOptions({
      heroSeat: 0, seatWind: 0, roundWind: 'east', isDealer: false, dealerStreak: 0,
      concealed: handCoach, declaredMelds: [], revealedFlowers: [],
      heroDiscards: ['tong-3'],
      declaredTing: false,
      opponents: [
        { seat: 1, name: '下家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
        { seat: 2, name: '對家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
        { seat: 3, name: '上家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
      ],
      laDebts: [], wallRemaining: 40, totalTableDiscards: 18, visibleCounts: visCoach,
    });
    const suo9Partial = repPartial.candidates.find((c) => c.tile === 'suo-9')!;
    expect(suo9Partial.ukeireTiles.map((u) => u.tile)).toEqual(['tong-6']);
    expect(suo9Partial.ukeireCount).toBe(4);
    expect(suo9Partial.tags).toContain('部分曾打禁胡');
  });

  it('tile swap rule: dice roll 1-3=>3 and 4/5/6=>4/5/6, 1st swap mandatory, 2nd decided by 莊家, exact tile conservation', () => {
    const swapCfg = { ...DEFAULT_RULES_CONFIG, enableTileSwap: true };

    // Verify dice mapping across 30 seeds
    const observedCounts = new Set<number>();
    for (let s = 1; s <= 30; s++) {
      const st = createNewHand({ config: swapCfg, seed: 2000 + s * 17 });
      expect(st.phase).toBe('await_swap');
      expect(st.swapState?.round).toBe(1);
      expect(st.swapState?.step).toBe('selecting');
      const roll = st.swapState!.diceRoll;
      const expectedCount = roll <= 3 ? 3 : roll;
      expect(st.swapState!.swapCount).toBe(expectedCount);
      observedCounts.add(expectedCount);
      // Every seat starts with 16 tiles (dealer hasn't drawn 17th yet!)
      for (const pl of st.players) expect(pl.concealed.length).toBe(16);
    }
    expect(observedCounts.has(3)).toBe(true);
    expect(observedCounts.has(4) || observedCounts.has(5) || observedCounts.has(6)).toBe(true);

    // Hand 1: human (seat 0) IS 莊家!
    const h1 = createNewHand({ config: swapCfg, seed: 7777 });
    expect(h1.dealerSeat).toBe(0);
    // 1st swap is MANDATORY -> finishSwapPhase is a no-op during selecting!
    expect(finishSwapPhase(h1)).toBe(h1);

    // Record exact multiset of all 64 tiles across the 4 seats before swap
    const multisetBefore = countsFromIds(h1.players.flatMap((p) => p.concealed));

    // Execute Round 1 swap
    const indices1 = Array.from({ length: h1.swapState!.swapCount }, (_, i) => i);
    const afterR1 = executeTileSwap(h1, indices1);
    expect(afterR1.phase).toBe('await_swap');
    expect(afterR1.swapState?.step).toBe('between_swaps');
    expect(afterR1.swapState?.history.length).toBe(1);
    for (const pl of afterR1.players) expect(pl.concealed.length).toBe(16);
    // Exact 64-tile multiset conserved!
    expect(Array.from(countsFromIds(afterR1.players.flatMap((p) => p.concealed)))).toEqual(Array.from(multisetBefore));

    // Branch A: 莊家 declines Swap 2 -> starts play immediately, dealer draws 17th tile!
    const startedAfter1 = finishSwapPhase(afterR1);
    expect(startedAfter1.phase).toBe('await_discard');
    expect(startedAfter1.activeSeat).toBe(0);
    expect(startedAfter1.players[0].concealed.length).toBe(17);
    expect(startedAfter1.lastDrawSource).toBe('deal');

    // Branch B: 莊家 chooses Swap 2 -> rolls round 2, executes swap 2, then automatically starts play (max 2 swaps)!
    const r2Select = startNextSwapRound(afterR1);
    expect(r2Select.phase).toBe('await_swap');
    expect(r2Select.swapState?.round).toBe(2);
    expect(r2Select.swapState?.step).toBe('selecting');
    const indices2 = Array.from({ length: r2Select.swapState!.swapCount }, (_, i) => i);
    const afterR2 = executeTileSwap(r2Select, indices2);
    expect(afterR2.phase).toBe('await_discard');
    expect(afterR2.swapState).toBeNull();
    expect(afterR2.players[0].concealed.length).toBe(17);

    // Hand with Bot 莊家 (dealerSeat = 1): after Round 1, bot dealer automatically decides (never stalls in 'between_swaps')!
    const prevEnded = createNewHand({ config: swapCfg, seed: 8888 });
    prevEnded.handOver = { outcome: 'win', winner: 1, discarder: 0, transfers: [], laEvents: [], dealerKept: false };
    const botDealerHand = createNewHand({ prevState: prevEnded, config: swapCfg, seed: 8889 });
    expect(botDealerHand.dealerSeat).toBe(1);
    const botR1Idx = Array.from({ length: botDealerHand.swapState!.swapCount }, (_, i) => i);
    const afterBotR1 = executeTileSwap(botDealerHand, botR1Idx);
    expect(afterBotR1.swapState?.step).not.toBe('between_swaps');
    if (afterBotR1.phase === 'await_swap') {
      expect(afterBotR1.swapState?.round).toBe(2);
    } else {
      expect(afterBotR1.phase).toBe('await_discard');
      expect(afterBotR1.activeSeat).toBe(1);
      expect(afterBotR1.players[1].concealed.length).toBe(17);
    }

    // Realistic swap AI: on a normal hand (7 wan + finished 456p meld + 34s taatsu + isolated junk),
    // keeps finished 面子/搭子 and spreads swapped tiles safely (<=2 per suit) instead of forcing a flush!
    const normalHand = parseHandNotation('1235679m 1456p 1349s 2z');
    const recNormal = recommendSwapTiles({
      concealed16: normalHand,
      swapCount: 4,
      seatWind: 0,
      roundWind: 'east',
      revealedFlowers: [],
    });
    expect(recNormal.strategyLabelZh).not.toContain('清一色');
    expect(recNormal.strategyLabelZh).not.toContain('混一色');
    expect(recNormal.tiles).not.toContain('tong-5'); // keeps completed 456p meld!
    expect(recNormal.tiles).toContain('south'); // swaps isolated guest wind!

    // On a genuine monster flush (11 wan + 5 off-suit), DOES commit to 萬子清一色路線!
    const monsterFlush = parseHandNotation('12345678922m 19p 19s 2z');
    const recFlush = recommendSwapTiles({
      concealed16: monsterFlush,
      swapCount: 5,
      seatWind: 0,
      roundWind: 'east',
      revealedFlowers: [],
    });
    expect(recFlush.strategyLabelZh).toContain('萬子清一色');
    expect(recFlush.tiles.every((t) => !t.startsWith('wan-'))).toBe(true);

    // Second-swap advisor: 1-shanten => do NOT swap again; 4-shanten junk => swap again!
    const fastHand = parseHandNotation('123456789m 23p 56s 88p 1z');
    const advFast = evaluateSecondSwapDecision({
      concealed16: fastHand, seatWind: 0, roundWind: 'east', revealedFlowers: [],
    });
    expect(advFast.shouldSwapAgain).toBe(false);

    const slowHand = parseHandNotation('12468m 1357p 2468s 123z');
    const advSlow = evaluateSecondSwapDecision({
      concealed16: slowHand, seatWind: 0, roundWind: 'east', revealedFlowers: [],
    });
    expect(advSlow.shouldSwapAgain).toBe(true);

    // 帶么 swap route: strong terminal/honor skeleton swaps away 4/5/6 middle tiles to catch incoming 1/9/honors
    const daiYaoHand = parseHandNotation('12399m 789p 11s 556z 5m 5p 4s');
    const recDaiYao = recommendSwapTiles({
      concealed16: daiYaoHand,
      swapCount: 3,
      seatWind: 0,
      roundWind: 'east',
      revealedFlowers: [],
    });
    expect(recDaiYao.strategyLabelZh).toContain('帶么');
    expect(recDaiYao.tiles.sort()).toEqual(['suo-4', 'tong-5', 'wan-5']);

    // 6-tile swap on a normal mixed hand: protects melds/pair (234m, 789p, 22s) AND keeps prime center floaters (4p, 5s)
    // over 6 dead isolated terminals/honors (9m, 1p, 東, 南, 西, 北) instead of throwing away 4p/5s!
    const mixedHand = parseHandNotation('234m 789p 22s 9m 14p 5s 1234z');
    const recMixed = recommendSwapTiles({
      concealed16: mixedHand,
      swapCount: 6,
      seatWind: 1,
      roundWind: 'east',
      revealedFlowers: ['plum'],
    });
    expect(recMixed.tiles).not.toContain('wan-3');
    expect(recMixed.tiles).not.toContain('tong-8');
    expect(recMixed.tiles).not.toContain('suo-2');
    expect(recMixed.tiles).not.toContain('tong-4');
    expect(recMixed.tiles).not.toContain('suo-5');
    expect(recMixed.tiles.sort()).toEqual(['east', 'north', 'south', 'tong-1', 'wan-9', 'west']);

    // Fast attacking hand (screenshot case: 112346m 3455789p 78s 4z, swap 5):
    // NEVER breaks completed 789p / 345p / 123m melds or 78s ryanmen! Picks North, 5p, 1m, 4m, 6m!
    const fastAttackHand = parseHandNotation('112346m 3455789p 78s 4z');
    const recFastAttack = recommendSwapTiles({
      concealed16: fastAttackHand,
      swapCount: 5,
      seatWind: 3,
      roundWind: 'east',
      revealedFlowers: ['chrysanthemum'],
    });
    expect(recFastAttack.tiles).not.toContain('tong-9');
    expect(recFastAttack.tiles).not.toContain('suo-8');
    expect(recFastAttack.tiles.sort()).toEqual(['north', 'tong-5', 'wan-1', 'wan-4', 'wan-6']);

    // Ryanmen + 899p preservation (screenshot case: 369m 23899p 24589s 245z, swap 5):
    // NEVER breaks 45s ryanmen into 24s kanchan or strips 8p from 899p while keeping isolated 中!
    // Must swap dead 9m, 2s, 南, 北, 中 and keep 3m, 6m, 23p, 899p, 45s, 89s!
    const ryanmenPreserveHand = parseHandNotation('369m 23899p 24589s 245z');
    const recRyanmenPreserve = recommendSwapTiles({
      concealed16: ryanmenPreserveHand,
      swapCount: 5,
      seatWind: 0,
      roundWind: 'east',
      revealedFlowers: ['summer'],
    });
    expect(recRyanmenPreserve.tiles).not.toContain('suo-5');
    expect(recRyanmenPreserve.tiles).not.toContain('tong-8');
    expect(recRyanmenPreserve.tiles.sort()).toEqual(['north', 'red', 'south', 'suo-2', 'wan-9']);
  });

  it('fresh-tile 3-in-a-row follow penalty (跟打/圍打): 4th fails => 4th pays 5 each; 4th follows => 1st pays 5 each; non-fresh ignored', () => {
    const cfg = { ...DEFAULT_RULES_CONFIG, enableTileSwap: false, enableInstantCash: true };

    // Case 1: Seat 3, 0, 1 play fresh 發 (green); Seat 2 CANNOT follow (plays suo-9) -> Seat 2 pays 5 to each (-15, others +5)
    const s1 = createNewHand({ config: cfg, seed: 910 });
    s1.activeSeat = 3;
    s1.phase = 'await_discard';
    s1.players[3].concealed = parseHandNotation('6z 13579m 2468p 1357s 12z').slice(0, 17);
    s1.players[0].concealed = parseHandNotation('6z 13579m 2468p 1357s 2z');
    s1.players[1].concealed = parseHandNotation('6z 13579m 2468p 1357s 3z');
    s1.players[2].concealed = parseHandNotation('9s 13579m 2468p 135s 45z');
    s1.wall = [
      { uid: 'east#1', id: 'east' },
      { uid: 'south#2', id: 'south' },
      { uid: 'west#3', id: 'west' },
      { uid: 'north#4', id: 'north' },
    ];
    let st = executeDiscard(s1, 3, 'green', false); // 1st: seat 3
    expect(st.freshDiscardStreak?.count).toBe(1);
    st = executeDiscard(st, 0, 'green', false); // 2nd: seat 0
    expect(st.freshDiscardStreak?.count).toBe(2);
    st = executeDiscard(st, 1, 'green', false); // 3rd: seat 1
    expect(st.freshDiscardStreak?.count).toBe(3);
    st = executeDiscard(st, 2, 'suo-9', false); // 4th: seat 2 fails to follow!
    expect(st.players[2].score).toBe(-15);
    expect(st.players[3].score).toBe(5);
    expect(st.players[0].score).toBe(5);
    expect(st.players[1].score).toBe(5);

    // Case 2: Seat 2 DOES follow with the 4th 發 -> 1st player (Seat 3) pays 5 to each (-15, others +5)!
    const s2 = createNewHand({ config: cfg, seed: 911 });
    s2.activeSeat = 3;
    s2.phase = 'await_discard';
    s2.players[3].concealed = parseHandNotation('6z 13579m 2468p 1357s 12z').slice(0, 17);
    s2.players[0].concealed = parseHandNotation('6z 13579m 2468p 1357s 2z');
    s2.players[1].concealed = parseHandNotation('6z 13579m 2468p 1357s 3z');
    s2.players[2].concealed = parseHandNotation('6z 13579m 2468p 1357s 4z');
    s2.wall = [
      { uid: 'east#1', id: 'east' },
      { uid: 'south#2', id: 'south' },
      { uid: 'west#3', id: 'west' },
      { uid: 'north#4', id: 'north' },
    ];
    let st2 = executeDiscard(s2, 3, 'green', false);
    st2 = executeDiscard(st2, 0, 'green', false);
    st2 = executeDiscard(st2, 1, 'green', false);
    st2 = executeDiscard(st2, 2, 'green', false); // 4th follows!
    expect(st2.players[3].score).toBe(-15);
    expect(st2.players[0].score).toBe(5);
    expect(st2.players[1].score).toBe(5);
    expect(st2.players[2].score).toBe(5);

    // Case 3: Non-fresh tile (green was ALREADY discarded earlier) -> does NOT trigger streak or penalty!
    const s3 = createNewHand({ config: cfg, seed: 912 });
    s3.activeSeat = 3;
    s3.phase = 'await_discard';
    s3.players[1].discardHistory = ['green']; // NOT fresh!
    s3.players[3].concealed = parseHandNotation('6z 13579m 2468p 1357s 12z').slice(0, 17);
    s3.players[0].concealed = parseHandNotation('6z 13579m 2468p 1357s 2z');
    s3.players[1].concealed = parseHandNotation('6z 13579m 2468p 1357s 3z');
    s3.players[2].concealed = parseHandNotation('9s 13579m 2468p 135s 45z');
    s3.wall = [
      { uid: 'east#1', id: 'east' },
      { uid: 'south#2', id: 'south' },
      { uid: 'west#3', id: 'west' },
      { uid: 'north#4', id: 'north' },
    ];
    let st3 = executeDiscard(s3, 3, 'green', false);
    expect(st3.freshDiscardStreak).toBeNull();
    st3 = executeDiscard(st3, 0, 'green', false);
    st3 = executeDiscard(st3, 1, 'green', false);
    st3 = executeDiscard(st3, 2, 'suo-9', false);
    expect(st3.players.every((p) => p.score === 0)).toBe(true);
  });
});
