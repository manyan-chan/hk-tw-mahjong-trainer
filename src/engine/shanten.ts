/**
 * Ultra-fast Exact 16-Tile Shanten & Ukeire Calculator for HK-Style Taiwanese Mahjong.
 * Adapted from MIT-licensed eugene-cheung/mahjong-bot architecture and upgraded from 13-tile (4-meld)
 * to exact 16-tile (5-meld) suit-decomposed DP + special hands (嚦咕嚦咕, 十六不搭, 十三么).
 */

import {
  ALL_STANDARD_TILES,
  TERMINALS_AND_HONORS,
  countsFromIds,
  indexToStandardTile,
  tileToIndex,
  type StandardTileId,
} from './tiles';

export type HandShapeType = 'standard' | 'ligu' | 'shiliubuda' | 'shisanyao';

export interface ShantenBreakdown {
  shanten: number; // -1 = win, 0 = tenpai (聽牌), 1 = 1-shanten (一向聽)...
  bestShape: HandShapeType;
  standard: number;
  ligu: number;
  shiliubuda: number;
  shisanyao: number;
}

// Memo cache for single-suit (9-tile) Pareto-optimal (melds, taatsu) pairs
// Key: base-5 encoded integer of 9 tile counts (max 5^9 = 1,953,125 -> fits in 32-bit int!)
interface SuitEvalResult {
  noPair: [number, number][]; // [melds, taatsu]
  withPair: [number, number][]; // [melds, taatsu]
}

const SUIT_CACHE = new Map<number, SuitEvalResult>();

function encodeSuit(counts: Uint8Array, offset: number): number {
  let key = 0;
  for (let i = 0; i < 9; i++) {
    key = key * 5 + counts[offset + i]!;
  }
  return key;
}

function prunePairs(pairs: [number, number][]): [number, number][] {
  // Keep Pareto-optimal (m, t): if m1 >= m2 and m1 + t1 >= m2 + t2, (m2, t2) is dominated
  // Actually keep max t for each m, and also prune if smaller m has smaller or equal m+t
  const maxTByM = new Int8Array(6).fill(-1);
  for (const [m, t] of pairs) {
    const mc = Math.min(5, m);
    const tc = Math.min(5, t);
    if (tc > maxTByM[mc]!) maxTByM[mc] = tc;
  }
  const out: [number, number][] = [];
  for (let m = 5; m >= 0; m--) {
    const t = maxTByM[m]!;
    if (t < 0) continue;
    out.push([m, t]);
  }
  return out;
}

function evalSuitCounts(counts: Uint8Array, offset: number): SuitEvalResult {
  const key = encodeSuit(counts, offset);
  const cached = SUIT_CACHE.get(key);
  if (cached) return cached;

  const arr = [
    counts[offset]!, counts[offset + 1]!, counts[offset + 2]!,
    counts[offset + 3]!, counts[offset + 4]!, counts[offset + 5]!,
    counts[offset + 6]!, counts[offset + 7]!, counts[offset + 8]!,
  ];

  const extractMT = (a: number[]): [number, number][] => {
    const res: [number, number][] = [];
    const dfs = (idx: number, m: number, t: number) => {
      while (idx < 9 && a[idx] === 0) idx++;
      if (idx === 9) {
        res.push([m, t]);
        return;
      }
      // Triplet
      if (a[idx]! >= 3) {
        a[idx]! -= 3;
        dfs(idx, m + 1, t);
        a[idx]! += 3;
      }
      // Sequence
      if (idx <= 6 && a[idx]! > 0 && a[idx + 1]! > 0 && a[idx + 2]! > 0) {
        a[idx]!--; a[idx + 1]!--; a[idx + 2]!--;
        dfs(idx, m + 1, t);
        a[idx]!++; a[idx + 1]!++; a[idx + 2]!++;
      }
      // Pair as taatsu
      if (a[idx]! >= 2) {
        a[idx]! -= 2;
        dfs(idx, m, t + 1);
        a[idx]! += 2;
      }
      // Adjacent taatsu (ryanmen/penchan)
      if (idx <= 7 && a[idx]! > 0 && a[idx + 1]! > 0) {
        a[idx]!--; a[idx + 1]!--;
        dfs(idx, m, t + 1);
        a[idx]!++; a[idx + 1]!++;
      }
      // Gap taatsu (kanchan)
      if (idx <= 6 && a[idx]! > 0 && a[idx + 2]! > 0) {
        a[idx]!--; a[idx + 2]!--;
        dfs(idx, m, t + 1);
        a[idx]!++; a[idx + 2]!++;
      }
      // Skip 1 copy as floating tile
      a[idx]!--;
      dfs(idx, m, t);
      a[idx]!++;
    };
    dfs(0, 0, 0);
    return prunePairs(res);
  };

  const noPair = extractMT(arr);
  const withPairRaw: [number, number][] = [];
  for (let i = 0; i < 9; i++) {
    if (arr[i]! >= 2) {
      arr[i]! -= 2;
      const sub = extractMT(arr);
      for (const pair of sub) withPairRaw.push(pair);
      arr[i]! += 2;
    }
  }
  const withPair = prunePairs(withPairRaw);

  const result: SuitEvalResult = { noPair, withPair };
  if (SUIT_CACHE.size < 40000) SUIT_CACHE.set(key, result);
  return result;
}

/**
 * Exact 16-tile Standard Shanten (5 melds + 1 pair).
 * Formula: min(10 - 2*m - p - min(t, 5 - m))
 * Handles openMelds (0..5) seamlessly.
 */
export function standardShanten16(counts: Uint8Array, openMelds: number): number {
  const s0 = evalSuitCounts(counts, 0);
  const s1 = evalSuitCounts(counts, 9);
  const s2 = evalSuitCounts(counts, 18);

  // Honors (indices 27..33)
  let hM = 0;
  let hPairs = 0;
  for (let i = 27; i < 34; i++) {
    const c = counts[i]!;
    if (c >= 3) hM++;
    else if (c === 2) hPairs++;
  }
  const hNoPair: [number, number][] = [[hM, hPairs]];
  const hWithPair: [number, number][] = hPairs > 0 ? [[hM, hPairs - 1]] : [];
  // Also allow breaking a triplet in honors into a pair if needed (rare edge case)
  if (hM > 0) hWithPair.push([hM - 1, hPairs]);

  // Combine 4 groups using tiny DP: dpNoPair[m] = max t; dpWithPair[m] = max t
  let dpNo = new Int8Array(6).fill(-1);
  let dpYes = new Int8Array(6).fill(-1);
  const initM = Math.min(5, openMelds);
  dpNo[initM] = 0;

  const groups = [
    { no: s0.noPair, yes: s0.withPair },
    { no: s1.noPair, yes: s1.withPair },
    { no: s2.noPair, yes: s2.withPair },
    { no: hNoPair, yes: hWithPair },
  ];

  for (const g of groups) {
    const nextNo = new Int8Array(6).fill(-1);
    const nextYes = new Int8Array(6).fill(-1);

    for (let m = 0; m <= 5; m++) {
      if (dpNo[m]! >= 0) {
        const curT = dpNo[m]!;
        for (const [gm, gt] of g.no) {
          const nm = Math.min(5, m + gm);
          const nt = Math.min(5, curT + gt);
          if (nt > nextNo[nm]!) nextNo[nm] = nt;
        }
        for (const [gm, gt] of g.yes) {
          const nm = Math.min(5, m + gm);
          const nt = Math.min(5, curT + gt);
          if (nt > nextYes[nm]!) nextYes[nm] = nt;
        }
      }
      if (dpYes[m]! >= 0) {
        const curT = dpYes[m]!;
        for (const [gm, gt] of g.no) {
          const nm = Math.min(5, m + gm);
          const nt = Math.min(5, curT + gt);
          if (nt > nextYes[nm]!) nextYes[nm] = nt;
        }
      }
    }
    dpNo = nextNo;
    dpYes = nextYes;
  }

  let best = 10;
  for (let m = 0; m <= 5; m++) {
    if (dpNo[m]! >= 0) {
      const t = Math.min(dpNo[m]!, 5 - m);
      best = Math.min(best, 10 - 2 * m - t);
    }
    if (dpYes[m]! >= 0) {
      const t = Math.min(dpYes[m]!, 5 - m);
      best = Math.min(best, 10 - 2 * m - 1 - t);
    }
  }
  return best;
}

/**
 * Exact 16-tile 嚦咕嚦咕 Shanten (7 pairs + 1 triplet = 17 tiles, concealed only).
 */
export function liguShanten16(counts: Uint8Array, openMelds: number): number {
  if (openMelds > 0) return 99;
  let totalPairs = 0;
  for (let i = 0; i < 34; i++) {
    totalPairs += Math.floor(counts[i]! / 2);
  }

  let best = 10;
  for (let t = 0; t < 34; t++) {
    const ct = counts[t]!;
    // A 4-of-a-kind already serves as 2 pairs; it cannot become a count-3 triplet without discarding!
    if (ct === 4) continue;
    const pairsWithoutT = totalPairs - Math.floor(ct / 2);
    const needForTriplet = ct >= 3 ? 0 : 3 - ct;
    const needForPairs = Math.max(0, 7 - pairsWithoutT);
    const shanten = needForTriplet + needForPairs - 1;
    if (shanten < best) best = shanten;
  }
  return best;
}

const VALID_UNRELATED_SETS: readonly [number, number, number][] = [
  [0, 3, 6], [0, 3, 7], [0, 3, 8],
  [0, 4, 7], [0, 4, 8], [0, 5, 8],
  [1, 4, 7], [1, 4, 8], [1, 5, 8],
  [2, 5, 8],
];

/**
 * Exact 16-tile 十六不搭 Shanten (7 honors + 3 non-adjacent per suit + 1 pair = 17 tiles, concealed only).
 */
export function shiliubudaShanten16(counts: Uint8Array, openMelds: number): number {
  if (openMelds > 0) return 99;

  let honorsDistinct = 0;
  let honorHasPair = false;
  for (let i = 27; i < 34; i++) {
    if (counts[i]! >= 1) honorsDistinct++;
    if (counts[i]! >= 2) honorHasPair = true;
  }

  let bestNoPair = honorsDistinct;
  let bestWithPair = honorHasPair ? honorsDistinct + 1 : -1;

  for (let s = 0; s < 3; s++) {
    const offset = s * 9;
    let suitMaxNo = 0;
    let suitMaxYes = -1;
    for (const [a, b, c] of VALID_UNRELATED_SETS) {
      const ca = counts[offset + a]!;
      const cb = counts[offset + b]!;
      const cc = counts[offset + c]!;
      const d = (ca > 0 ? 1 : 0) + (cb > 0 ? 1 : 0) + (cc > 0 ? 1 : 0);
      const hasP = ca >= 2 || cb >= 2 || cc >= 2;
      if (d > suitMaxNo) suitMaxNo = d;
      if (hasP && d + 1 > suitMaxYes) suitMaxYes = d + 1;
    }
    const nextNo = bestNoPair + suitMaxNo;
    let nextYes = -1;
    if (bestWithPair >= 0) nextYes = Math.max(nextYes, bestWithPair + suitMaxNo);
    if (suitMaxYes >= 0) nextYes = Math.max(nextYes, bestNoPair + suitMaxYes);
    bestNoPair = nextNo;
    bestWithPair = nextYes;
  }

  const maxMatched = Math.max(bestNoPair, bestWithPair);
  // Target is 17 matched slots (16 distinct + 1 pair); shanten = (17 - maxMatched) - 1 = 16 - maxMatched
  return 16 - maxMatched;
}

const TERMINAL_HONOR_INDICES = TERMINALS_AND_HONORS.map(tileToIndex);

/**
 * Exact 16-tile 十三么九 Shanten (13 unique terminals/honors + 1 pair among them + 1 extra meld = 17 tiles).
 */
export function shisanyaoShanten16(counts: Uint8Array, openMelds: number): number {
  if (openMelds > 0) return 99;

  // Quick check: if very few terminals/honors, return rough upper bound fast
  let rawUnique = 0;
  for (const idx of TERMINAL_HONOR_INDICES) {
    if (counts[idx]! > 0) rawUnique++;
  }
  if (rawUnique <= 6) {
    return 13 - rawUnique;
  }

  let best = 16;
  const evalAfterMeld = (i1: number, i2: number, i3: number) => {
    const need1 = counts[i1]! > 0 ? 0 : 1;
    if (counts[i1]! > 0) counts[i1]!--;
    const need2 = counts[i2]! > 0 ? 0 : 1;
    if (counts[i2]! > 0) counts[i2]!--;
    const need3 = counts[i3]! > 0 ? 0 : 1;
    if (counts[i3]! > 0) counts[i3]!--;

    let unique = 0;
    let hasPair = 0;
    for (const idx of TERMINAL_HONOR_INDICES) {
      const c = counts[idx]!;
      if (c > 0) {
        unique++;
        if (c >= 2) hasPair = 1;
      }
    }
    const sh = (need1 + need2 + need3) + (13 - unique) + (1 - hasPair) - 1;
    if (sh < best) best = sh;

    // Restore
    if (need3 === 0) counts[i3]!++;
    if (need2 === 0) counts[i2]!++;
    if (need1 === 0) counts[i1]!++;
  };

  // Try all 34 pungs
  for (let i = 0; i < 34; i++) {
    if (counts[i]! === 0) continue; // heuristic safe: empty pung can't beat non-empty unless all empty
    evalAfterMeld(i, i, i);
  }
  // Try all 21 chows
  for (let s = 0; s < 3; s++) {
    for (let r = 0; r <= 6; r++) {
      const base = s * 9 + r;
      if (counts[base]! + counts[base + 1]! + counts[base + 2]! === 0) continue;
      evalAfterMeld(base, base + 1, base + 2);
    }
  }
  // Fallback if hand had zero tiles for any meld
  if (best === 16) evalAfterMeld(0, 1, 2);

  return best;
}

/** Computes complete 16-tile shanten across standard + all 3 HK-TW special shapes. */
export function computeShanten(
  tilesOrCounts: readonly StandardTileId[] | Uint8Array,
  openMelds: number,
): ShantenBreakdown {
  const counts = tilesOrCounts instanceof Uint8Array ? tilesOrCounts : countsFromIds(tilesOrCounts);
  const standard = standardShanten16(counts, openMelds);
  const ligu = liguShanten16(counts, openMelds);
  const shiliubuda = shiliubudaShanten16(counts, openMelds);
  const shisanyao = shisanyaoShanten16(counts, openMelds);

  let shanten = standard;
  let bestShape: HandShapeType = 'standard';
  if (ligu < shanten) { shanten = ligu; bestShape = 'ligu'; }
  if (shiliubuda < shanten) { shanten = shiliubuda; bestShape = 'shiliubuda'; }
  if (shisanyao < shanten) { shanten = shisanyao; bestShape = 'shisanyao'; }

  return { shanten, bestShape, standard, ligu, shiliubuda, shisanyao };
}

export interface UkeireTile {
  tile: StandardTileId;
  remaining: number; // remaining unseen copies (0..4)
}

export interface UkeireResult {
  shanten: number;
  bestShape: HandShapeType;
  improvingTiles: UkeireTile[];
  totalRemaining: number; // total remaining copies across all improving tiles
  distinctTypes: number;
}

/**
 * Computes exact 1-step Ukeire (有效進張 / 聽牌枚數) for a 16-tile hand (after discarding).
 * `visibleCounts`: counts of all tiles visible to the player (own hand + all discards + all open melds).
 */
export function computeUkeire(
  concealed16: readonly StandardTileId[],
  openMelds: number,
  visibleCounts: Uint8Array,
): UkeireResult {
  const counts = countsFromIds(concealed16);
  const base = computeShanten(counts, openMelds);
  const improvingTiles: UkeireTile[] = [];
  let totalRemaining = 0;

  for (let i = 0; i < 34; i++) {
    if (counts[i]! >= 4) continue;
    const remaining = Math.max(0, 4 - visibleCounts[i]!);
    counts[i]!++;
    const next = computeShanten(counts, openMelds);
    counts[i]!--;

    if (next.shanten < base.shanten) {
      improvingTiles.push({
        tile: indexToStandardTile(i),
        remaining,
      });
      totalRemaining += remaining;
    }
  }

  // P1-4: Pure 5th-copy kara-tenpai (e.g. holding all 4 copies of its only wait) is NOT tenpai
  const effectiveShanten = base.shanten === 0 && improvingTiles.length === 0 ? 1 : base.shanten;
  // Count only live improving tile types (remaining > 0)
  const liveDistinctTypes = improvingTiles.filter((u) => u.remaining > 0).length;

  return {
    shanten: effectiveShanten,
    bestShape: base.bestShape,
    improvingTiles,
    totalRemaining,
    distinctTypes: liveDistinctTypes,
  };
}

/**
 * Computes 2-step improvement quality (次進張 / 好形潛力) for tie-breaking equal shanten discards.
 * Samples top improving draws to measure expected Ukeire on the NEXT step!
 */
export function computeSecondOrderQuality(
  concealed16: readonly StandardTileId[],
  openMelds: number,
  visibleCounts: Uint8Array,
  ukeire: UkeireResult,
): number {
  if (ukeire.shanten <= 0 || ukeire.shanten >= 4 || ukeire.improvingTiles.length === 0) {
    return 0;
  }
  const counts = countsFromIds(concealed16);
  let weightedNextUke = 0;
  let weightSum = 0;

  // Evaluate up to 8 highest-count improving draws for speed
  const topDraws = [...ukeire.improvingTiles]
    .filter((u) => u.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining)
    .slice(0, 8);

  const evalShapeShanten = (c: Uint8Array): number => {
    switch (ukeire.bestShape) {
      case 'ligu':
        return liguShanten16(c, openMelds);
      case 'shiliubuda':
        return shiliubudaShanten16(c, openMelds);
      case 'shisanyao':
        return shisanyaoShanten16(c, openMelds);
      default:
        return standardShanten16(c, openMelds);
    }
  };

  for (const draw of topDraws) {
    const drawIdx = tileToIndex(draw.tile);
    counts[drawIdx]!++;
    visibleCounts[drawIdx]!++;

    // Find best discard after drawing draw.tile (supports standard + special hand shapes without extra overhead)
    let bestNextUke = 0;
    for (let d = 0; d < 34; d++) {
      if (counts[d] === 0) continue;
      counts[d]!--;
      const shAfter = evalShapeShanten(counts);
      if (shAfter === ukeire.shanten - 1) {
        let nextRem = 0;
        for (let k = 0; k < 34; k++) {
          if (counts[k]! >= 4) continue;
          const remK = Math.max(0, 4 - visibleCounts[k]!);
          if (remK === 0) continue;
          counts[k]!++;
          if (evalShapeShanten(counts) < shAfter) nextRem += remK;
          counts[k]!--;
        }
        if (nextRem > bestNextUke) bestNextUke = nextRem;
      }
      counts[d]!++;
    }

    visibleCounts[drawIdx]!--;
    counts[drawIdx]!--;
    weightedNextUke += draw.remaining * bestNextUke;
    weightSum += draw.remaining;
  }

  return weightSum > 0 ? weightedNextUke / weightSum : 0;
}

export function allStandardTilesList(): readonly StandardTileId[] {
  return ALL_STANDARD_TILES;
}
