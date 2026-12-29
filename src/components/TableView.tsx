/**
 * Interactive 4-Player HK-Style Taiwanese 16-Tile Mahjong Table with Live AI Coach.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Eye,
  EyeOff,
  FastForward,
  Flame,
  History,
  Play,
  RotateCcw,
  Scissors,
  Sparkles,
  Trophy,
} from 'lucide-react';
import {
  analyzeCallOptions,
  analyzeDiscardOptions,
  computeAccuracyScore,
  type CallOption,
} from '../engine/coach';
import {
  buildCoachContext,
  canSeatSelfDrawHu,
  createNewHand,
  executeDiscard,
  executeSelfDrawHu,
  executeSelfKong,
  getSelfKongOptions,
  getTingDiscardCandidates,
  resolveHumanClaim,
  seatWindOf,
  stepBotTurn,
  type GameState,
  type PlayerState,
} from '../engine/game';
import type { RulesConfig } from '../engine/rulesConfig';
import {
  TILE_SHORT_ZH,
  WIND_ZH,
  WINDS,
  type SeatIndex,
  type StandardTileId,
} from '../engine/tiles';
import { CoachPanel } from './CoachPanel';
import { MahjongTile } from './MahjongTile';

interface TableViewProps {
  config: RulesConfig;
  gameState: GameState;
  setGameState: React.Dispatch<React.SetStateAction<GameState>>;
  onOpenReplay: () => void;
  onHandFinished: (state: GameState) => void;
}

export const TableView: React.FC<TableViewProps> = ({
  config,
  gameState,
  setGameState,
  onOpenReplay,
  onHandFinished,
}) => {
  const [coachEnabled, setCoachEnabled] = useState(true);
  const [autoDiscardOnTing, setAutoDiscardOnTing] = useState(true);
  const [tingMode, setTingMode] = useState(false);
  const [hoveredCoachTile, setHoveredCoachTile] = useState<StandardTileId | null>(null);
  const [botSpeedMs, setBotSpeedMs] = useState<number>(360);
  const [notifiedHandNumber, setNotifiedHandNumber] = useState<number>(0);

  // Sync updated rules config into active gameState
  useEffect(() => {
    setGameState((prev) => ({ ...prev, config }));
  }, [config, setGameState]);

  // Notify parent when hand ends so replay history is archived
  useEffect(() => {
    if (gameState.phase === 'hand_over' && gameState.handNumber !== notifiedHandNumber) {
      setNotifiedHandNumber(gameState.handNumber);
      onHandFinished(gameState);
    }
  }, [gameState, notifiedHandNumber, onHandFinished]);

  // Auto-step AI bots when it is a bot's turn
  useEffect(() => {
    if (gameState.phase !== 'await_discard') return;
    if (gameState.players[gameState.activeSeat].isHuman) return;

    const timer = window.setTimeout(() => {
      setGameState((prev) => stepBotTurn(prev));
    }, botSpeedMs);
    return () => window.clearTimeout(timer);
  }, [gameState, botSpeedMs, setGameState]);

  const human = gameState.players[0];
  const isHumanTurn = gameState.phase === 'await_discard' && gameState.activeSeat === 0;
  const canSelfHu = isHumanTurn && canSeatSelfDrawHu(gameState, 0);

  // Auto-discard newly drawn tile after declaring 聽牌 (報聽), pausing immediately on self-draw Hu!
  useEffect(() => {
    if (!autoDiscardOnTing) return;
    if (!isHumanTurn || !human.declaredTing || canSelfHu) return;
    const drawn = gameState.lastDrawnTile;
    if (!drawn || !human.concealed.includes(drawn)) return;

    const timer = window.setTimeout(() => {
      setGameState((prev) => {
        if (prev.phase !== 'await_discard' || prev.activeSeat !== 0) return prev;
        if (!prev.players[0].declaredTing || canSeatSelfDrawHu(prev, 0)) return prev;
        const tileToCut = prev.lastDrawnTile;
        if (!tileToCut || !prev.players[0].concealed.includes(tileToCut)) return prev;
        return executeDiscard(prev, 0, tileToCut, false);
      });
    }, Math.max(220, botSpeedMs));

    return () => window.clearTimeout(timer);
  }, [autoDiscardOnTing, isHumanTurn, human.declaredTing, human.concealed, canSelfHu, gameState.lastDrawnTile, botSpeedMs, setGameState]);
  const selfKongs = useMemo(
    () => (isHumanTurn ? getSelfKongOptions(gameState, 0) : []),
    [gameState, isHumanTurn],
  );
  const tingCandidates = useMemo(
    () => (isHumanTurn ? getTingDiscardCandidates(gameState, 0) : []),
    [gameState, isHumanTurn],
  );

  // Live AI Coach EV report (computed on demand when it's human's turn or claim)
  const discardReport = useMemo(() => {
    if (!coachEnabled || !isHumanTurn) return null;
    return analyzeDiscardOptions(buildCoachContext(gameState, 0, 'balanced'));
  }, [coachEnabled, isHumanTurn, gameState]);

  const callReport = useMemo(() => {
    if (!coachEnabled || gameState.phase !== 'await_claim' || !gameState.pendingClaim) return null;
    const p = gameState.pendingClaim;
    if (p.canHu) return null;
    const opts: CallOption[] = [{ kind: 'pass', labelZh: '過水', tile: p.tile }];
    if (p.canPung) opts.push({ kind: 'pung', labelZh: `碰 ${TILE_SHORT_ZH[p.tile]}`, tile: p.tile });
    if (p.canMingKong) opts.push({ kind: 'ming_kong', labelZh: `明槓 ${TILE_SHORT_ZH[p.tile]}`, tile: p.tile });
    for (const c of p.chowOptions) {
      opts.push({
        kind: 'chow',
        labelZh: `上 ${c.map((x) => TILE_SHORT_ZH[x]).join('')}`,
        tile: p.tile,
        chowTiles: c,
      });
    }
    return analyzeCallOptions(buildCoachContext(gameState, 0, 'balanced'), opts);
  }, [coachEnabled, gameState]);

  const evalByTile = useMemo(() => {
    const map = new Map<StandardTileId, { ev: number; danger: number; isBest: boolean; isSafe: boolean }>();
    if (!discardReport) return map;
    for (const c of discardReport.candidates) {
      map.set(c.tile, {
        ev: c.netEv,
        danger: c.safety.dangerScore,
        isBest: c.tile === discardReport.bestDiscard.tile,
        isSafe: c.tile === discardReport.safestDiscard.tile && discardReport.stance === 'full_fold',
      });
    }
    return map;
  }, [discardReport]);

  const handleDiscardClick = (tile: StandardTileId) => {
    if (!isHumanTurn) return;
    // Enforce 食換
    if (tile === human.lastClaimForbiddenDiscard) return;
    // If already Ting, can only discard the newly drawn tile!
    if (human.declaredTing && gameState.lastDrawnTile && tile !== gameState.lastDrawnTile) return;
    if (tingMode && !tingCandidates.includes(tile)) return;

    const doTing = tingMode;
    setTingMode(false);
    setGameState((prev) => executeDiscard(prev, 0, tile, doTing));
  };

  const canCutLa = gameState.laDebts.some((d) => d.debtor === 0 && d.streakCount >= 3);

  const handleNextHand = (cutLa = false) => {
    setTingMode(false);
    setGameState((prev) =>
      createNewHand({
        prevState: prev,
        config,
        cutLaForSeat: cutLa ? 0 : undefined,
      }),
    );
  };

  const handleResetMatch = () => {
    setTingMode(false);
    setNotifiedHandNumber(0);
    setGameState(createNewHand({ config }));
  };

  const renderOpponentCard = (p: PlayerState, positionLabel: string) => {
    const isActive = gameState.activeSeat === p.seat && gameState.phase !== 'hand_over';
    const isDealer = gameState.dealerSeat === p.seat;
    const windChar = WIND_ZH[WINDS[seatWindOf(p.seat, gameState.dealerSeat)]!];
    const heroOwesThem = gameState.laDebts.find((d) => d.debtor === 0 && d.creditor === p.seat);
    const theyOweHero = gameState.laDebts.find((d) => d.debtor === p.seat && d.creditor === 0);

    return (
      <div
        className={`rounded-2xl border p-2.5 transition-all ${
          isActive
            ? 'bg-emerald-950/85 border-amber-400/70 shadow-[0_0_20px_rgba(251,191,36,0.2)]'
            : 'bg-black/35 border-emerald-500/20'
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
              {windChar}
            </span>
            <span className="text-xs font-bold text-white truncate">{p.name}</span>
            {isDealer && (
              <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-extrabold">
                莊{gameState.dealerStreak > 0 ? `+${gameState.dealerStreak}` : ''}
              </span>
            )}
            {p.declaredTing && (
              <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white text-[10px] font-extrabold animate-pulse">
                報聽
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 font-mono-num text-xs">
            <span className="text-[10px] text-emerald-200/60">{positionLabel}</span>
            <span className={p.score >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-400 font-bold'}>
              {p.score >= 0 ? `+${p.score}` : p.score}
            </span>
          </div>
        </div>

        {/* La badges */}
        {(heroOwesThem || theyOweHero) && (
          <div className="flex flex-wrap gap-1 mb-1.5">
            {heroOwesThem && (
              <span className="px-1.5 py-0.5 rounded bg-rose-500/25 border border-rose-500/40 text-rose-200 text-[10px] font-bold">
                被拉{heroOwesThem.streakCount}口 ({heroOwesThem.amount}分)
              </span>
            )}
            {theyOweHero && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold">
                拉對方{theyOweHero.streakCount}口 ({theyOweHero.amount}分)
              </span>
            )}
          </div>
        )}

        {/* Open Melds & Flowers */}
        {(p.melds.length > 0 || p.flowers.length > 0) && (
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            {p.melds.map((m, mi) => (
              <div key={mi} className="inline-flex gap-0.5 bg-black/35 p-0.5 rounded border border-white/10">
                {m.tiles.map((t, ti) => (
                  <MahjongTile
                    key={ti}
                    tile={t}
                    size="xs"
                    faceDown={m.kind === 'an_kong' && ti > 0 && ti < 3 && gameState.phase !== 'hand_over'}
                  />
                ))}
              </div>
            ))}
            {p.flowers.length > 0 && (
              <div className="inline-flex items-center gap-0.5 bg-amber-500/10 px-1 py-0.5 rounded border border-amber-400/25">
                {p.flowers.map((fl, fi) => (
                  <MahjongTile key={fi} tile={fl} size="xs" />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Discard River */}
        <div className="flex flex-wrap gap-1 min-h-[42px] bg-black/25 rounded-lg p-1.5 border border-white/5">
          {p.discards.length === 0 ? (
            <span className="text-[10px] text-emerald-200/35 self-center mx-auto">尚無捨牌</span>
          ) : (
            p.discards.map((t, di) => (
              <MahjongTile
                key={di}
                tile={t}
                size="xs"
                sideways={p.declaredTing && di === p.tingDiscardIndex}
                highlighted={
                  gameState.lastDiscard?.seat === p.seat && di === p.discards.length - 1 ? 'drawn' : 'none'
                }
              />
            ))
          )}
        </div>
      </div>
    );
  };

  // Separate newly drawn tile on right for ergonomic reading
  const heroTilesWithDraw = useMemo(() => {
    const tiles = [...human.concealed];
    if (isHumanTurn && gameState.lastDrawnTile) {
      const idx = tiles.lastIndexOf(gameState.lastDrawnTile);
      if (idx >= 0) {
        tiles.splice(idx, 1);
        return { main: tiles, drawn: gameState.lastDrawnTile };
      }
    }
    return { main: tiles, drawn: null as StandardTileId | null };
  }, [human.concealed, isHumanTurn, gameState.lastDrawnTile]);

  const handAccuracy = useMemo(
    () => computeAccuracyScore(gameState.decisionHistory),
    [gameState.decisionHistory],
  );

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
      {/* LEFT / CENTER: 4-Player Mahjong Table */}
      <div className="xl:col-span-8 flex flex-col gap-3">
        {/* Top Table Status Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/25 bg-[#0a1e19]/90 px-4 py-2.5">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="px-2.5 py-1 rounded-lg bg-amber-400/15 border border-amber-400/35 text-amber-300 text-xs font-extrabold">
              {WIND_ZH[WINDS[gameState.roundWindIndex]!]}風圈 · 第 {gameState.handNumber} 局
            </span>
            <span className="text-xs text-emerald-100/85 font-mono-num">
              牌牆剩餘 <strong className="text-emerald-300 text-sm">{gameState.wall.length}</strong> 張
              <span className="text-[10px] text-emerald-300/60 ml-1">(無尾牌)</span>
            </span>
            <span className="text-xs text-emerald-100/75 font-mono-num">
              底 {config.baseFaan} 番 {config.enableLaKick ? '· 拉踢開啟' : '· 單局結算'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCoachEnabled((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                coachEnabled
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                  : 'bg-black/30 border-white/15 text-emerald-200/60 hover:text-white'
              }`}
            >
              {coachEnabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              {coachEnabled ? 'AI 教練：開啟' : '盲打模式 (覆盤看分)'}
            </button>

            <button
              type="button"
              onClick={() => setAutoDiscardOnTing((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                autoDiscardOnTing
                  ? 'bg-amber-400/15 border-amber-400/45 text-amber-200'
                  : 'bg-black/30 border-white/15 text-emerald-200/60 hover:text-white'
              }`}
              title="宣告聽牌（報聽）後自動打出非胡張摸牌，自摸或他家出沖會自動暫停"
            >
              <BellRing className="w-3.5 h-3.5" />
              {autoDiscardOnTing ? '報聽自動切：開' : '報聽自動切：關'}
            </button>

            <button
              type="button"
              onClick={() => setBotSpeedMs((s) => (s === 360 ? 100 : 360))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-black/30 border border-white/15 text-emerald-200/80 hover:text-white cursor-pointer"
              title="切換電腦出牌速度"
            >
              <FastForward className="w-3.5 h-3.5" />
              {botSpeedMs === 100 ? '極速' : '標準'}
            </button>

            <button
              type="button"
              onClick={handleResetMatch}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-black/30 border border-white/15 text-emerald-200/80 hover:text-white cursor-pointer"
              title="重開新牌局"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重開
            </button>
          </div>
        </div>

        {/* Felt Table Area */}
        <div className="mahjong-felt rounded-3xl border-2 border-emerald-700/50 p-3.5 shadow-2xl space-y-3">
          {/* Top Seat: Seat 2 (對家) */}
          <div className="max-w-xl mx-auto">{renderOpponentCard(gameState.players[2], '對家')}</div>

          {/* Middle Row: Seat 3 (上家 Left) & Seat 1 (下家 Right) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {renderOpponentCard(gameState.players[3], '上家')}
            {renderOpponentCard(gameState.players[1], '下家')}
          </div>

          {/* Hero Discard River & Event Feed */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch">
            <div className="md:col-span-8 rounded-2xl bg-black/30 border border-emerald-400/20 p-2.5">
              <div className="flex items-center justify-between text-[11px] text-emerald-200/75 mb-1.5">
                <span>自家牌河 (第 {gameState.totalTableDiscards} 巡張)</span>
                {human.declaredTing && (
                  <span className="text-amber-300 font-bold">已報聽 · 鎖定手牌 (+5番)</span>
                )}
              </div>
              <div className="flex flex-wrap gap-1 min-h-[44px]">
                {human.discards.length === 0 ? (
                  <span className="text-[11px] text-emerald-200/35 self-center mx-auto">尚未打出牌</span>
                ) : (
                  human.discards.map((t, di) => (
                    <MahjongTile
                      key={di}
                      tile={t}
                      size="xs"
                      sideways={human.declaredTing && di === human.tingDiscardIndex}
                    />
                  ))
                )}
              </div>
            </div>

            <div className="md:col-span-4 rounded-2xl bg-black/40 border border-white/10 p-2.5 max-h-[115px] overflow-y-auto space-y-1">
              <div className="text-[10px] font-bold text-emerald-300/70 uppercase tracking-wider">牌局記錄</div>
              {gameState.logs
                .slice(-8)
                .reverse()
                .map((log) => (
                  <div
                    key={log.id}
                    className={`text-[11px] leading-snug ${
                      log.tone === 'win'
                        ? 'text-amber-300 font-bold'
                        : log.tone === 'cash'
                          ? 'text-emerald-300 font-semibold'
                          : log.tone === 'alert'
                            ? 'text-rose-300 font-semibold'
                            : 'text-emerald-100/75'
                    }`}
                  >
                    {log.text}
                  </div>
                ))}
            </div>
          </div>

          {/* Pending Claim Action Bar (Hu / Pung / Kong / Chow / Pass) */}
          {gameState.phase === 'await_claim' && gameState.pendingClaim && (
            <div className="rounded-2xl border-2 border-amber-400/70 bg-[#1a1608]/95 p-3.5 shadow-xl flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <MahjongTile tile={gameState.pendingClaim.tile} size="sm" highlighted="drawn" />
                <div>
                  <div className="text-sm font-extrabold text-amber-300">
                    {gameState.players[gameState.pendingClaim.discarder].name}{' '}
                    {gameState.pendingClaim.isQiangGang ? '加槓可搶槓！' : `打出 ${TILE_SHORT_ZH[gameState.pendingClaim.tile]}`}
                  </div>
                  <div className="text-xs text-amber-100/75">請選擇鳴牌動作或過水保留門清</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {gameState.pendingClaim.canHu && (
                  <button
                    type="button"
                    onClick={() => setGameState((prev) => resolveHumanClaim(prev, 'hu'))}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 font-black text-sm shadow-lg hover:brightness-110 cursor-pointer"
                  >
                    🏆 食糊！
                  </button>
                )}
                {gameState.pendingClaim.canMingKong && (
                  <button
                    type="button"
                    onClick={() => setGameState((prev) => resolveHumanClaim(prev, 'ming_kong'))}
                    className="px-3.5 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 cursor-pointer"
                  >
                    明槓 (+1番)
                  </button>
                )}
                {gameState.pendingClaim.canPung && (
                  <button
                    type="button"
                    onClick={() => setGameState((prev) => resolveHumanClaim(prev, 'pung'))}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs hover:bg-emerald-500 cursor-pointer"
                  >
                    碰 {TILE_SHORT_ZH[gameState.pendingClaim.tile]}
                  </button>
                )}
                {gameState.pendingClaim.chowOptions.map((c, ci) => (
                  <button
                    key={ci}
                    type="button"
                    onClick={() => setGameState((prev) => resolveHumanClaim(prev, 'chow', c))}
                    className="px-3 py-2 rounded-xl bg-teal-600 text-white font-bold text-xs hover:bg-teal-500 cursor-pointer"
                  >
                    上 {c.map((x) => TILE_SHORT_ZH[x]).join('')}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setGameState((prev) => resolveHumanClaim(prev, 'pass'))}
                  className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/20 text-emerald-100 font-bold text-xs hover:bg-white/20 cursor-pointer"
                >
                  過水
                </button>
              </div>
            </div>
          )}

          {/* Hero Control Bar (Self-Draw Hu / Ting / An-Kong / Add-Kong) */}
          {isHumanTurn && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-black/35 border border-emerald-400/25 px-3.5 py-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500 text-slate-950 font-extrabold">
                  {WIND_ZH[WINDS[seatWindOf(0, gameState.dealerSeat)]!]}位 · 你
                </span>
                {gameState.dealerSeat === 0 && (
                  <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 font-extrabold">
                    莊家 (2n+1={2 * gameState.dealerStreak + 1}番)
                  </span>
                )}
                <span className="font-mono-num font-bold text-emerald-300">
                  總分 {human.score >= 0 ? `+${human.score}` : human.score}
                </span>
                <span className="text-emerald-200/70 hidden sm:inline">
                  {tingMode
                    ? '🔔 請點擊高亮牌張以宣告聽牌！'
                    : human.declaredTing
                      ? canSelfHu
                        ? '🏆 自摸可食糊！請點擊「自摸食糊」'
                        : autoDiscardOnTing
                          ? '已報聽：自動摸切中（自摸/食糊將自動暫停）'
                          : '已報聽：請切出剛摸入的牌'
                      : '請點擊一張手牌切出'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canSelfHu && (
                  <button
                    type="button"
                    onClick={() => setGameState((prev) => executeSelfDrawHu(prev, 0))}
                    className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 font-black text-xs shadow-lg hover:brightness-110 cursor-pointer animate-bounce"
                  >
                    🏆 自摸食糊！
                  </button>
                )}

                {selfKongs.map((k) => (
                  <button
                    key={`${k.kind}-${k.tile}`}
                    type="button"
                    onClick={() => setGameState((prev) => executeSelfKong(prev, 0, k.kind, k.tile))}
                    className="px-3 py-1.5 rounded-xl bg-amber-500/25 border border-amber-400/60 text-amber-200 font-bold text-xs hover:bg-amber-500/35 cursor-pointer"
                  >
                    {k.kind === 'an_kong'
                      ? `暗槓 ${TILE_SHORT_ZH[k.tile]} (+${config.enableInstantCash ? '15現金' : '2番'})`
                      : `加槓 ${TILE_SHORT_ZH[k.tile]}`}
                  </button>
                ))}

                {tingCandidates.length > 0 && !human.declaredTing && (
                  <button
                    type="button"
                    onClick={() => setTingMode((v) => !v)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
                      tingMode
                        ? 'bg-rose-500 text-white border-rose-300'
                        : 'bg-amber-400/20 text-amber-300 border-amber-400/50 hover:bg-amber-400/30'
                    }`}
                  >
                    <BellRing className="w-3.5 h-3.5" />
                    {tingMode ? '取消報聽' : '宣告聽牌 (+5番)'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Hero Open Melds & Flowers */}
          {(human.melds.length > 0 || human.flowers.length > 0) && (
            <div className="flex flex-wrap items-center gap-2.5 px-1">
              {human.melds.map((m, mi) => (
                <div key={mi} className="inline-flex gap-0.5 bg-black/40 p-1 rounded-lg border border-emerald-400/25">
                  {m.tiles.map((t, ti) => (
                    <MahjongTile key={ti} tile={t} size="sm" />
                  ))}
                  <span className="text-[9px] text-emerald-300/70 self-end px-1">
                    {m.kind === 'an_kong' ? '暗槓' : m.kind === 'chow' ? '上' : m.kind === 'pung' ? '碰' : '明槓'}
                  </span>
                </div>
              ))}
              {human.flowers.length > 0 && (
                <div className="inline-flex items-center gap-1 bg-amber-500/10 px-2 py-1 rounded-lg border border-amber-400/30">
                  <span className="text-[10px] text-amber-300 font-bold mr-0.5">花牌</span>
                  {human.flowers.map((fl, fi) => (
                    <MahjongTile key={fi} tile={fl} size="xs" />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Hero 16/17-Tile Hand Rack */}
          <div className="rounded-2xl bg-black/35 border border-emerald-400/25 px-3 pt-4 pb-3 overflow-x-auto">
            <div className="flex items-end justify-center gap-1 min-w-max">
              {heroTilesWithDraw.main.map((tile, i) => {
                const evInfo = coachEnabled ? evalByTile.get(tile) : undefined;
                const isTingAllowed = !tingMode || tingCandidates.includes(tile);
                const isDisabled =
                  !isHumanTurn ||
                  tile === human.lastClaimForbiddenDiscard ||
                  (human.declaredTing && Boolean(heroTilesWithDraw.drawn)) ||
                  !isTingAllowed;

                const highlight =
                  hoveredCoachTile === tile
                    ? 'wait'
                    : tingMode && tingCandidates.includes(tile)
                      ? 'wait'
                      : evInfo?.isBest
                        ? 'best'
                        : evInfo?.isSafe
                          ? 'safe'
                          : evInfo && evInfo.danger >= 40
                            ? 'danger'
                            : 'none';

                return (
                  <MahjongTile
                    key={`${tile}-${i}`}
                    tile={tile}
                    size="md"
                    disabled={isDisabled}
                    highlighted={highlight}
                    badgeText={
                      evInfo?.isBest
                        ? '最佳'
                        : evInfo?.isSafe
                          ? '安全'
                          : evInfo && evInfo.danger >= 40
                            ? `危${evInfo.danger}%`
                            : undefined
                    }
                    badgeTone={evInfo?.isBest ? 'emerald' : evInfo?.isSafe ? 'sky' : 'rose'}
                    onClick={() => handleDiscardClick(tile)}
                  />
                );
              })}

              {/* Separated Newly Drawn Tile */}
              {heroTilesWithDraw.drawn && (
                <div className="ml-3 pl-3 border-l border-amber-400/35">
                  {(() => {
                    const tile = heroTilesWithDraw.drawn;
                    const evInfo = coachEnabled ? evalByTile.get(tile) : undefined;
                    const isTingAllowed = !tingMode || tingCandidates.includes(tile);
                    return (
                      <MahjongTile
                        tile={tile}
                        size="md"
                        disabled={!isHumanTurn || !isTingAllowed}
                        highlighted={
                          hoveredCoachTile === tile
                            ? 'wait'
                            : evInfo?.isBest
                              ? 'best'
                              : evInfo && evInfo.danger >= 40
                                ? 'danger'
                                : 'drawn'
                        }
                        badgeText={evInfo?.isBest ? '模切最佳' : '剛摸'}
                        badgeTone={evInfo?.isBest ? 'emerald' : 'amber'}
                        onClick={() => handleDiscardClick(tile)}
                      />
                    );
                  })()}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Hand Over Settlement Banner */}
        {gameState.phase === 'hand_over' && gameState.handOver && (
          <div className="rounded-3xl border-2 border-amber-400/60 bg-gradient-to-br from-[#122922] to-[#0a1814] p-5 shadow-2xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
                  <Trophy className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-amber-300">
                    {gameState.handOver.outcome === 'draw'
                      ? '本局流局（牌牆摸盡）'
                      : gameState.handOver.outcome === 'flower_win'
                        ? `${gameState.players[gameState.handOver.winner!].name} · ${gameState.handOver.flowerWinLabel}！`
                        : `${gameState.players[gameState.handOver.winner!].name} ${
                            gameState.handOver.discarder === null ? '自摸食糊！' : '食出沖！'
                          }`}
                  </h3>
                  <p className="text-xs text-emerald-200/75">
                    {gameState.handOver.scoreResult
                      ? `合共 ${gameState.handOver.scoreResult.totalFaan} 番 + 底 ${gameState.handOver.scoreResult.baseFaan} 番 = ${gameState.handOver.scoreResult.totalWithBase} 分`
                      : gameState.handOver.laEvents.join(' · ')}
                  </p>
                </div>
              </div>

              {/* Human Hand Accuracy Pill */}
              <div className="flex items-center gap-2 rounded-2xl bg-black/35 border border-emerald-400/30 px-3.5 py-2">
                <div className="text-right">
                  <div className="text-[10px] text-emerald-200/65">本局你的 AI 評級</div>
                  <div className="text-sm font-black text-emerald-300 font-mono-num">
                    {handAccuracy.score} 分 · 損失 {handAccuracy.totalEvLoss}
                  </div>
                </div>
                <span className="w-9 h-9 rounded-xl bg-emerald-500 text-slate-950 font-black text-lg flex items-center justify-center">
                  {handAccuracy.grade}
                </span>
              </div>
            </div>

            {/* Winning Hand Tiles + Faan Breakdown */}
            {gameState.handOver.outcome === 'win' && gameState.handOver.winner !== undefined && gameState.handOver.scoreResult && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-1.5 bg-black/30 rounded-xl p-2.5 border border-white/10">
                  {gameState.players[gameState.handOver.winner].melds.map((m, mi) => (
                    <div key={mi} className="inline-flex gap-0.5 mr-2">
                      {m.tiles.map((t, ti) => (
                        <MahjongTile key={ti} tile={t} size="xs" />
                      ))}
                    </div>
                  ))}
                  {gameState.players[gameState.handOver.winner].concealed.map((t, i) => (
                    <MahjongTile
                      key={i}
                      tile={t}
                      size="xs"
                      highlighted={t === gameState.handOver?.winningTile ? 'wait' : 'none'}
                    />
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {gameState.handOver.scoreResult.items.map((item, i) => (
                    <div
                      key={`${item.id}-${i}`}
                      className="flex items-center justify-between rounded-xl bg-black/30 border border-emerald-500/20 px-3 py-1.5 text-xs"
                    >
                      <span className="text-emerald-100 font-semibold">
                        {item.name}
                        {item.count && item.count > 1 ? ` ×${item.count}` : ''}
                      </span>
                      <span className="font-mono-num font-bold text-amber-300">+{item.faan}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* La/Kick Settlement Events */}
            {gameState.handOver.laEvents.length > 0 && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-3 py-2 text-xs text-amber-200 flex flex-wrap gap-2">
                <Flame className="w-4 h-4 shrink-0 text-amber-400" />
                <span>{gameState.handOver.laEvents.join(' ｜ ')}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onOpenReplay}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 font-bold text-xs hover:bg-emerald-500/30 cursor-pointer"
              >
                <History className="w-4 h-4" />
                查看本局牌譜覆盤
              </button>
              {canCutLa && (
                <button
                  type="button"
                  onClick={() => handleNextHand(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-500/25 border border-rose-400/50 text-rose-200 font-bold text-xs hover:bg-rose-500/35 cursor-pointer"
                >
                  <Scissors className="w-4 h-4" />
                  三口斬拉並開下一局
                </button>
              )}
              <button
                type="button"
                onClick={() => handleNextHand(false)}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 text-slate-950 font-black text-xs shadow-lg hover:brightness-110 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                開始下一局
              </button>
            </div>
          </div>
        )}
      </div>

      {/* RIGHT SIDEBAR: Live AI Strategy Coach */}
      <div className="xl:col-span-4 space-y-3">
        {coachEnabled ? (
          <CoachPanel
            report={discardReport}
            callReport={callReport}
            onHighlightTile={setHoveredCoachTile}
          />
        ) : (
          <div className="rounded-2xl border border-emerald-500/25 bg-[#0a1d18]/90 p-5 text-center space-y-2.5">
            <Sparkles className="w-7 h-7 mx-auto text-amber-300" />
            <h4 className="text-sm font-bold text-white">盲打實戰測試中</h4>
            <p className="text-xs text-emerald-200/70 leading-relaxed">
              AI 教練已隱藏即時提示，但仍在背景記錄你的每一手切牌與鳴牌決策。完局後可立即進入「牌譜覆盤」檢視每手 EV 損失與失誤診斷！
            </p>
            <div className="pt-2 font-mono-num text-xs text-emerald-300">
              本局已記錄 {gameState.decisionHistory.length} 手決策
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
