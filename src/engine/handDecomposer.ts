/**
 * 16-Tile HK-Style Taiwanese Mahjong Hand Decomposition & Special Hand Detection.
 * Supports:
 * 1. Standard 5-meld + 1-pair hands (17 tiles including open melds)
 * 2. 嚦咕嚦咕 (Liku Liku): concealed 7 pairs + 1 triplet (or 4-of-a-kind split as 2 pairs) = 17 tiles
 * 3. 十六不搭 (16 Unrelated): concealed 7 honors + 3 mutually non-adjacent tiles per suit (gap >= 3) + 1 pair = 17 tiles
 * 4. 十三么九 (13 Orphans 16-tile): concealed 13 unique terminals/honors + 1 pair + 1 meld = 17 tiles
 */

import {
  ALL_STANDARD_TILES,
  TERMINALS_AND_HONORS,
  countsFromIds,
  indexToStandardTile,
  isSuitedTile,
  parseSuited,
  tileToIndex,
  type StandardTileId,
  type Suit,
} from './tiles';

export type MeldKind = 'chow' | 'pung' | 'ming_kong' | 'an_kong' | 'add_kong';

export interface Meld {
  kind: MeldKind;
  tiles: StandardTileId[];
  open: boolean; // false for concealed chow/pung/an_kong; true for called chow/pung/ming_kong/add_kong
  claimedTile?: StandardTileId;
  fromSeat?: number;
}

export interface StandardDecomposition {
  kind: 'standard';
  pair: StandardTileId;
  concealedMelds: Meld[]; // chows & pungs formed strictly from concealed tiles
  allMelds: Meld[]; // open/declared melds + concealedMelds (always length 5)
}

export interface LiguDecomposition {
  kind: 'ligu';
  tripletTile: StandardTileId;
  pairTiles: StandardTileId[]; // 7 pairs (may contain duplicates if 4-of-a-kind used as 2 pairs)
  fourOfAKinds: StandardTileId[]; // tiles appearing 4 times in hand (eligible for 暗四歸一)
}

export interface ShiliubudaDecomposition {
  kind: 'shiliubuda';
  pairTile: StandardTileId;
  distinctTiles: StandardTileId[]; // 16 distinct tiles
  isAllSevenHonors: boolean;
  isSixteenWayWait: boolean; // winning tile completes the pair (16-way wait before win)
  hasZaLong: boolean; // 147 / 258 / 369 distributed across 3 suits
  hasSanXiangFeng: boolean; // identical 3-number pattern in all 3 suits (e.g. 147 in wan/tong/suo)
}

export interface ShisanyaoDecomposition {
  kind: 'shisanyao';
  pairTile: StandardTileId;
  extraMeld: Meld; // the 3-tile sequence or triplet
  fourOfAKinds: StandardTileId[];
}

export type HandDecomposition =
  | StandardDecomposition
  | LiguDecomposition
  | ShiliubudaDecomposition
  | ShisanyaoDecomposition;

export function isKongMeld(m: Meld): boolean {
  return m.kind === 'ming_kong' || m.kind === 'an_kong' || m.kind === 'add_kong';
}

export function isTripletOrKong(m: Meld): boolean {
  return m.kind === 'pung' || isKongMeld(m);
}

/**
 * Enumerates all valid standard 5-meld + 1-pair decompositions for concealed tiles + declared melds.
 * Deduplicates canonical meld multisets for fast scoring.
 */
export function enumerateStandardDecompositions(
  concealed: readonly StandardTileId[],
  declaredMelds: readonly Meld[],
): StandardDecomposition[] {
  const needMelds = 5 - declaredMelds.length;
  if (needMelds < 0 || concealed.length !== needMelds * 3 + 2) return [];

  const counts = countsFromIds(concealed);
  const results: StandardDecomposition[] = [];
  const seenKeys = new Set<string>();

  for (let pIdx = 0; pIdx < 34; pIdx++) {
    if (counts[pIdx]! < 2) continue;
    counts[pIdx]! -= 2;
    const pairId = indexToStandardTile(pIdx);
    const partial: Meld[] = [];

    const dfs = (startIdx: number, rem: number) => {
      if (rem === 0) {
        const key =
          pairId +
          '|' +
          partial
            .map((m) => `${m.kind}:${m.tiles[0]}`)
            .sort()
            .join(',');
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          results.push({
            kind: 'standard',
            pair: pairId,
            concealedMelds: [...partial],
            allMelds: [...declaredMelds, ...partial],
          });
        }
        return;
      }

      let idx = startIdx;
      while (idx < 34 && counts[idx] === 0) idx++;
      if (idx >= 34) return;

      // Try triplet first
      if (counts[idx]! >= 3) {
        counts[idx]! -= 3;
        const t = indexToStandardTile(idx);
        partial.push({ kind: 'pung', tiles: [t, t, t], open: false });
        dfs(idx, rem - 1);
        partial.pop();
        counts[idx]! += 3;
      }

      // Try sequence (only for suited tiles rank 1..7)
      if (idx < 27 && idx % 9 <= 6 && counts[idx + 1]! > 0 && counts[idx + 2]! > 0) {
        counts[idx]!--;
        counts[idx + 1]!--;
        counts[idx + 2]!--;
        const a = indexToStandardTile(idx);
        const b = indexToStandardTile(idx + 1);
        const c = indexToStandardTile(idx + 2);
        partial.push({ kind: 'chow', tiles: [a, b, c], open: false });
        dfs(idx, rem - 1);
        partial.pop();
        counts[idx]!++;
        counts[idx + 1]!++;
        counts[idx + 2]!++;
      }
    };

    dfs(0, needMelds);
    counts[pIdx]! += 2;
  }

  return results;
}

/**
 * Checks 嚦咕嚦咕 (Liku Liku / 8 Pairs):
 * Concealed 17 tiles (no declared melds):
 * Exactly one tile has count 3 (or count 1? No: sum=17, each pair=2, plus 1 triplet=3 -> 14+3=17).
 * Note: 4 of a kind counts as 2 pairs (and yields 暗四歸一 per Note 10).
 */
export function detectLiguLigu(
  concealed: readonly StandardTileId[],
  declaredMelds: readonly Meld[],
): LiguDecomposition | null {
  if (declaredMelds.length > 0 || concealed.length !== 17) return null;
  const counts = countsFromIds(concealed);
  let tripletIdx = -1;
  const pairTiles: StandardTileId[] = [];
  const fourOfAKinds: StandardTileId[] = [];

  for (let i = 0; i < 34; i++) {
    const c = counts[i]!;
    if (c === 0) continue;
    if (c === 1) return null;
    if (c === 3) {
      if (tripletIdx !== -1) return null; // more than one odd-count tile -> cannot form 7 pairs + 1 triplet
      tripletIdx = i;
    } else if (c === 2) {
      pairTiles.push(indexToStandardTile(i));
    } else if (c === 4) {
      const id = indexToStandardTile(i);
      pairTiles.push(id, id);
      fourOfAKinds.push(id);
    }
  }

  if (tripletIdx === -1 || pairTiles.length !== 7) return null;
  return {
    kind: 'ligu',
    tripletTile: indexToStandardTile(tripletIdx),
    pairTiles,
    fourOfAKinds,
  };
}

/**
 * Checks 十六不搭 (16 Unrelated):
 * Concealed 17 tiles (no declared melds):
 * - Contains 16 distinct tile types, with exactly 1 tile appearing twice (the pair) and 15 tiles appearing once.
 * - For each suit (wan/tong/suo): no two tiles may have rank difference < 3 (so at most 3 tiles per suit, gap >= 3).
 * - Because max suited tiles = 3*3 = 9 and max distinct honors = 7, 9 + 7 = 16 distinct tiles!
 *   Therefore ALL 7 distinct honors + 3 non-adjacent tiles from EVERY suit MUST be present!
 * - Also checks Note 2: 雜龍 (e.g. {1,4,7}, {2,5,8}, {3,6,9} across 3 suits) and 三相逢 (same 3 ranks in all 3 suits).
 */
export function detectShiliubuda(
  concealed: readonly StandardTileId[],
  declaredMelds: readonly Meld[],
  winningTile?: StandardTileId,
): ShiliubudaDecomposition | null {
  if (declaredMelds.length > 0 || concealed.length !== 17) return null;
  const counts = countsFromIds(concealed);
  let pairIdx = -1;
  let distinctCount = 0;
  const distinctTiles: StandardTileId[] = [];

  for (let i = 0; i < 34; i++) {
    const c = counts[i]!;
    if (c === 0) continue;
    if (c > 2) return null;
    if (c === 2) {
      if (pairIdx !== -1) return null;
      pairIdx = i;
    }
    distinctCount++;
    distinctTiles.push(indexToStandardTile(i));
  }

  if (pairIdx === -1 || distinctCount !== 16) return null;

  // Verify honors (must be all 7 since suited max is 9)
  let honorCount = 0;
  for (let i = 27; i < 34; i++) {
    if (counts[i]! > 0) honorCount++;
  }
  if (honorCount !== 7) return null;

  // Verify each suit has 3 tiles with pairwise gap >= 3
  const suitPatterns: number[][] = [[], [], []];
  for (let s = 0; s < 3; s++) {
    const ranks: number[] = [];
    for (let r = 0; r < 9; r++) {
      if (counts[s * 9 + r]! > 0) ranks.push(r + 1);
    }
    if (ranks.length !== 3) return null;
    if (ranks[1]! - ranks[0]! < 3 || ranks[2]! - ranks[1]! < 3) return null;
    suitPatterns[s] = ranks;
  }

  // Check 三相逢: identical 3 ranks across all 3 suits
  const p0 = suitPatterns[0]!.join(',');
  const p1 = suitPatterns[1]!.join(',');
  const p2 = suitPatterns[2]!.join(',');
  const hasSanXiangFeng = p0 === p1 && p1 === p2;

  // Check 雜龍: the 3 suits cover {1,4,7}, {2,5,8}, {3,6,9} in some permutation
  const zSet = new Set([p0, p1, p2]);
  const hasZaLong = zSet.has('1,4,7') && zSet.has('2,5,8') && zSet.has('3,6,9');

  const pairTile = indexToStandardTile(pairIdx);
  const isSixteenWayWait = winningTile ? winningTile === pairTile : false;

  return {
    kind: 'shiliubuda',
    pairTile,
    distinctTiles,
    isAllSevenHonors: true,
    isSixteenWayWait,
    hasZaLong,
    hasSanXiangFeng,
  };
}

/**
 * Checks 十三么九 (16-tile 13 Orphans):
 * Concealed 17 tiles (no declared melds):
 * Contains at least 1 of every one of the 13 terminals/honors.
 * The remaining 4 tiles must form: 1 extra meld (3 tiles: chow or pung) + 1 tile duplicating one of the 13 (making the pair),
 * OR wait: in 16-tile HKMA official rulebook (Page 25):
 * "集齊東南西北中發白，筒索萬每門的一、九牌，再加一組面子" -> WAIT A SECOND!
 * Look at the math: 13 tiles + 1 meld (3 tiles) = 16 tiles, + 1 pair tile (from the 13) = 17 tiles!
 * Let's verify: 13 unique + 1 duplicate of one of the 13 (14 tiles) + 1 meld (3 tiles) = 17 tiles!
 */
export function detectShisanyao(
  concealed: readonly StandardTileId[],
  declaredMelds: readonly Meld[],
): ShisanyaoDecomposition[] {
  if (declaredMelds.length > 0 || concealed.length !== 17) return [];
  const counts = countsFromIds(concealed);

  // Must contain at least 1 of each of the 13 terminals/honors
  for (const t of TERMINALS_AND_HONORS) {
    if (counts[tileToIndex(t)]! < 1) return [];
  }

  // Subtract 1 of each of the 13 terminals/honors -> leaves exactly 4 tiles
  const rem = new Uint8Array(counts);
  for (const t of TERMINALS_AND_HONORS) {
    rem[tileToIndex(t)]!--;
  }

  const results: ShisanyaoDecomposition[] = [];
  const seen = new Set<string>();

  // The remaining 4 tiles must be: 1 pair-completing tile (must be a terminal/honor!) + 1 valid 3-tile meld
  for (const t of TERMINALS_AND_HONORS) {
    const pIdx = tileToIndex(t);
    if (rem[pIdx]! < 1) continue;
    rem[pIdx]!--;

    // Now remaining 3 tiles must form a single valid meld (pung or chow)
    let firstIdx = -1;
    for (let i = 0; i < 34; i++) {
      if (rem[i]! > 0) {
        firstIdx = i;
        break;
      }
    }
    if (firstIdx !== -1) {
      let meld: Meld | null = null;
      if (rem[firstIdx] === 3) {
        const id = indexToStandardTile(firstIdx);
        meld = { kind: 'pung', tiles: [id, id, id], open: false };
      } else if (
        firstIdx < 27 &&
        firstIdx % 9 <= 6 &&
        rem[firstIdx] === 1 &&
        rem[firstIdx + 1] === 1 &&
        rem[firstIdx + 2] === 1
      ) {
        meld = {
          kind: 'chow',
          tiles: [
            indexToStandardTile(firstIdx),
            indexToStandardTile(firstIdx + 1),
            indexToStandardTile(firstIdx + 2),
          ],
          open: false,
        };
      }

      if (meld) {
        const key = `${t}|${meld.kind}:${meld.tiles[0]}`;
        if (!seen.has(key)) {
          seen.add(key);
          const fourOfAKinds: StandardTileId[] = [];
          for (let i = 0; i < 34; i++) {
            if (counts[i] === 4) fourOfAKinds.push(indexToStandardTile(i));
          }
          results.push({
            kind: 'shisanyao',
            pairTile: t,
            extraMeld: meld,
            fourOfAKinds,
          });
        }
      }
    }

    rem[pIdx]!++;
  }

  return results;
}

/**
 * Returns ALL valid decompositions (standard + special hands) for a 17-tile winning hand.
 */
export function decomposeWinningHand(
  concealed: readonly StandardTileId[],
  declaredMelds: readonly Meld[],
  winningTile?: StandardTileId,
): HandDecomposition[] {
  const results: HandDecomposition[] = [];
  results.push(...enumerateStandardDecompositions(concealed, declaredMelds));
  const ligu = detectLiguLigu(concealed, declaredMelds);
  if (ligu) results.push(ligu);
  const buda = detectShiliubuda(concealed, declaredMelds, winningTile);
  if (buda) results.push(buda);
  results.push(...detectShisanyao(concealed, declaredMelds));
  return results;
}

/** Fast boolean check: does concealed + declaredMelds form ANY valid winning hand? */
export function isWinningHand(
  concealed: readonly StandardTileId[],
  declaredMelds: readonly Meld[],
): boolean {
  if (detectLiguLigu(concealed, declaredMelds)) return true;
  if (detectShiliubuda(concealed, declaredMelds)) return true;
  if (detectShisanyao(concealed, declaredMelds).length > 0) return true;
  return hasStandardDecomposition(concealed, declaredMelds.length);
}

/** Ultra-fast standard 5-meld + pair check (used inside waits & shanten loops). */
export function hasStandardDecomposition(
  concealed: readonly StandardTileId[],
  declaredMeldCount: number,
): boolean {
  const needMelds = 5 - declaredMeldCount;
  if (needMelds < 0 || concealed.length !== needMelds * 3 + 2) return false;
  const counts = countsFromIds(concealed);
  return hasStandardDecompositionCounts(counts, needMelds);
}

export function hasStandardDecompositionCounts(counts: Uint8Array, needMelds: number): boolean {
  for (let p = 0; p < 34; p++) {
    if (counts[p]! < 2) continue;
    counts[p]! -= 2;
    const ok = canExtractMelds(counts, 0, needMelds);
    counts[p]! += 2;
    if (ok) return true;
  }
  return false;
}

function canExtractMelds(counts: Uint8Array, startIdx: number, rem: number): boolean {
  if (rem === 0) return true;
  let i = startIdx;
  while (i < 34 && counts[i] === 0) i++;
  if (i >= 34) return false;

  if (counts[i]! >= 3) {
    counts[i]! -= 3;
    if (canExtractMelds(counts, i, rem - 1)) {
      counts[i]! += 3;
      return true;
    }
    counts[i]! += 3;
  }

  if (i < 27 && i % 9 <= 6 && counts[i + 1]! > 0 && counts[i + 2]! > 0) {
    counts[i]!--;
    counts[i + 1]!--;
    counts[i + 2]!--;
    if (canExtractMelds(counts, i, rem - 1)) {
      counts[i]!++;
      counts[i + 1]!++;
      counts[i + 2]!++;
      return true;
    }
    counts[i]!++;
    counts[i + 1]!++;
    counts[i + 2]!++;
  }

  return false;
}

/** Returns all distinct StandardTileIds that complete a winning hand from a 16-tile (ready) hand. */
export function findWinningWaits(
  concealed16: readonly StandardTileId[],
  declaredMelds: readonly Meld[],
): StandardTileId[] {
  const expectedLen = (5 - declaredMelds.length) * 3 + 1;
  if (concealed16.length !== expectedLen) return [];

  const counts = countsFromIds(concealed16);
  const waits: StandardTileId[] = [];
  const needMelds = 5 - declaredMelds.length;

  for (let i = 0; i < 34; i++) {
    if (counts[i]! >= 4) continue; // cannot hold 5th copy
    const candidate = ALL_STANDARD_TILES[i]!;
    counts[i]!++;
    let wins = hasStandardDecompositionCounts(counts, needMelds);
    counts[i]!--;

    if (!wins && declaredMelds.length === 0) {
      const testHand = [...concealed16, candidate];
      if (
        detectLiguLigu(testHand, declaredMelds) ||
        detectShiliubuda(testHand, declaredMelds, candidate) ||
        detectShisanyao(testHand, declaredMelds).length > 0
      ) {
        wins = true;
      }
    }
    if (wins) waits.push(candidate);
  }

  return waits;
}

export function getSuitsInTiles(tiles: readonly StandardTileId[]): Set<Suit> {
  const suits = new Set<Suit>();
  for (const t of tiles) {
    const p = parseSuited(t);
    if (p) suits.add(p.suit);
  }
  return suits;
}

export function isMeldAllConcealed(m: Meld): boolean {
  return !m.open;
}
