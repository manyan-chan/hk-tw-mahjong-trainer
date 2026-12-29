/**
 * High-contrast, authentic ivory-bone SVG Mahjong Tile Component.
 * Zero external image dependencies — instant crisp vector rendering on GitHub Pages.
 */

import React from 'react';
import {
  TILE_LABEL_ZH,
  bonusSeatNumber,
  isBonusTile,
  isPlantTile,
  parseSuited,
  rankToZh,
  type TileId,
} from '../engine/tiles';

export type TileSize = 'xxs' | 'xs' | 'sm' | 'md' | 'lg' | 'hand';

interface MahjongTileProps {
  tile: TileId;
  size?: TileSize;
  variant?: 'upright' | 'flat';
  selected?: boolean;
  highlighted?: 'best' | 'safe' | 'danger' | 'drawn' | 'wait' | 'none';
  disabled?: boolean;
  faceDown?: boolean;
  sideways?: boolean; // e.g. Ting discard marker
  latestDiscard?: boolean; // glowing Majsoul pointer above last discarded tile
  badgeText?: string;
  badgeTone?: 'emerald' | 'amber' | 'rose' | 'sky';
  onClick?: () => void;
  title?: string;
}

const SIZE_CLASSES: Record<TileSize, string> = {
  xxs: 'w-[20px] h-[28px] rounded-[3px]',
  xs: 'w-[27px] h-[38px] rounded-[4px]',
  sm: 'w-[35px] h-[48px] rounded-[5px]',
  md: 'w-[44px] h-[62px] rounded-[6px]',
  lg: 'w-[52px] h-[74px] rounded-[7px]',
  hand: 'mahjong-tile-hand',
};

// Rotated layout footprint so sideways Ting markers never overlap neighboring tiles
const SIDEWAYS_OUTER_CLASSES: Record<TileSize, string> = {
  xxs: 'w-[28px] h-[28px]',
  xs: 'w-[38px] h-[38px]',
  sm: 'w-[48px] h-[48px]',
  md: 'w-[62px] h-[62px]',
  lg: 'w-[74px] h-[74px]',
  hand: 'w-[62px] h-[62px]',
};

const SIDEWAYS_INNER_CLASSES: Record<TileSize, string> = {
  xxs: 'w-[28px] h-[20px]',
  xs: 'w-[38px] h-[27px]',
  sm: 'w-[48px] h-[35px]',
  md: 'w-[62px] h-[44px]',
  lg: 'w-[74px] h-[52px]',
  hand: 'w-[62px] h-[44px]',
};

const TONG_COORDS: Record<number, [number, number, string][]> = {
  1: [[50, 68, '#b91c1c']],
  2: [[50, 40, '#15803d'], [50, 96, '#1d4ed8']],
  3: [[28, 36, '#1d4ed8'], [50, 68, '#b91c1c'], [72, 100, '#15803d']],
  4: [[32, 42, '#1d4ed8'], [68, 42, '#15803d'], [32, 94, '#15803d'], [68, 94, '#1d4ed8']],
  5: [[30, 38, '#1d4ed8'], [70, 38, '#15803d'], [50, 68, '#b91c1c'], [30, 98, '#15803d'], [70, 98, '#1d4ed8']],
  6: [[32, 34, '#15803d'], [68, 34, '#15803d'], [32, 72, '#b91c1c'], [68, 72, '#b91c1c'], [32, 102, '#b91c1c'], [68, 102, '#b91c1c']],
  7: [[26, 30, '#15803d'], [50, 40, '#15803d'], [74, 50, '#15803d'], [32, 76, '#b91c1c'], [68, 76, '#b91c1c'], [32, 104, '#b91c1c'], [68, 104, '#b91c1c']],
  8: [[32, 28, '#1d4ed8'], [68, 28, '#1d4ed8'], [32, 54, '#1d4ed8'], [68, 54, '#1d4ed8'], [32, 80, '#1d4ed8'], [68, 80, '#1d4ed8'], [32, 106, '#1d4ed8'], [68, 106, '#1d4ed8']],
  9: [
    [25, 32, '#1d4ed8'], [50, 32, '#1d4ed8'], [75, 32, '#1d4ed8'],
    [25, 68, '#b91c1c'], [50, 68, '#b91c1c'], [75, 68, '#b91c1c'],
    [25, 104, '#15803d'], [50, 104, '#15803d'], [75, 104, '#15803d'],
  ],
};

function renderBambooStick(
  x: number,
  y: number,
  h: number,
  color: string,
  key: number,
  angle = 0,
) {
  return (
    <g key={key} transform={angle ? `rotate(${angle} ${x} ${y})` : undefined}>
      <rect x={x - 4.2} y={y - h / 2} width={8.4} height={h} rx={3.5} fill={color} />
      <line x1={x - 3} y1={y} x2={x + 3} y2={y} stroke="#fdfbf4" strokeWidth={1.6} />
    </g>
  );
}

function TileFaceSvg({ tile }: { tile: TileId }) {
  const ps = parseSuited(tile);

  // 1. 萬子 (Wan)
  if (ps && ps.suit === 'wan') {
    return (
      <svg viewBox="0 0 100 136" className="w-full h-full">
        <text
          x="50"
          y="56"
          textAnchor="middle"
          fontSize="42"
          fontWeight="900"
          fill="#1e293b"
          fontFamily="Noto Sans TC, serif"
        >
          {rankToZh(ps.rank)}
        </text>
        <text
          x="50"
          y="112"
          textAnchor="middle"
          fontSize="46"
          fontWeight="900"
          fill="#b91c1c"
          fontFamily="Noto Sans TC, serif"
        >
          萬
        </text>
      </svg>
    );
  }

  // 2. 筒子 (Tong)
  if (ps && ps.suit === 'tong') {
    const dots = TONG_COORDS[ps.rank]!;
    const r = ps.rank === 1 ? 28 : ps.rank <= 5 ? 14 : ps.rank <= 7 ? 11.5 : 10.5;
    return (
      <svg viewBox="0 0 100 136" className="w-full h-full">
        {dots.map(([cx, cy, color], idx) => (
          <g key={idx}>
            <circle cx={cx} cy={cy} r={r} fill={color} />
            <circle cx={cx} cy={cy} r={r * 0.62} fill="none" stroke="#fdfbf4" strokeWidth={ps.rank === 1 ? 3 : 2} />
            <circle cx={cx} cy={cy} r={r * 0.25} fill="#fdfbf4" />
          </g>
        ))}
      </svg>
    );
  }

  // 3. 索子 (Suo / Bamboo)
  if (ps && ps.suit === 'suo') {
    if (ps.rank === 1) {
      // Stylized 1-bamboo bird emblem
      return (
        <svg viewBox="0 0 100 136" className="w-full h-full">
          <circle cx="50" cy="48" r="14" fill="#15803d" />
          <circle cx="54" cy="45" r="3" fill="#fdfbf4" />
          <polygon points="62,46 74,50 62,53" fill="#b91c1c" />
          <path d="M35 60 Q50 54 66 64 Q72 86 50 102 Q28 86 35 60 Z" fill="#15803d" />
          <path d="M42 74 Q50 68 58 74 Q55 90 50 96 Q45 90 42 74 Z" fill="#b91c1c" />
          <path d="M38 102 L30 116 M50 102 L50 118 M62 102 L70 116" stroke="#15803d" strokeWidth="4" strokeLinecap="round" />
        </svg>
      );
    }
    const sticks: [number, number, number, string][] = [];
    const G = '#15803d';
    const B = '#1d4ed8';
    const R = '#b91c1c';
    if (ps.rank === 2) sticks.push([50, 42, 34, B], [50, 94, 34, G]);
    if (ps.rank === 3) sticks.push([50, 40, 32, B], [32, 92, 32, G], [68, 92, 32, G]);
    if (ps.rank === 4) sticks.push([32, 42, 32, B], [68, 42, 32, G], [32, 92, 32, G], [68, 92, 32, B]);
    if (ps.rank === 5) sticks.push([28, 40, 30, G], [72, 40, 30, B], [50, 68, 30, R], [28, 96, 30, B], [72, 96, 30, G]);
    if (ps.rank === 6) sticks.push([28, 42, 32, G], [50, 42, 32, G], [72, 42, 32, G], [28, 92, 32, B], [50, 92, 32, B], [72, 92, 32, B]);
    if (ps.rank === 7) sticks.push([50, 28, 24, R], [28, 66, 26, B], [50, 66, 26, G], [72, 66, 26, B], [28, 104, 26, B], [50, 104, 26, G], [72, 104, 26, B]);
    if (ps.rank === 8) {
      // Authentic HK/TW 8-Bamboo: all-green W-shape (| /\ |) on top + M-shape (| \/ |) on bottom
      return (
        <svg viewBox="0 0 100 136" className="w-full h-full">
          {/* Top half: W-shape (left vertical, /\ chevron, right vertical) */}
          <g stroke={G} strokeWidth="11.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <line x1="20" y1="20" x2="20" y2="56" />
            <line x1="80" y1="20" x2="80" y2="56" />
            <polyline points="22,55 50,34 78,55" />
          </g>
          {/* Top ivory bamboo highlights */}
          <g stroke="#fdfbf4" strokeWidth="2.4" strokeLinecap="round" fill="none">
            <line x1="20" y1="22" x2="20" y2="34" />
            <line x1="20" y1="42" x2="20" y2="54" />
            <line x1="80" y1="22" x2="80" y2="34" />
            <line x1="80" y1="42" x2="80" y2="54" />
            <line x1="28" y1="50" x2="41" y2="41" />
            <line x1="72" y1="50" x2="59" y2="41" />
            <circle cx="50" cy="35" r="1.8" fill="#fdfbf4" stroke="none" />
          </g>

          {/* Bottom half: M-shape (left vertical, \/ chevron, right vertical) */}
          <g stroke={G} strokeWidth="11.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <line x1="20" y1="80" x2="20" y2="116" />
            <line x1="80" y1="80" x2="80" y2="116" />
            <polyline points="22,81 50,102 78,81" />
          </g>
          {/* Bottom ivory bamboo highlights */}
          <g stroke="#fdfbf4" strokeWidth="2.4" strokeLinecap="round" fill="none">
            <line x1="20" y1="82" x2="20" y2="94" />
            <line x1="20" y1="102" x2="20" y2="114" />
            <line x1="80" y1="82" x2="80" y2="94" />
            <line x1="80" y1="102" x2="80" y2="114" />
            <line x1="28" y1="86" x2="41" y2="95" />
            <line x1="72" y1="86" x2="59" y2="95" />
            <circle cx="50" cy="101" r="1.8" fill="#fdfbf4" stroke="none" />
          </g>
        </svg>
      );
    }
    if (ps.rank === 9) sticks.push([26, 32, 24, R], [50, 32, 24, B], [74, 32, 24, G], [26, 68, 24, R], [50, 68, 24, B], [74, 68, 24, G], [26, 104, 24, R], [50, 104, 24, B], [74, 104, 24, G]);

    return (
      <svg viewBox="0 0 100 136" className="w-full h-full">
        {sticks.map(([x, y, h, c], i) => renderBambooStick(x, y, h, c, i))}
      </svg>
    );
  }

  // 4. 風牌 & 三元牌 (Honors)
  if (tile === 'white') {
    return (
      <svg viewBox="0 0 100 136" className="w-full h-full">
        <rect x="16" y="20" width="68" height="96" rx="8" fill="none" stroke="#1d4ed8" strokeWidth="7" />
        <rect x="26" y="30" width="48" height="76" rx="4" fill="none" stroke="#1d4ed8" strokeWidth="2.5" strokeDasharray="5 3" />
      </svg>
    );
  }

  const honorMap: Record<string, { char: string; color: string }> = {
    east: { char: '東', color: '#0f172a' },
    south: { char: '南', color: '#0f172a' },
    west: { char: '西', color: '#0f172a' },
    north: { char: '北', color: '#0f172a' },
    red: { char: '中', color: '#b91c1c' },
    green: { char: '發', color: '#15803d' },
  };
  if (tile in honorMap) {
    const h = honorMap[tile]!;
    return (
      <svg viewBox="0 0 100 136" className="w-full h-full">
        <text
          x="50"
          y="92"
          textAnchor="middle"
          fontSize="66"
          fontWeight="900"
          fill={h.color}
          fontFamily="Noto Sans TC, serif"
        >
          {h.char}
        </text>
      </svg>
    );
  }

  // 5. 花牌 (Seasons & Plants)
  if (isBonusTile(tile)) {
    const num = bonusSeatNumber(tile);
    const isPlant = isPlantTile(tile);
    const charMap: Record<string, string> = {
      spring: '春', summer: '夏', autumn: '秋', winter: '冬',
      plum: '梅', orchid: '蘭', chrysanthemum: '菊', bamboo: '竹',
    };
    const color = isPlant ? '#1d4ed8' : '#b91c1c';
    return (
      <svg viewBox="0 0 100 136" className="w-full h-full">
        <text x="16" y="30" fontSize="22" fontWeight="900" fill={color} fontFamily="JetBrains Mono, sans-serif">
          {num}
        </text>
        <text
          x="52"
          y="94"
          textAnchor="middle"
          fontSize="58"
          fontWeight="900"
          fill={color}
          fontFamily="Noto Sans TC, serif"
        >
          {charMap[tile]}
        </text>
      </svg>
    );
  }

  return null;
}

export const MahjongTile: React.FC<MahjongTileProps> = ({
  tile,
  size = 'md',
  variant = 'upright',
  selected = false,
  highlighted = 'none',
  disabled = false,
  faceDown = false,
  sideways = false,
  latestDiscard = false,
  badgeText,
  badgeTone = 'emerald',
  onClick,
  title,
}) => {
  const ringClass =
    selected
      ? 'ring-2 ring-amber-400 -translate-y-2 sm:-translate-y-3 shadow-[0_10px_20px_rgba(251,191,36,0.45)]'
      : highlighted === 'best'
        ? 'ring-2 ring-emerald-400 shadow-[0_0_14px_rgba(52,211,153,0.5)]'
        : highlighted === 'safe'
          ? 'ring-2 ring-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.45)]'
          : highlighted === 'danger'
            ? 'ring-2 ring-rose-500/90 shadow-[0_0_12px_rgba(244,63,94,0.45)]'
            : highlighted === 'drawn'
              ? 'ring-2 ring-amber-300/90 shadow-[0_0_12px_rgba(252,211,77,0.4)]'
              : highlighted === 'wait'
                ? 'ring-2 ring-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.45)]'
                : 'ring-1 ring-amber-950/35';

  const badgeColors: Record<string, string> = {
    emerald: 'bg-emerald-400 text-slate-950 border border-emerald-200/70',
    amber: 'bg-amber-400 text-slate-950 border border-amber-200/80',
    rose: 'bg-rose-500 text-white border border-rose-300/70',
    sky: 'bg-sky-400 text-slate-950 border border-sky-200/70',
  };

  if (faceDown) {
    return (
      <div
        className={`${SIZE_CLASSES[size]} relative select-none inline-flex items-center justify-center`}
        style={{
          background: 'linear-gradient(155deg, #1b8f6e 0%, #0d634b 65%, #074434 100%)',
          boxShadow: 'inset 0 1px 0 rgba(167,243,208,0.45), inset 0 -3px 0 #052e23, 0 3px 6px rgba(0,0,0,0.55)',
        }}
      >
        <div className="w-[70%] h-[74%] rounded-[3px] border border-emerald-200/30 bg-emerald-900/35" />
      </div>
    );
  }

  const interactive = Boolean(onClick && !disabled);
  const isUpright = variant === 'upright';
  const isTiny = size === 'xxs';

  const latestPointer = latestDiscard ? (
    <span className={`pointer-events-none absolute ${isTiny ? '-top-2.5' : '-top-3.5'} left-1/2 animate-pointer z-20`}>
      <svg width={isTiny ? '9' : '12'} height={isTiny ? '8' : '10'} viewBox="0 0 12 10">
        <polygon points="6,10 0,0 12,0" fill="#fbbf24" stroke="#78350f" strokeWidth="1" />
      </svg>
    </span>
  ) : null;

  const buttonEl = (
    <button
      type="button"
      disabled={!interactive}
      onClick={interactive ? onClick : undefined}
      title={title ?? TILE_LABEL_ZH[tile]}
      aria-label={badgeText ? `${TILE_LABEL_ZH[tile]} (${badgeText})` : TILE_LABEL_ZH[tile]}
      className={`group relative inline-flex items-center justify-center shrink-0 select-none transition-all duration-150 ${SIZE_CLASSES[size]} ${ringClass} ${
        sideways ? 'rotate-90' : ''
      } ${
        interactive
          ? 'cursor-pointer [@media(hover:hover)]:hover:-translate-y-2.5 [@media(hover:hover)]:hover:shadow-[0_12px_20px_rgba(0,0,0,0.65)] active:scale-95'
          : 'cursor-default'
      } ${disabled ? 'opacity-60' : ''}`}
      style={{
        background: isUpright
          ? 'linear-gradient(175deg, #ffffff 0%, #faf3e4 72%, #e8dbc0 100%)'
          : 'linear-gradient(165deg, #fffdf8 0%, #f3ead6 80%, #e1d3b6 100%)',
        boxShadow: selected
          ? undefined
          : isUpright
            ? 'inset 0 3px 0 #168366, inset 0 4px 0 rgba(255,255,255,0.9), inset 0 -3px 0 #c6b593, 0 4px 8px rgba(0,0,0,0.55)'
            : 'inset 0 1px 0 rgba(255,255,255,0.85), inset 0 -2px 0 #116952, 0 2px 4px rgba(0,0,0,0.5)',
      }}
    >
      <div
        className={`w-full h-full ${
          isTiny ? 'p-[1px] pb-[2px]' : isUpright ? 'pt-[4px] px-[2px] pb-[4px]' : 'p-[2px] pb-[3px]'
        }`}
      >
        <TileFaceSvg tile={tile} />
      </div>

      {!sideways && latestPointer}

      {badgeText && (
        <span
          className={`pointer-events-none absolute -top-2.5 sm:-top-3 left-1/2 -translate-x-1/2 px-1 sm:px-1.5 py-[0.5px] sm:py-[1px] rounded text-[8px] sm:text-[9px] font-extrabold leading-tight whitespace-nowrap shadow-md font-mono-num z-10 ${badgeColors[badgeTone]}`}
        >
          {badgeText}
        </span>
      )}
    </button>
  );

  if (sideways) {
    return (
      <span className={`inline-flex items-end justify-center shrink-0 ${SIDEWAYS_OUTER_CLASSES[size]}`}>
        <span className={`relative inline-flex items-center justify-center ${SIDEWAYS_INNER_CLASSES[size]}`}>
          {buttonEl}
          {latestPointer}
        </span>
      </span>
    );
  }

  return buttonEl;
};
