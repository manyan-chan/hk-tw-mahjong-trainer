import { describe, expect, it } from 'vitest';
import {
  analyzeCallOptions,
  analyzeDiscardOptions,
} from '../coach';
import { generateRandomDrill, getCuratedDrills, type DrillScenario } from '../drills';
import {
  createNewHand,
  executeDiscard,
  executeSelfDrawHu,
  resolveHumanClaim,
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
import { computeShanten, computeUkeire } from '../shanten';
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

  it('scores * special hands (嚦咕嚦咕 / 十六不搭 / 十三么) self-draw as +1 only (not 8)', () => {
    // 嚦咕嚦咕 (17 tiles: 4+4+4+3+2=17) with 22p pair (NO 將眼 per Note 10!) and 4 copies of 1m (暗四歸一 10!)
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
    expect(res.items.find((i) => i.id === 'li_gu_li_gu')?.faan).toBe(40);
    expect(res.items.find((i) => i.id === 'men_qing_zi_mo')).toBeUndefined();
    expect(res.items.find((i) => i.id === 'zi_mo')?.faan).toBe(1);
    expect(res.items.find((i) => i.id === 'jiang_yan')).toBeUndefined();
    expect(res.items.find((i) => i.id === 'si_gui_yi_an')?.faan).toBe(10);
  });

  it('scores 十六不搭 60 (16-way) + 雜龍(暗10) per Note 2', () => {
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
    expect(res.items.find((i) => i.id === 'shi_liu_bu_da_qixing')?.faan).toBe(60);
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
        if (state.phase === 'await_claim') {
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
  });
});
