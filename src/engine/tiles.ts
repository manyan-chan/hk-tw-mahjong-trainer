/**
 * HK-Style Taiwanese 16-Tile Mahjong Tile Representation & Deck Utilities.
 * Adapted from MIT-licensed eugene-cheung/mahjong-table & mahjong-bot.
 */

export type Suit = 'wan' | 'tong' | 'suo';
export type WindId = 'east' | 'south' | 'west' | 'north';
export type DragonId = 'red' | 'green' | 'white';
export type SeasonId = 'spring' | 'summer' | 'autumn' | 'winter';
export type PlantId = 'plum' | 'orchid' | 'chrysanthemum' | 'bamboo';

export type SuitedTileId =
  | `wan-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`
  | `tong-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`
  | `suo-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;

export type HonorTileId = WindId | DragonId;
export type BonusTileId = SeasonId | PlantId;
export type StandardTileId = SuitedTileId | HonorTileId;
export type TileId = StandardTileId | BonusTileId;

export type SeatIndex = 0 | 1 | 2 | 3; // 0=East(莊起點), 1=South, 2=West, 3=North

export const SUITS: readonly Suit[] = ['wan', 'tong', 'suo'];
export const RANKS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export const WINDS: readonly WindId[] = ['east', 'south', 'west', 'north'];
export const DRAGONS: readonly DragonId[] = ['red', 'green', 'white'];
export const SEASONS: readonly SeasonId[] = ['spring', 'summer', 'autumn', 'winter']; // 一台花 四季 (春夏秋冬: 1,2,3,4)
export const PLANTS: readonly PlantId[] = ['plum', 'orchid', 'chrysanthemum', 'bamboo']; // 梅蘭菊竹 (1,2,3,4)
export const BONUS_TILES: readonly BonusTileId[] = [...SEASONS, ...PLANTS];

export const ALL_STANDARD_TILES: readonly StandardTileId[] = [
  ...RANKS.map((r) => `wan-${r}` as SuitedTileId),
  ...RANKS.map((r) => `tong-${r}` as SuitedTileId),
  ...RANKS.map((r) => `suo-${r}` as SuitedTileId),
  ...WINDS,
  ...DRAGONS,
];

export const ALL_TILES: readonly TileId[] = [...ALL_STANDARD_TILES, ...BONUS_TILES];

export const TERMINALS_AND_HONORS: readonly StandardTileId[] = [
  'wan-1', 'wan-9', 'tong-1', 'tong-9', 'suo-1', 'suo-9',
  'east', 'south', 'west', 'north', 'red', 'green', 'white',
];

export const JIANG_EYES: readonly StandardTileId[] = [
  'wan-2', 'wan-5', 'wan-8',
  'tong-2', 'tong-5', 'tong-8',
  'suo-2', 'suo-5', 'suo-8',
];

const TILE_TO_IDX_MAP = new Map<TileId, number>();
ALL_TILES.forEach((id, idx) => TILE_TO_IDX_MAP.set(id, idx));

/** Returns 0..33 for standard tiles, 34..41 for bonus tiles. */
export function tileToIndex(id: TileId): number {
  return TILE_TO_IDX_MAP.get(id) ?? -1;
}

export function indexToStandardTile(idx: number): StandardTileId {
  return ALL_STANDARD_TILES[idx]!;
}

export function indexToTile(idx: number): TileId {
  return ALL_TILES[idx]!;
}

export function isBonusTile(id: TileId): id is BonusTileId {
  return TILE_TO_IDX_MAP.get(id)! >= 34;
}

export function isSeasonTile(id: TileId): id is SeasonId {
  return (SEASONS as readonly string[]).includes(id);
}

export function isPlantTile(id: TileId): id is PlantId {
  return (PLANTS as readonly string[]).includes(id);
}

export function isHonorTile(id: TileId): id is HonorTileId {
  const idx = tileToIndex(id);
  return idx >= 27 && idx <= 33;
}

export function isWindTile(id: TileId): id is WindId {
  const idx = tileToIndex(id);
  return idx >= 27 && idx <= 30;
}

export function isDragonTile(id: TileId): id is DragonId {
  const idx = tileToIndex(id);
  return idx >= 31 && idx <= 33;
}

export function isSuitedTile(id: TileId): id is SuitedTileId {
  const idx = tileToIndex(id);
  return idx >= 0 && idx < 27;
}

export function parseSuited(id: TileId): { suit: Suit; rank: number; suitIndex: number } | null {
  const idx = tileToIndex(id);
  if (idx < 0 || idx >= 27) return null;
  const suitIndex = Math.floor(idx / 9);
  const rank = (idx % 9) + 1;
  return { suit: SUITS[suitIndex]!, rank, suitIndex };
}

export function isTerminal(id: TileId): boolean {
  const p = parseSuited(id);
  return p !== null && (p.rank === 1 || p.rank === 9);
}

export function isTerminalOrHonor(id: TileId): boolean {
  return isTerminal(id) || isHonorTile(id);
}

export function isJiangTile(id: TileId): boolean {
  const p = parseSuited(id);
  return p !== null && (p.rank === 2 || p.rank === 5 || p.rank === 8);
}

/** Flower number 1..4 matching seat wind 0..3 (East=1, South=2, West=3, North=4) */
export function bonusSeatNumber(id: BonusTileId): 1 | 2 | 3 | 4 {
  const sIdx = SEASONS.indexOf(id as SeasonId);
  if (sIdx >= 0) return (sIdx + 1) as 1 | 2 | 3 | 4;
  const pIdx = PLANTS.indexOf(id as PlantId);
  return (pIdx + 1) as 1 | 2 | 3 | 4;
}

export function isSeatFlower(id: BonusTileId, seatWindIndex: SeatIndex): boolean {
  return bonusSeatNumber(id) === seatWindIndex + 1;
}

export function seatWindTile(seatWindIndex: SeatIndex): WindId {
  return WINDS[seatWindIndex]!;
}

export const WIND_ZH: Record<WindId, string> = {
  east: '東',
  south: '南',
  west: '西',
  north: '北',
};

export const SUIT_ZH: Record<Suit, string> = {
  wan: '萬',
  tong: '筒',
  suo: '索',
};

const NUM_ZH = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

export const TILE_LABEL_ZH: Record<TileId, string> = {
  'wan-1': '一萬', 'wan-2': '二萬', 'wan-3': '三萬', 'wan-4': '四萬', 'wan-5': '五萬',
  'wan-6': '六萬', 'wan-7': '七萬', 'wan-8': '八萬', 'wan-9': '九萬',
  'tong-1': '一筒', 'tong-2': '二筒', 'tong-3': '三筒', 'tong-4': '四筒', 'tong-5': '五筒',
  'tong-6': '六筒', 'tong-7': '七筒', 'tong-8': '八筒', 'tong-9': '九筒',
  'suo-1': '一索', 'suo-2': '二索', 'suo-3': '三索', 'suo-4': '四索', 'suo-5': '五索',
  'suo-6': '六索', 'suo-7': '七索', 'suo-8': '八索', 'suo-9': '九索',
  east: '東風', south: '南風', west: '西風', north: '北風',
  red: '紅中', green: '發財', white: '白板',
  spring: '春', summer: '夏', autumn: '秋', winter: '冬',
  plum: '梅', orchid: '蘭', chrysanthemum: '菊', bamboo: '竹',
};

export const TILE_SHORT_ZH: Record<TileId, string> = {
  'wan-1': '1萬', 'wan-2': '2萬', 'wan-3': '3萬', 'wan-4': '4萬', 'wan-5': '5萬',
  'wan-6': '6萬', 'wan-7': '7萬', 'wan-8': '8萬', 'wan-9': '9萬',
  'tong-1': '1筒', 'tong-2': '2筒', 'tong-3': '3筒', 'tong-4': '4筒', 'tong-5': '5筒',
  'tong-6': '6筒', 'tong-7': '7筒', 'tong-8': '8筒', 'tong-9': '9筒',
  'suo-1': '1索', 'suo-2': '2索', 'suo-3': '3索', 'suo-4': '4索', 'suo-5': '5索',
  'suo-6': '6索', 'suo-7': '7索', 'suo-8': '8索', 'suo-9': '9索',
  east: '東', south: '南', west: '西', north: '北',
  red: '中', green: '發', white: '白',
  spring: '春', summer: '夏', autumn: '秋', winter: '冬',
  plum: '梅', orchid: '蘭', chrysanthemum: '菊', bamboo: '竹',
};

export function rankToZh(rank: number): string {
  return NUM_ZH[rank] ?? String(rank);
}

export interface TileInstance {
  uid: string;
  id: TileId;
}

export function sortTileIds<T extends TileId>(tiles: readonly T[]): T[] {
  return [...tiles].sort((a, b) => tileToIndex(a) - tileToIndex(b));
}

export function sortTileInstances(tiles: readonly TileInstance[]): TileInstance[] {
  return [...tiles].sort((a, b) => {
    const diff = tileToIndex(a.id) - tileToIndex(b.id);
    return diff !== 0 ? diff : a.uid.localeCompare(b.uid);
  });
}

export function countsFromIds(tiles: readonly TileId[]): Uint8Array {
  const counts = new Uint8Array(34);
  for (const t of tiles) {
    const idx = tileToIndex(t);
    if (idx >= 0 && idx < 34) counts[idx]!++;
  }
  return counts;
}

export function idsFromCounts(counts: Uint8Array): StandardTileId[] {
  const out: StandardTileId[] = [];
  for (let i = 0; i < 34; i++) {
    for (let c = 0; c < counts[i]!; c++) {
      out.push(ALL_STANDARD_TILES[i]!);
    }
  }
  return out;
}

export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export function buildFullDeck(rng: () => number = Math.random): TileInstance[] {
  const deck: TileInstance[] = [];
  let serial = 0;
  for (const id of ALL_STANDARD_TILES) {
    for (let c = 0; c < 4; c++) {
      deck.push({ uid: `${id}#${serial++}`, id });
    }
  }
  for (const id of BONUS_TILES) {
    deck.push({ uid: `${id}#${serial++}`, id });
  }
  // Fisher-Yates shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck;
}

/** Compact shorthand parser for tests & sandbox e.g. "123m 456p 789s 111z 22z" -> StandardTileId[] */
export function parseHandNotation(notation: string): StandardTileId[] {
  const out: StandardTileId[] = [];
  const honorMap: Record<string, HonorTileId> = {
    '1': 'east', '2': 'south', '3': 'west', '4': 'north',
    '5': 'red', '6': 'green', '7': 'white',
  };
  const suitMap: Record<string, Suit> = { m: 'wan', p: 'tong', s: 'suo' };
  const regex = /([1-9]+)([mpsz])/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(notation)) !== null) {
    const digits = match[1]!;
    const suffix = match[2]!.toLowerCase();
    for (const ch of digits) {
      if (suffix === 'z') {
        const h = honorMap[ch];
        if (h) out.push(h);
      } else {
        const suit = suitMap[suffix];
        if (suit) out.push(`${suit}-${Number(ch)}` as SuitedTileId);
      }
    }
  }
  return out;
}
