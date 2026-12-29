/**
 * Interactive Hand Sandbox & Exact HK-Style Taiwanese Mahjong Faan Calculator (牌局沙盒與計番器).
 * Supports both:
 * 1. Exact 17-tile Winning Hand Faan Scoring (matching every single rule & note on the user's PNG)
 * 2. 16/17-tile Shanten, Ukeire, and Top Discard EV Analysis
 */

import React, { useMemo, useState } from 'react';
import {
  Calculator,
  Eraser,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { analyzeDiscardOptions } from '../engine/coach';
import type { Meld } from '../engine/handDecomposer';
import type { RulesConfig } from '../engine/rulesConfig';
import { scoreWinningHand } from '../engine/scoring';
import { computeShanten, computeUkeire } from '../engine/shanten';
import {
  ALL_STANDARD_TILES,
  BONUS_TILES,
  TILE_SHORT_ZH,
  WIND_ZH,
  WINDS,
  countsFromIds,
  parseHandNotation,
  sortTileIds,
  type BonusTileId,
  type SeatIndex,
  type StandardTileId,
  type WindId,
} from '../engine/tiles';
import { CoachPanel } from './CoachPanel';
import { MahjongTile } from './MahjongTile';

interface SandboxViewProps {
  config: RulesConfig;
}

const PRESETS: { label: string; notation: string; flowers: BonusTileId[]; selfDraw: boolean; winningTile?: StandardTileId }[] = [
  {
    label: '無字花大平胡 + 門清自摸',
    notation: '234m 345p 456s 567m 678p 33s',
    flowers: [],
    selfDraw: true,
    winningTile: 'suo-4',
  },
  {
    label: '嚦咕嚦咕 + 暗四歸一',
    notation: '1111m 3355m 2244p 666s 55z',
    flowers: ['spring'],
    selfDraw: true,
    winningTile: 'suo-6',
  },
  {
    label: '十六不搭 (十六扉+雜龍)',
    notation: '147m 258p 369s 1234567z 7z',
    flowers: ['spring'],
    selfDraw: true,
    winningTile: 'white',
  },
  {
    label: '十三么九 + 混帶么',
    notation: '19m 19p 19s 1234567z 1m 123p',
    flowers: ['spring'],
    selfDraw: false,
    winningTile: 'wan-1',
  },
  {
    label: '小六姊妹 + 清一色 + 坎坎胡',
    notation: '11122233344455566m',
    flowers: ['spring'],
    selfDraw: true,
    winningTile: 'wan-6',
  },
  {
    label: '五同順 + 雙般高',
    notation: '234234m 234234p 234s 99p',
    flowers: ['spring'],
    selfDraw: false,
    winningTile: 'suo-2',
  },
];

export const SandboxView: React.FC<SandboxViewProps> = ({ config }) => {
  const [tiles, setTiles] = useState<StandardTileId[]>(() =>
    sortTileIds(parseHandNotation('234m 345p 456s 567m 678p 33s')),
  );
  const [flowers, setFlowers] = useState<BonusTileId[]>([]);
  const [melds, setMelds] = useState<Meld[]>([]);
  const [winningTile, setWinningTile] = useState<StandardTileId>('suo-4');
  const [notationInput, setNotationInput] = useState('234m 345p 456s 567m 678p 33s');

  // Context flags
  const [selfDraw, setSelfDraw] = useState(true);
  const [seatWind, setSeatWind] = useState<SeatIndex>(0);
  const [roundWind, setRoundWind] = useState<WindId>('east');
  const [isDealer, setIsDealer] = useState(false);
  const [dealerStreak, setDealerStreak] = useState(0);
  const [declaredTing, setDeclaredTing] = useState(false);
  const [yiFa, setYiFa] = useState(false);
  const [tianDiTing, setTianDiTing] = useState(false);
  const [gangMo, setGangMo] = useState(false);
  const [huaMo, setHuaMo] = useState(false);
  const [qiangGang, setQiangGang] = useState(false);
  const [haiDi, setHaiDi] = useState(false);
  const [withinSeven, setWithinSeven] = useState(false);

  const maxConcealed = (5 - melds.length) * 3 + 2;

  const addTile = (t: StandardTileId) => {
    if (tiles.length >= maxConcealed) return;
    const countExisting =
      tiles.filter((x) => x === t).length + melds.reduce((s, m) => s + m.tiles.filter((x) => x === t).length, 0);
    if (countExisting >= 4) return;
    const next = sortTileIds([...tiles, t]);
    setTiles(next);
    setWinningTile(t);
  };

  const removeTileAt = (idx: number) => {
    const next = tiles.slice(0, idx).concat(tiles.slice(idx + 1));
    setTiles(next);
    if (next.length > 0 && !next.includes(winningTile)) {
      setWinningTile(next[next.length - 1]!);
    }
  };

  const toggleFlower = (fl: BonusTileId) => {
    setFlowers((prev) => (prev.includes(fl) ? prev.filter((x) => x !== fl) : [...prev, fl]));
  };

  const applyNotation = () => {
    const parsed = parseHandNotation(notationInput).slice(0, maxConcealed);
    const sorted = sortTileIds(parsed);
    setTiles(sorted);
    if (sorted.length > 0) setWinningTile(sorted[sorted.length - 1]!);
  };

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    const parsed = sortTileIds(parseHandNotation(p.notation));
    setMelds([]);
    setTiles(parsed);
    setFlowers(p.flowers);
    setSelfDraw(p.selfDraw);
    setWinningTile(p.winningTile ?? parsed[parsed.length - 1]!);
    setNotationInput(p.notation);
  };

  const effectiveWinTile = tiles.includes(winningTile) ? winningTile : tiles[tiles.length - 1];

  // Exact Winning Hand Score (when tiles.length === maxConcealed)
  const scoreRes = useMemo(() => {
    if (tiles.length !== maxConcealed || !effectiveWinTile) return null;
    return scoreWinningHand({
      concealed: tiles,
      declaredMelds: melds,
      winningTile: effectiveWinTile,
      selfDraw,
      seatWind,
      roundWind,
      isDealer,
      dealerStreak,
      revealedFlowers: flowers,
      declaredTing,
      yiFa,
      tianDiTing,
      gangMo,
      huaMo,
      qiangGang,
      haiDiLaoYue: haiDi && selfDraw,
      heDiLaoYu: haiDi && !selfDraw,
      totalTableDiscards: withinSeven ? 6 : 24,
      config,
    });
  }, [
    tiles, maxConcealed, effectiveWinTile, melds, selfDraw, seatWind, roundWind,
    isDealer, dealerStreak, flowers, declaredTing, yiFa, tianDiTing, gangMo, huaMo, qiangGang, haiDi, withinSeven, config,
  ]);

  // Shanten / Ukeire (for 16-tile hand) or Discard EV (for 17-tile non-winning hand)
  const shantenInfo = useMemo(() => {
    if (tiles.length < 2) return null;
    return computeShanten(tiles, melds.length);
  }, [tiles, melds.length]);

  const ukeire16 = useMemo(() => {
    if (tiles.length !== maxConcealed - 1) return null;
    const vis = countsFromIds([...tiles, ...melds.flatMap((m) => m.tiles)]);
    return computeUkeire(tiles, melds.length, vis);
  }, [tiles, maxConcealed, melds]);

  const discardReport17 = useMemo(() => {
    if (tiles.length !== maxConcealed || scoreRes?.valid) return null;
    const vis = countsFromIds([...tiles, ...melds.flatMap((m) => m.tiles)]);
    return analyzeDiscardOptions({
      heroSeat: 0,
      seatWind,
      roundWind,
      isDealer,
      dealerStreak,
      concealed: tiles,
      declaredMelds: melds,
      revealedFlowers: flowers,
      declaredTing,
      opponents: [
        { seat: 1, name: '下家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
        { seat: 2, name: '對家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
        { seat: 3, name: '上家', melds: [], discards: [], declaredTing: false, tingDiscardIndex: -1, flowerCount: 0, isDealer: false, dealerStreak: 0 },
      ],
      laDebts: [],
      wallRemaining: 48,
      totalTableDiscards: 20,
      visibleCounts: vis,
      config,
      botStyle: 'balanced',
    });
  }, [tiles, maxConcealed, scoreRes, melds, seatWind, roundWind, isDealer, dealerStreak, flowers, declaredTing, config]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
      {/* LEFT: Builder & Controls */}
      <div className="xl:col-span-7 space-y-4">
        <div className="rounded-3xl border border-emerald-500/25 bg-[#0a1e19]/95 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-black text-white flex items-center gap-2">
                <Calculator className="w-5 h-5 text-emerald-400" />
                港式台灣麻雀 · 牌局沙盒與精準計番器
              </h2>
              <p className="text-xs text-emerald-200/70">
                輸入 17 張手牌即時按你的番表精算總番數（或非胡牌時分析最佳切牌 EV）；輸入 16 張即時計算向聽與聽牌枚數。
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setTiles([]);
                setFlowers([]);
                setMelds([]);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-rose-300 cursor-pointer"
            >
              <Eraser className="w-3.5 h-3.5" />
              清空手牌
            </button>
          </div>

          {/* Preset Classic Hands */}
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyPreset(p)}
                className="px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-400/30 text-emerald-200 text-[11px] font-semibold hover:bg-emerald-500/25 cursor-pointer"
              >
                <Wand2 className="w-3 h-3 inline mr-1" />
                {p.label}
              </button>
            ))}
          </div>

          {/* Shorthand Notation Input */}
          <div className="flex gap-2">
            <input
              type="text"
              value={notationInput}
              onChange={(e) => setNotationInput(e.target.value)}
              placeholder="快速輸入例：123456789m 234p 567s 88p (m萬 p筒 s索 z字1-7)"
              className="flex-1 rounded-xl bg-black/40 border border-white/15 px-3 py-2 text-xs font-mono-num text-white placeholder:text-emerald-200/40 focus:outline-none focus:border-emerald-400"
            />
            <button
              type="button"
              onClick={applyNotation}
              className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 cursor-pointer"
            >
              匯入牌型
            </button>
          </div>

          {/* Current Hand Display */}
          <div className="mahjong-felt rounded-2xl border border-emerald-500/35 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs text-emerald-200/80">
              <span>
                目前手牌：<strong className="text-white font-mono-num">{tiles.length}</strong> / {maxConcealed} 張
                <span className="text-[11px] text-emerald-300/65 ml-2">(點擊牌張可移除；右鍵或下方設定食糊牌)</span>
              </span>
              {effectiveWinTile && (
                <span className="text-amber-300 font-bold">
                  食糊張：{TILE_SHORT_ZH[effectiveWinTile]}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1 min-h-[66px] items-center">
              {tiles.length === 0 ? (
                <span className="text-xs text-emerald-200/40 mx-auto">請從下方牌庫點擊加入牌張</span>
              ) : (
                tiles.map((t, i) => (
                  <MahjongTile
                    key={`${t}-${i}`}
                    tile={t}
                    size="sm"
                    highlighted={t === effectiveWinTile && tiles.length === maxConcealed ? 'wait' : 'none'}
                    badgeText={t === effectiveWinTile && tiles.length === maxConcealed ? '胡張' : undefined}
                    badgeTone="amber"
                    onClick={() => removeTileAt(i)}
                  />
                ))
              )}
            </div>
            {tiles.length === maxConcealed && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/10 text-[11px]">
                <span className="text-emerald-200/70">指定最後食糊牌：</span>
                {[...new Set(tiles)].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setWinningTile(t)}
                    className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                      t === effectiveWinTile
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-black/35 text-emerald-200/80 hover:bg-white/10'
                    }`}
                  >
                    {TILE_SHORT_ZH[t]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Tile Picker Palette */}
          <div className="space-y-2 bg-black/25 rounded-2xl p-3 border border-white/10">
            <div className="text-[11px] font-bold text-emerald-300/80">點擊加入標準牌（萬 / 筒 / 索 / 番子）</div>
            <div className="flex flex-wrap gap-1">
              {ALL_STANDARD_TILES.map((t) => (
                <MahjongTile key={t} tile={t} size="xs" onClick={() => addTile(t)} />
              ))}
            </div>
            <div className="text-[11px] font-bold text-amber-300/80 pt-1">點擊切換花牌（春夏秋冬 · 梅蘭菊竹）</div>
            <div className="flex flex-wrap gap-1.5">
              {BONUS_TILES.map((fl) => (
                <MahjongTile
                  key={fl}
                  tile={fl}
                  size="xs"
                  highlighted={flowers.includes(fl) ? 'wait' : 'none'}
                  onClick={() => toggleFlower(fl)}
                />
              ))}
            </div>
          </div>

          {/* Context Flags */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <label className="flex flex-col gap-1 bg-black/25 rounded-xl p-2 border border-white/10">
              <span className="text-[10px] text-emerald-200/65">門風</span>
              <select
                value={seatWind}
                onChange={(e) => setSeatWind(Number(e.target.value) as SeatIndex)}
                className="bg-transparent text-white font-bold focus:outline-none"
              >
                {WINDS.map((w, i) => (
                  <option key={w} value={i} className="bg-slate-900">
                    {WIND_ZH[w]}位 ({i + 1}花)
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 bg-black/25 rounded-xl p-2 border border-white/10">
              <span className="text-[10px] text-emerald-200/65">圈風</span>
              <select
                value={roundWind}
                onChange={(e) => setRoundWind(e.target.value as WindId)}
                className="bg-transparent text-white font-bold focus:outline-none"
              >
                {WINDS.map((w) => (
                  <option key={w} value={w} className="bg-slate-900">
                    {WIND_ZH[w]}風圈
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 bg-black/25 rounded-xl p-2 border border-white/10">
              <span className="text-[10px] text-emerald-200/65">莊家連莊數 (n)</span>
              <input
                type="number"
                min={0}
                max={10}
                value={dealerStreak}
                onChange={(e) => {
                  const v = Math.max(0, Number(e.target.value));
                  setDealerStreak(v);
                  if (v > 0) setIsDealer(true);
                }}
                className="bg-transparent text-white font-bold font-mono-num focus:outline-none"
              />
            </label>

            <button
              type="button"
              onClick={() => setSelfDraw((v) => !v)}
              className={`rounded-xl p-2 border font-bold cursor-pointer ${
                selfDraw
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                  : 'bg-amber-500/15 border-amber-400/40 text-amber-200'
              }`}
            >
              {selfDraw ? '自摸 (收三家)' : '食出沖 (單家付)'}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {[
              ['莊家(2n+1)', isDealer, () => setIsDealer((v) => !v)],
              ['報聽(+5)', declaredTing, () => setDeclaredTing((v) => { if (v) setYiFa(false); return !v; })],
              ['一發(+5)', yiFa, () => setYiFa((v) => { if (!v) setDeclaredTing(true); return !v; })],
              ['天/地聽(+30)', tianDiTing, () => setTianDiTing((v) => !v)],
              ['槓摸(+2)', gangMo, () => setGangMo((v) => !v)],
              ['花摸(+2)', huaMo, () => setHuaMo((v) => !v)],
              ['搶槓(+5)', qiangGang, () => setQiangGang((v) => !v)],
              ['海底/河底(+5)', haiDi, () => setHaiDi((v) => !v)],
              ['七只牌內(+20)', withinSeven, () => setWithinSeven((v) => !v)],
            ].map(([label, active, toggle]) => (
              <button
                key={label as string}
                type="button"
                onClick={toggle as () => void}
                className={`px-2.5 py-1 rounded-lg border font-semibold cursor-pointer ${
                  active
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-black/30 text-emerald-200/75 border-white/10'
                }`}
              >
                {label as string}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* RIGHT: Live Exact Scoring OR Strategy Analysis */}
      <div className="xl:col-span-5 space-y-4">
        {/* Exact Winning Hand Result */}
        {scoreRes?.valid && (
          <div className="rounded-3xl border-2 border-amber-400/60 bg-gradient-to-br from-[#132c24] to-[#0a1915] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs text-amber-300 font-bold flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4" />
                  合法食糊牌型 · 高點法精算結果
                </div>
                <div className="text-3xl font-black text-white font-mono-num mt-1">
                  {scoreRes.totalFaan} <span className="text-base font-bold text-amber-300">番</span>
                  <span className="text-sm font-normal text-emerald-200/70 ml-2">
                    (+底{scoreRes.baseFaan} = <strong className="text-emerald-300">{scoreRes.totalWithBase}分</strong>)
                  </span>
                </div>
              </div>
              {selfDraw && (
                <div className="text-right rounded-xl bg-emerald-500/15 border border-emerald-400/35 px-3 py-1.5">
                  <div className="text-[10px] text-emerald-200/70">自摸三家共收</div>
                  <div className="text-lg font-black text-emerald-300 font-mono-num">
                    +{scoreRes.totalWithBase * 3}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              {scoreRes.items.map((it, i) => (
                <div
                  key={`${it.id}-${i}`}
                  className="flex items-center justify-between rounded-xl bg-black/30 border border-white/10 px-3.5 py-2 text-xs"
                >
                  <span className="font-bold text-emerald-50">
                    {it.name}
                    {it.count && it.count > 1 ? ` ×${it.count}` : ''}
                  </span>
                  <span className="font-mono-num font-black text-amber-300">+{it.faan} 番</span>
                </div>
              ))}
            </div>

            {scoreRes.waits.length > 0 && (
              <div className="pt-2 border-t border-white/10">
                <div className="text-[11px] text-emerald-200/70 mb-1.5">
                  聽牌總共叫 {scoreRes.waits.length} 扉：
                </div>
                <div className="flex flex-wrap gap-1">
                  {scoreRes.waits.map((w) => (
                    <MahjongTile key={w} tile={w} size="xs" highlighted={w === effectiveWinTile ? 'wait' : 'none'} />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 16-Tile Shanten & Ukeire Panel */}
        {ukeire16 && shantenInfo && (
          <div className="rounded-3xl border border-emerald-500/30 bg-[#0a1e19]/95 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-white">16張向聽與有效進張 (Ukeire)</h3>
              <span className="px-3 py-1 rounded-full bg-emerald-500 text-slate-950 font-black text-xs">
                {ukeire16.shanten === 0 ? '已聽牌！' : `${ukeire16.shanten} 向聽`}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center text-xs font-mono-num">
              <div className="rounded-xl bg-black/30 p-2 border border-white/10">
                <div className="text-[10px] text-emerald-200/60">基本形</div>
                <div className="font-bold text-white">{shantenInfo.standard}</div>
              </div>
              <div className="rounded-xl bg-black/30 p-2 border border-white/10">
                <div className="text-[10px] text-emerald-200/60">嚦咕</div>
                <div className="font-bold text-white">{shantenInfo.ligu}</div>
              </div>
              <div className="rounded-xl bg-black/30 p-2 border border-white/10">
                <div className="text-[10px] text-emerald-200/60">十六不搭</div>
                <div className="font-bold text-white">{shantenInfo.shiliubuda}</div>
              </div>
              <div className="rounded-xl bg-black/30 p-2 border border-white/10">
                <div className="text-[10px] text-emerald-200/60">十三么</div>
                <div className="font-bold text-white">{shantenInfo.shisanyao}</div>
              </div>
            </div>
            <div>
              <div className="text-xs text-emerald-200/80 mb-2">
                有效進張 / 聽牌（共 <strong className="text-emerald-300 font-mono-num">{ukeire16.totalRemaining}</strong> 枚，{ukeire16.distinctTypes} 種）：
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ukeire16.improvingTiles.map((u) => (
                  <div key={u.tile} className="flex flex-col items-center gap-0.5">
                    <MahjongTile tile={u.tile} size="xs" />
                    <span className="text-[10px] font-mono-num text-emerald-300 font-bold">×{u.remaining}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 17-Tile Non-Winning Hand -> Live Coach EV Analysis! */}
        {discardReport17 && <CoachPanel report={discardReport17} />}

        {!scoreRes?.valid && !ukeire16 && !discardReport17 && (
          <div className="rounded-3xl border border-emerald-500/20 bg-[#0a1d18]/90 p-6 text-center text-xs text-emerald-200/70">
            請加入滿 <strong>16 張</strong> 查看向聽與聽張，或滿 <strong>17 張</strong> 進行精準計番與最佳切牌 EV 分析。
          </div>
        )}
      </div>
    </div>
  );
};
