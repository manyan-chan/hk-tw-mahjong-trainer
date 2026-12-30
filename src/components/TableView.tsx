/**
 * Mahjong Soul (雀魂) Inspired 4-Sided Square Online Mahjong Table with Live AI Strategy Coach.
 * Features:
 * - Lacquered wood rim + deep velvet jade felt + Center Compass Hub with 4 active turn glow bars
 * - 4 directional 6-per-row discard rivers with bouncing gold latest-discard pointer
 * - Face-down opponent tile racks, side open melds & flowers, Majsoul character badges & La tags
 * - Dramatic animated calligraphic callout overlays (碰 / 上 / 槓 / 聽牌 / 一台花)
 * - Floating Majsoul-style action buttons directly above the 3D upright hero rack
 * - Full-screen-within-table 和了 / 流局 settlement overlay + expandable widescreen table when Coach is hidden
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  BellRing,
  Brain,
  ChevronDown,
  ChevronUp,
  Dices,
  Eye,
  EyeOff,
  FastForward,
  Flame,
  Hand,
  History,
  Play,
  RotateCcw,
  Scissors,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import {
  analyzeCallOptions,
  analyzeDiscardOptions,
  computeAccuracyScore,
  evaluateSecondSwapDecision,
  recommendSwapTiles,
  type CallOption,
} from '../engine/coach';
import {
  buildCoachContext,
  buildVisibleCounts,
  canSeatSelfDrawHu,
  createNewHand,
  executeDiscard,
  executeSelfDrawHu,
  executeSelfKong,
  executeTileSwap,
  finishSwapPhase,
  getSelfKongOptions,
  getTingDiscardCandidates,
  isSeatSelfDrawFuriten,
  resolveHumanClaim,
  roundWindTile,
  seatWindOf,
  startNextSwapRound,
  stepBotTurn,
  type GameState,
  type PlayerState,
} from '../engine/game';
import { findWinningWaits } from '../engine/handDecomposer';
import type { RulesConfig } from '../engine/rulesConfig';
import { scoreWinningHand } from '../engine/scoring';
import {
  TILE_SHORT_ZH,
  WIND_ZH,
  WINDS,
  tileToIndex,
  type SeatIndex,
  type StandardTileId,
} from '../engine/tiles';
import { CoachPanel } from './CoachPanel';
import { MahjongTile } from './MahjongTile';

interface TableViewProps {
  config: RulesConfig;
  onChangeConfig?: (next: RulesConfig) => void;
  gameState: GameState;
  setGameState: React.Dispatch<React.SetStateAction<GameState>>;
  onOpenReplay: () => void;
  onHandFinished: (state: GameState) => void;
}

const AVATAR_META: Record<SeatIndex, { glyph: string; gradient: string; shortName: string }> = {
  0: { glyph: '龍', gradient: 'from-amber-400 to-orange-600', shortName: '自家' },
  1: { glyph: '強', gradient: 'from-sky-400 to-blue-600', shortName: '阿強' },
  2: { glyph: '玲', gradient: 'from-rose-400 to-pink-600', shortName: '阿玲' },
  3: { glyph: '明', gradient: 'from-emerald-400 to-teal-700', shortName: '阿明' },
};

interface CalloutBanner {
  id: number;
  label: string;
  actor: string;
  tone: 'gold' | 'emerald' | 'rose' | 'cyan';
}

interface WaitTilePreview {
  tile: StandardTileId;
  remaining: number;
  ronFaan: number;
  selfDrawFaan: number;
  previouslyDiscarded: boolean;
}

interface TenpaiWaitSummary {
  waits: WaitTilePreview[];
  totalRemaining: number; // Remaining unseen copies across WINNABLE (non-discarded) waits only
  winnableWaitCount: number;
  isTianDiTing: boolean;
  hasAnyFuriten: boolean;
  allFuriten: boolean;
}

export const TableView: React.FC<TableViewProps> = ({
  config,
  onChangeConfig,
  gameState,
  setGameState,
  onOpenReplay,
  onHandFinished,
}) => {
  const [coachEnabled, setCoachEnabled] = useState(true);
  const [autoDiscardOnTing, setAutoDiscardOnTing] = useState(true);
  const [tingMode, setTingMode] = useState(false);
  const [hoveredCoachTile, setHoveredCoachTile] = useState<StandardTileId | null>(null);
  const [hoveredHandTile, setHoveredHandTile] = useState<StandardTileId | null>(null);
  const [selectedSwapIndices, setSelectedSwapIndices] = useState<number[]>([]);
  const [selectedDiscard, setSelectedDiscard] = useState<{ key: string; tile: StandardTileId } | null>(null);
  const [mobileCoachOpen, setMobileCoachOpen] = useState(false);
  const [waitsPanelCollapsed, setWaitsPanelCollapsed] = useState(false);
  const [botSpeedMs, setBotSpeedMs] = useState<number>(360);
  const [notifiedHandNumber, setNotifiedHandNumber] = useState<number>(0);
  const [callout, setCallout] = useState<CalloutBanner | null>(null);
  const [showLogDrawer, setShowLogDrawer] = useState(false);
  const [peekTableOnOver, setPeekTableOnOver] = useState(false);

  // Track viewport size & touch capability for iPhone portrait / landscape ergonomics
  const [viewport, setViewport] = useState(() => {
    if (typeof window === 'undefined') return { width: 1280, height: 800, isTouch: false };
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      isTouch: window.matchMedia?.('(pointer: coarse)').matches ?? false,
    };
  });
  const [twoTapDiscard, setTwoTapDiscard] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(pointer: coarse)').matches ?? window.innerWidth < 900;
  });

  useEffect(() => {
    const update = () => {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
        isTouch: window.matchMedia?.('(pointer: coarse)').matches ?? false,
      });
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  const isNarrowPortrait = viewport.width < 560;
  const isShortLandscape = viewport.height <= 500 && viewport.width > viewport.height;
  const isCompactTable = isNarrowPortrait || isShortLandscape || viewport.width < 768;

  // Sync updated rules config into active gameState
  useEffect(() => {
    setGameState((prev) => ({ ...prev, config }));
  }, [config, setGameState]);

  // Reset peek modal & hover/selection preview flags on new hand or turn changes
  useEffect(() => {
    if (gameState.phase !== 'hand_over') setPeekTableOnOver(false);
  }, [gameState.phase, gameState.handNumber]);

  useEffect(() => {
    setHoveredHandTile(null);
    setSelectedDiscard(null);
  }, [gameState.turnNumber, gameState.phase, gameState.handNumber, tingMode]);

  useEffect(() => {
    setSelectedSwapIndices([]);
  }, [gameState.handNumber, gameState.phase, gameState.swapState?.round, gameState.swapState?.step]);

  // Notify parent when hand ends so replay history is archived
  useEffect(() => {
    if (gameState.phase === 'hand_over' && gameState.handNumber !== notifiedHandNumber) {
      setNotifiedHandNumber(gameState.handNumber);
      onHandFinished(gameState);
    }
  }, [gameState, notifiedHandNumber, onHandFinished]);

  // Trigger brief Majsoul calligraphic callout overlay on dramatic actions
  useEffect(() => {
    const last = gameState.logs[gameState.logs.length - 1];
    if (!last) return;
    let label = '';
    let tone: CalloutBanner['tone'] = 'gold';
    if (last.text.includes('宣告【天/地聽')) { label = '天地聽！'; tone = 'rose'; }
    else if (last.text.includes('宣告【聽牌')) { label = '聽牌！'; tone = 'rose'; }
    else if (last.text.includes('開暗槓')) { label = '暗槓！'; tone = 'gold'; }
    else if (last.text.includes('明槓【') || last.text.includes('加槓【')) { label = '槓！'; tone = 'gold'; }
    else if (last.text.includes(' 碰【')) { label = '碰！'; tone = 'emerald'; }
    else if (last.text.includes(' 上【')) { label = '上！'; tone = 'cyan'; }
    else if (last.text.includes('一台花')) { label = '一台花！'; tone = 'gold'; }
    else if (last.text.includes('四家跟打生張')) { label = '四家跟打！'; tone = 'rose'; }
    else if (last.text.includes('三家圍打')) { label = '圍打賠三家！'; tone = 'rose'; }
    else if (last.text.includes('八仙過海')) { label = '八仙過海！'; tone = 'gold'; }
    else if (last.text.includes('七搶一')) { label = '七搶一！'; tone = 'gold'; }

    if (!label) return;
    const actor = last.text.split(' ')[0]?.replace(/^💰|^🔔|^🌸/u, '').trim() || '';
    setCallout({ id: last.id, label, actor, tone });
    const t = window.setTimeout(() => setCallout((cur) => (cur?.id === last.id ? null : cur)), 1300);
    return () => window.clearTimeout(t);
  }, [gameState.logs]);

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
  const isSwapSelecting = gameState.phase === 'await_swap' && gameState.swapState?.step === 'selecting';
  const isSwapDecidingSecond = gameState.phase === 'await_swap' && gameState.swapState?.step === 'between_swaps';
  const isHumanTurn = gameState.phase === 'await_discard' && gameState.activeSeat === 0;
  const canSelfHu = isHumanTurn && canSeatSelfDrawHu(gameState, 0);
  const selfHuBlockedByFuriten = isHumanTurn && isSeatSelfDrawFuriten(gameState, 0);

  const swapRecommendation = useMemo(() => {
    if (!isSwapSelecting || !gameState.swapState) return null;
    return recommendSwapTiles({
      concealed16: human.concealed,
      swapCount: gameState.swapState.swapCount,
      seatWind: seatWindOf(0, gameState.dealerSeat),
      roundWind: roundWindTile(gameState.roundWindIndex),
      revealedFlowers: human.flowers,
    });
  }, [
    isSwapSelecting,
    gameState.swapState,
    human.concealed,
    human.flowers,
    gameState.dealerSeat,
    gameState.roundWindIndex,
  ]);

  const secondSwapAdvice = useMemo(() => {
    if (!isSwapDecidingSecond) return null;
    return evaluateSecondSwapDecision({
      concealed16: human.concealed,
      seatWind: seatWindOf(0, gameState.dealerSeat),
      roundWind: roundWindTile(gameState.roundWindIndex),
      revealedFlowers: human.flowers,
    });
  }, [
    isSwapDecidingSecond,
    human.concealed,
    human.flowers,
    gameState.dealerSeat,
    gameState.roundWindIndex,
  ]);

  const handleToggleSwapIndex = (idx: number) => {
    if (!isSwapSelecting || !gameState.swapState) return;
    const limit = gameState.swapState.swapCount;
    setSelectedSwapIndices((prev) => {
      if (prev.includes(idx)) return prev.filter((i) => i !== idx);
      if (prev.length >= limit) return prev;
      return [...prev, idx].sort((a, b) => a - b);
    });
  };

  const handleConfirmSwap = () => {
    if (!isSwapSelecting || !gameState.swapState) return;
    if (selectedSwapIndices.length !== gameState.swapState.swapCount) return;
    setGameState((prev) => executeTileSwap(prev, selectedSwapIndices));
    setSelectedSwapIndices([]);
  };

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

  const visibleCountsForHero = useMemo(
    () => buildVisibleCounts(gameState, 0),
    [gameState],
  );

  // Build exact wait summary (tiles, unseen remaining counts, furiten flags, and ron/self-draw faan)
  const buildWaitSummary = useMemo(() => {
    return (
      hand16: readonly StandardTileId[],
      asTing: boolean,
      asTianDiTing: boolean,
      extraDiscardedTile?: StandardTileId,
    ): TenpaiWaitSummary | null => {
      const waits = findWinningWaits(hand16, human.melds);
      if (waits.length === 0) return null;
      const mySeatWind = seatWindOf(0, gameState.dealerSeat);
      const rWind = roundWindTile(gameState.roundWindIndex);
      const isDealer = gameState.dealerSeat === 0;
      const discardedSet = new Set(human.discardHistory);
      if (extraDiscardedTile) discardedSet.add(extraDiscardedTile);

      let totalRemaining = 0;
      let winnableWaitCount = 0;
      let hasAnyFuriten = false;
      const items: WaitTilePreview[] = waits.map((w) => {
        const remaining = Math.max(0, 4 - visibleCountsForHero[tileToIndex(w)]!);
        const previouslyDiscarded = config.strictFuriten && discardedSet.has(w);
        if (previouslyDiscarded) {
          hasAnyFuriten = true;
        } else {
          winnableWaitCount++;
          totalRemaining += remaining;
        }
        const testConcealed = [...hand16, w];
        const baseCtx = {
          concealed: testConcealed,
          declaredMelds: human.melds,
          winningTile: w,
          seatWind: mySeatWind,
          roundWind: rWind,
          isDealer,
          dealerStreak: gameState.dealerStreak,
          revealedFlowers: human.flowers,
          declaredTing: asTing,
          tianDiTing: asTianDiTing,
          totalTableDiscards: gameState.totalTableDiscards,
          config,
        };
        const ronFaan = scoreWinningHand({ ...baseCtx, selfDraw: false }).totalFaan;
        const selfDrawFaan = scoreWinningHand({ ...baseCtx, selfDraw: true }).totalFaan;
        return { tile: w, remaining, ronFaan, selfDrawFaan, previouslyDiscarded };
      });

      return {
        waits: items,
        totalRemaining,
        winnableWaitCount,
        isTianDiTing: asTianDiTing,
        hasAnyFuriten,
        allFuriten: winnableWaitCount === 0,
      };
    };
  }, [
    human.melds,
    human.flowers,
    human.discardHistory,
    gameState.dealerSeat,
    gameState.roundWindIndex,
    gameState.dealerStreak,
    gameState.totalTableDiscards,
    visibleCountsForHero,
    config,
  ]);

  // Hover-to-preview waits for every discard tile that reaches Tenpai (including Furiten warning!) on hero's turn
  const tenpaiPreviewByDiscard = useMemo(() => {
    const map = new Map<StandardTileId, TenpaiWaitSummary>();
    if (!isHumanTurn || human.declaredTing) return map;
    const isTianDi = human.discards.length === 0 && !gameState.anyMeldOrKongOccurred;
    const uniqueConcealed = [...new Set(human.concealed)];
    for (const cutTile of uniqueConcealed) {
      const idx = human.concealed.indexOf(cutTile);
      if (idx < 0) continue;
      const after16 = human.concealed.slice(0, idx).concat(human.concealed.slice(idx + 1));
      const summary = buildWaitSummary(after16, tingMode, tingMode && isTianDi, cutTile);
      if (summary) map.set(cutTile, summary);
    }
    return map;
  }, [
    isHumanTurn,
    human.declaredTing,
    human.discards.length,
    human.concealed,
    gameState.anyMeldOrKongOccurred,
    tingMode,
    buildWaitSummary,
  ]);

  // Persistent live waiting-tiles panel when hero is in 聽牌 (or silent tenpai between turns)
  const activeTenpaiWaits = useMemo(() => {
    if (gameState.phase === 'hand_over') return null;
    const expected16Len = (5 - human.melds.length) * 3 + 1;
    let hand16: StandardTileId[] | null = null;
    if (human.concealed.length === expected16Len) {
      hand16 = human.concealed;
    } else if (isHumanTurn && human.declaredTing && gameState.lastDrawnTile) {
      const idx = human.concealed.lastIndexOf(gameState.lastDrawnTile);
      if (idx >= 0 && human.concealed.length - 1 === expected16Len) {
        hand16 = human.concealed.slice(0, idx).concat(human.concealed.slice(idx + 1));
      }
    }
    if (!hand16) return null;
    return buildWaitSummary(hand16, human.declaredTing, human.declaredTianDiTing);
  }, [
    gameState.phase,
    gameState.lastDrawnTile,
    human.concealed,
    human.melds.length,
    human.declaredTing,
    human.declaredTianDiTing,
    isHumanTurn,
    buildWaitSummary,
  ]);

  const activePreviewTile = hoveredHandTile ?? selectedDiscard?.tile ?? null;
  const hoveredWaitPreview = activePreviewTile ? tenpaiPreviewByDiscard.get(activePreviewTile) ?? null : null;

  // Live AI Coach EV report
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
    if (
      human.lastClaimForbiddenDiscards.includes(tile) &&
      human.concealed.some((t) => !human.lastClaimForbiddenDiscards.includes(t))
    ) {
      return;
    }
    if (human.declaredTing && gameState.lastDrawnTile && tile !== gameState.lastDrawnTile) return;
    if (tingMode && !tingCandidates.includes(tile)) return;

    const doTing = tingMode;
    setTingMode(false);
    setHoveredHandTile(null);
    setSelectedDiscard(null);
    setGameState((prev) => executeDiscard(prev, 0, tile, doTing));
  };

  // On touchscreens (or when 2-tap confirm is enabled), 1st tap raises & previews the tile, 2nd tap discards it
  const handleTileDiscardTap = (key: string, tile: StandardTileId) => {
    if (!isHumanTurn) return;
    if (twoTapDiscard) {
      if (selectedDiscard?.key === key) {
        handleDiscardClick(tile);
      } else {
        setSelectedDiscard({ key, tile });
      }
      return;
    }
    handleDiscardClick(tile);
  };

  const canCutLa = gameState.laDebts.some((d) => d.debtor === 0 && d.streakCount >= 3);

  const handleNextHand = (cutLa = false) => {
    setTingMode(false);
    setPeekTableOnOver(false);
    setSelectedDiscard(null);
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
    setPeekTableOnOver(false);
    setSelectedDiscard(null);
    setNotifiedHandNumber(0);
    setGameState(createNewHand({ config }));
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

  /** Renders a Majsoul-style character badge with Wind medallion, Dealer badge, Ting aura, and La debt tag. */
  const renderAvatarPlate = (p: PlayerState, compact = false) => {
    const isActive = gameState.activeSeat === p.seat && gameState.phase !== 'hand_over';
    const isDealer = gameState.dealerSeat === p.seat;
    const windChar = WIND_ZH[WINDS[seatWindOf(p.seat, gameState.dealerSeat)]!];
    const meta = AVATAR_META[p.seat];
    const heroOwesThem = gameState.laDebts.find((d) => d.debtor === 0 && d.creditor === p.seat);
    const theyOweHero = gameState.laDebts.find((d) => d.debtor === p.seat && d.creditor === 0);
    const pendingLaNet = gameState.laDebts.reduce(
      (sum, d) => sum + (d.creditor === p.seat ? d.amount : d.debtor === p.seat ? -d.amount : 0),
      0,
    );
    const netInclLa = p.score + pendingLaNet;
    const mini = compact || isCompactTable;

    return (
      <div
        className={`inline-flex items-center backdrop-blur-md border transition-all ${
          mini ? 'gap-1.5 rounded-xl px-1.5 py-0.5' : 'gap-2 rounded-2xl px-2.5 py-1.5'
        } ${
          isActive
            ? 'bg-amber-950/75 border-amber-400/80 shadow-[0_0_14px_rgba(251,191,36,0.35)]'
            : p.declaredTing
              ? 'bg-rose-950/65 border-rose-400/65 shadow-[0_0_12px_rgba(244,63,94,0.28)]'
              : 'bg-black/55 border-amber-200/15'
        }`}
      >
        <div
          className={`relative shrink-0 rounded-full bg-gradient-to-br ${meta.gradient} flex items-center justify-center text-white font-black shadow-md ring-2 ${
            mini ? 'w-6 h-6 text-[11px]' : 'w-8 h-8 text-sm'
          } ${isActive ? 'ring-amber-300' : 'ring-white/25'}`}
        >
          {meta.glyph}
          <span
            className={`absolute -bottom-1 -right-1 rounded-full bg-slate-950 border border-amber-300/70 font-black text-amber-300 flex items-center justify-center ${
              mini ? 'w-3.5 h-3.5 text-[8px]' : 'w-4 h-4 text-[9px]'
            }`}
          >
            {windChar}
          </span>
        </div>

        <div className="min-w-0 leading-tight">
          <div className="flex items-center gap-1">
            <span
              className={`font-extrabold text-white truncate ${
                mini ? 'text-[10px] max-w-[56px]' : 'text-xs max-w-[140px]'
              }`}
            >
              {mini ? meta.shortName : p.name}
            </span>
            {isDealer && (
              <span className="px-1 py-[0.5px] rounded bg-amber-400 text-slate-950 text-[8px] sm:text-[9px] font-black">
                莊{gameState.dealerStreak > 0 ? `+${gameState.dealerStreak}` : ''}
              </span>
            )}
            {p.declaredTing && (
              <span className="px-1 py-[0.5px] rounded bg-rose-500 text-white text-[8px] sm:text-[9px] font-black animate-pulse">
                聽
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 mt-0.5 flex-wrap">
            <span
              className={`font-mono-num font-bold ${mini ? 'text-[10px]' : 'text-[11px]'} ${
                p.score >= 0 ? 'text-emerald-300' : 'text-rose-400'
              }`}
            >
              {p.score >= 0 ? `+${p.score}` : p.score}
            </span>
            {pendingLaNet !== 0 && !isNarrowPortrait && (
              <span
                className={`font-mono-num text-[9px] font-bold px-1 rounded bg-white/10 ${
                  netInclLa >= 0 ? 'text-amber-200' : 'text-rose-300'
                }`}
                title="已結算分數 + 未結算拉數淨值"
              >
                含拉{netInclLa >= 0 ? `+${netInclLa}` : netInclLa}
              </span>
            )}
            {heroOwesThem && (
              <span className="px-1 rounded bg-rose-500/30 border border-rose-400/50 text-rose-200 text-[8px] sm:text-[9px] font-bold">
                被拉{heroOwesThem.streakCount}({heroOwesThem.amount})
              </span>
            )}
            {theyOweHero && (
              <span className="px-1 rounded bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 text-[8px] sm:text-[9px] font-bold">
                拉{theyOweHero.streakCount}({theyOweHero.amount})
              </span>
            )}
          </div>
        </div>
      </div>
    );
  };

  /** Renders a clean discard river (adapts tile size & column count to portrait/landscape phones vs desktop). */
  const renderRiver = (p: PlayerState, maxCols = 6) => {
    const effectiveCols = isNarrowPortrait ? Math.min(maxCols, 4) : maxCols;
    const tileSize = isCompactTable ? 'xxs' : 'xs';
    const rows: { tile: StandardTileId; index: number }[][] = [];
    for (let i = 0; i < p.discards.length; i += effectiveCols) {
      rows.push(
        p.discards.slice(i, i + effectiveCols).map((tile, offset) => ({
          tile,
          index: i + offset,
        })),
      );
    }

    return (
      <div
        className={`flex flex-col rounded-lg sm:rounded-xl bg-black/20 border border-emerald-200/10 ${
          isShortLandscape
            ? 'gap-[2px] min-w-[128px] min-h-[26px] p-0.5'
            : isCompactTable
              ? isNarrowPortrait
                ? 'gap-[2px] min-w-[88px] min-h-[36px] p-1'
                : 'gap-[2px] min-w-[128px] min-h-[40px] p-1'
              : 'gap-[3px] min-w-[189px] min-h-[78px] p-1.5'
        }`}
      >
        {rows.map((row, ri) => (
          <div key={ri} className={`flex items-end ${isCompactTable ? 'gap-[2px]' : 'gap-[3px]'}`}>
            {row.map(({ tile, index }) => {
              const isLast = gameState.lastDiscard?.seat === p.seat && index === p.discards.length - 1;
              return (
                <MahjongTile
                  key={`${tile}-${index}`}
                  tile={tile}
                  size={tileSize}
                  variant="flat"
                  sideways={p.declaredTing && index === p.tingDiscardIndex}
                  latestDiscard={isLast}
                  highlighted={isLast ? 'drawn' : 'none'}
                />
              );
            })}
          </div>
        ))}
      </div>
    );
  };

  /** Renders open melds + flower chips for a seat cleanly on their table corner. */
  const renderMeldsAndFlowers = (p: PlayerState, align: 'left' | 'right' = 'right') => {
    if (p.melds.length === 0 && p.flowers.length === 0) return null;
    const tileSize = isCompactTable ? 'xxs' : 'xs';
    return (
      <div className={`flex flex-wrap items-center gap-1 sm:gap-1.5 ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
        {p.melds.map((m, mi) => (
          <div key={mi} className="inline-flex gap-[1px] bg-black/35 p-[2px] rounded-md border border-amber-200/15">
            {m.tiles.map((t, ti) => (
              <MahjongTile
                key={ti}
                tile={t}
                size={tileSize}
                variant="flat"
                faceDown={m.kind === 'an_kong' && ti > 0 && ti < 3 && gameState.phase !== 'hand_over'}
              />
            ))}
          </div>
        ))}
        {p.flowers.length > 0 && (
          <div className="inline-flex items-center gap-[1px] sm:gap-[2px] bg-amber-400/15 px-1 sm:px-1.5 py-[1px] sm:py-[2px] rounded-md border border-amber-400/35">
            {p.flowers.map((fl, fi) => (
              <MahjongTile key={fi} tile={fl} size={tileSize} variant="flat" />
            ))}
          </div>
        )}
      </div>
    );
  };

  /** Compact visual green tile backs representing opponent concealed hand count (desktop only to preserve mobile screen space). */
  const renderOpponentBackRow = (count: number, orientation: 'horizontal' | 'vertical') => {
    if (isCompactTable) return null;
    const shown = Math.min(count, orientation === 'horizontal' ? 16 : 13);
    if (orientation === 'horizontal') {
      return (
        <div className="hidden lg:flex items-center justify-center gap-[2px]">
          {Array.from({ length: shown }).map((_, i) => (
            <div
              key={i}
              className="w-[18px] h-[25px] rounded-[3px] border border-emerald-300/30"
              style={{
                background: 'linear-gradient(160deg, #1a8c6c 0%, #0d5e48 70%, #073f30 100%)',
                boxShadow: 'inset 0 -2px 0 #e5dac2, 0 2px 4px rgba(0,0,0,0.45)',
              }}
            />
          ))}
        </div>
      );
    }
    return (
      <div className="hidden lg:flex flex-col items-center justify-center gap-[2px]">
        {Array.from({ length: shown }).map((_, i) => (
          <div
            key={i}
            className="w-[22px] h-[14px] rounded-[3px] border border-emerald-300/30"
            style={{
              background: 'linear-gradient(90deg, #1a8c6c 0%, #0d5e48 75%, #073f30 100%)',
              boxShadow: 'inset -2px 0 0 #e5dac2, 0 1px 3px rgba(0,0,0,0.45)',
            }}
          />
        ))}
      </div>
    );
  };

  const p0 = gameState.players[0]; // Bottom (Hero)
  const p1 = gameState.players[1]; // Right (下家)
  const p2 = gameState.players[2]; // Top (對家)
  const p3 = gameState.players[3]; // Left (上家)

  const activeTurnSeat = gameState.phase !== 'hand_over' ? gameState.activeSeat : -1;
  const totalPendingLa = gameState.laDebts.reduce((s, d) => s + d.amount, 0);

  return (
    <div className={`grid grid-cols-1 gap-2.5 lg:gap-4 items-start ${coachEnabled ? 'xl:grid-cols-12' : 'max-w-[1160px] mx-auto'}`}>
      {/* LEFT / MAIN STAGE: Mahjong Soul Square Online Table */}
      <div className={`${coachEnabled ? 'xl:col-span-8' : 'col-span-1'} flex flex-col gap-1.5 sm:gap-2.5 min-w-0`}>
        {/* Slim Top Controls Strip — single horizontal row on mobile/landscape */}
        <div className="flex items-center justify-between gap-1.5 sm:gap-2 rounded-xl sm:rounded-2xl border border-amber-300/20 bg-[#081713]/90 px-2 sm:px-3.5 py-1 sm:py-2 shadow-lg overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <span className="px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md sm:rounded-lg bg-gradient-to-r from-amber-400/20 to-amber-500/10 border border-amber-400/40 text-amber-300 text-[11px] sm:text-xs font-black whitespace-nowrap">
              {WIND_ZH[WINDS[gameState.roundWindIndex]!]} · 第{gameState.handNumber}局
            </span>
            <span className="hidden md:inline text-[11px] text-emerald-100/75 font-mono-num whitespace-nowrap">
              底 {config.baseFaan} 番 {config.enableLaKick ? '· 拉踢制' : '· 單局制'} · 無尾牌
              {config.enableTileSwap ? ' · 換牌制' : ''}
            </span>
            {gameState.phase === 'hand_over' && peekTableOnOver && (
              <button
                type="button"
                onClick={() => setPeekTableOnOver(false)}
                className="px-2 py-1 rounded-lg bg-amber-400 text-slate-950 font-black text-[11px] sm:text-xs whitespace-nowrap cursor-pointer"
              >
                返回結算
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {onChangeConfig && (
              <button
                type="button"
                onClick={() => onChangeConfig({ ...config, enableTileSwap: !config.enableTileSwap })}
                className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold border transition whitespace-nowrap cursor-pointer ${
                  config.enableTileSwap
                    ? 'bg-purple-500/20 border-purple-400/50 text-purple-200'
                    : 'bg-black/40 border-white/15 text-emerald-200/60 hover:text-white'
                }`}
                title="開局換牌制：擲骰 1–3 點換 3 張、4/5/6 點換 4/5/6 張（第1次必換，第2次由莊家決定；下局生效或按重開立即套用）"
              >
                <ArrowLeftRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                <span>{config.enableTileSwap ? '換牌開' : '換牌關'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setCoachEnabled((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold border transition whitespace-nowrap cursor-pointer ${
                coachEnabled
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                  : 'bg-black/40 border-white/15 text-emerald-200/70 hover:text-white'
              }`}
            >
              {coachEnabled ? <Eye className="w-3 h-3 sm:w-3.5 sm:h-3.5" /> : <EyeOff className="w-3 h-3 sm:w-3.5 sm:h-3.5" />}
              <span>{coachEnabled ? '教練開' : '盲打'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setTwoTapDiscard((v) => !v);
                setSelectedDiscard(null);
              }}
              className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold border transition whitespace-nowrap cursor-pointer ${
                twoTapDiscard
                  ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                  : 'bg-black/40 border-white/15 text-emerald-200/60 hover:text-white'
              }`}
              title="手機防誤觸模式：點第1下舉起預覽，再點第2下確認打出"
            >
              <Hand className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              <span>{twoTapDiscard ? '雙擊切' : '單擊切'}</span>
            </button>

            <button
              type="button"
              onClick={() => setAutoDiscardOnTing((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold border transition whitespace-nowrap cursor-pointer ${
                autoDiscardOnTing
                  ? 'bg-amber-400/15 border-amber-400/45 text-amber-200'
                  : 'bg-black/40 border-white/15 text-emerald-200/60 hover:text-white'
              }`}
              title="宣告聽牌（報聽）後自動打出非胡張摸牌，自摸或他家出沖會自動暫停"
            >
              <BellRing className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              <span>{autoDiscardOnTing ? '自動切' : '手動切'}</span>
            </button>

            <button
              type="button"
              onClick={() => setBotSpeedMs((s) => (s === 360 ? 110 : 360))}
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-semibold bg-black/40 border border-white/15 text-emerald-200/80 hover:text-white whitespace-nowrap cursor-pointer"
            >
              <FastForward className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              {botSpeedMs === 110 ? '極速' : '標準'}
            </button>

            <button
              type="button"
              onClick={handleResetMatch}
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-semibold bg-black/40 border border-white/15 text-emerald-200/80 hover:text-white whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              重開
            </button>
          </div>
        </div>

        {/* === MAHJONG SOUL LACQUERED WOOD RIM + JADE FELT ARENA === */}
        <div
          className={`majsoul-wood-frame relative ${
            isCompactTable ? 'rounded-[18px] p-[4px]' : 'rounded-[28px] p-[8px] sm:p-[10px]'
          }`}
        >
          <div
            className={`mahjong-felt border border-amber-300/25 relative overflow-hidden flex flex-col justify-between ${
              isShortLandscape
                ? 'rounded-[14px] p-1.5 gap-1 min-h-0'
                : isNarrowPortrait
                  ? 'rounded-[14px] p-1.5 gap-1.5 min-h-0'
                  : 'rounded-[20px] p-3 sm:p-4 gap-3 lg:min-h-[580px]'
            }`}
          >
            {/* Subtle corner gold filigree accents */}
            <div className="pointer-events-none absolute inset-1.5 sm:inset-2 rounded-[10px] sm:rounded-[14px] border border-amber-300/10" />

            {/* === CALLIGRAPHIC ACTION CALLOUT POPUP (碰 / 上 / 槓 / 聽牌!) === */}
            {callout && (
              <div
                key={callout.id}
                className="pointer-events-none absolute top-[42%] left-1/2 z-40 animate-callout"
              >
                <div
                  className={`px-5 sm:px-7 py-1.5 sm:py-2.5 rounded-2xl border-2 shadow-[0_0_40px_rgba(0,0,0,0.85)] backdrop-blur-md text-center ${
                    callout.tone === 'rose'
                      ? 'bg-gradient-to-r from-rose-900/95 via-red-800/95 to-rose-900/95 border-amber-300 text-amber-200'
                      : callout.tone === 'emerald'
                        ? 'bg-gradient-to-r from-emerald-950/95 via-emerald-800/95 to-emerald-950/95 border-emerald-300 text-emerald-100'
                        : callout.tone === 'cyan'
                          ? 'bg-gradient-to-r from-cyan-950/95 via-teal-800/95 to-cyan-950/95 border-cyan-300 text-cyan-100'
                          : 'bg-gradient-to-r from-amber-950/95 via-amber-700/95 to-amber-950/95 border-amber-300 text-amber-100'
                  }`}
                >
                  <div className="text-[9px] sm:text-[10px] font-bold tracking-widest opacity-80">{callout.actor}</div>
                  <div className="text-xl sm:text-3xl font-black tracking-wider drop-shadow-[0_2px_6px_rgba(0,0,0,0.8)]">
                    {callout.label}
                  </div>
                </div>
              </div>
            )}

            {/* === 1. TOP EDGE: 對家 (Seat 2) === */}
            <div className="relative z-10 flex flex-col items-center gap-1 sm:gap-2">
              <div className="w-full flex items-center justify-between gap-1.5">
                <div className="flex-1 hidden sm:block" />
                <div className="flex items-center gap-2 justify-center">
                  {renderAvatarPlate(p2, isCompactTable)}
                </div>
                <div className="flex-1 flex justify-end min-w-0">
                  {renderMeldsAndFlowers(p2, 'right')}
                </div>
              </div>
              {renderOpponentBackRow(p2.concealed.length, 'horizontal')}
            </div>

            {/* === 2. MIDDLE 3-COLUMN ARENA (上家 Left | Center Compass + Top/Bottom Rivers | 下家 Right) === */}
            <div
              className={`relative z-10 grid items-center my-auto ${
                isCompactTable
                  ? 'grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-1'
                  : 'grid-cols-1 md:grid-cols-12 gap-2.5'
              }`}
            >
              {/* LEFT SIDE: 上家 (Seat 3) */}
              <div className={`${isCompactTable ? '' : 'md:col-span-4'} flex flex-col gap-1 sm:gap-2 items-start min-w-0`}>
                <div className="flex items-center gap-1 sm:gap-2 flex-wrap">
                  {renderAvatarPlate(p3, true)}
                  {renderMeldsAndFlowers(p3, 'left')}
                </div>
                <div className="flex items-center gap-1 sm:gap-2 w-full">
                  {renderOpponentBackRow(p3.concealed.length, 'vertical')}
                  <div className={`flex-1 flex ${isCompactTable ? 'justify-start' : 'justify-start md:justify-end'}`}>
                    {renderRiver(p3, isNarrowPortrait ? 4 : 6)}
                  </div>
                </div>
              </div>

              {/* CENTER CORE: Top River (p2) + Center Compass Hub + Bottom River (p0) */}
              <div className={`${isCompactTable ? '' : 'md:col-span-4'} flex flex-col items-center ${isShortLandscape ? 'gap-0.5' : 'gap-1 sm:gap-2'}`}>
                {/* 對家 Discard River */}
                {renderRiver(p2, isNarrowPortrait ? 5 : 6)}

                {/* MAHJONG SOUL CENTER COMPASS HUB */}
                <div
                  className={`majsoul-compass relative rounded-xl sm:rounded-2xl border-2 border-amber-400/45 flex flex-col items-center justify-between select-none ${
                    isNarrowPortrait
                      ? 'w-[104px] h-[84px] p-1'
                      : isShortLandscape
                        ? 'w-[144px] h-[62px] px-1.5 py-0.5'
                        : 'w-[186px] h-[142px] p-2'
                  }`}
                >
                  {/* Top Edge: 對家 Seat Wind & Score */}
                  <div
                    className={`w-full flex items-center justify-center gap-1 font-mono-num rounded transition-all ${
                      isShortLandscape ? 'text-[8px] leading-none py-0' : isCompactTable ? 'text-[8px] px-1 py-0' : 'text-[10px] px-2 py-0.5'
                    } ${
                      activeTurnSeat === 2
                        ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/70 font-black'
                        : 'text-emerald-200/65'
                    }`}
                  >
                    <span className="font-bold text-amber-300">
                      {WIND_ZH[WINDS[seatWindOf(2, gameState.dealerSeat)]!]}
                    </span>
                    <span>{p2.score >= 0 ? `+${p2.score}` : p2.score}</span>
                  </div>

                  {/* Middle Row: Left (上家) | Round & Wall Core | Right (下家) */}
                  <div className="w-full flex items-center justify-between gap-0.5 my-auto">
                    <div
                      className={`flex flex-col items-center justify-center rounded font-mono-num transition-all ${
                        isCompactTable ? 'px-0.5 py-0 text-[8px] leading-tight' : 'px-1.5 py-1 text-[10px]'
                      } ${
                        activeTurnSeat === 3
                          ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/70 font-black'
                          : 'text-emerald-200/65'
                      }`}
                    >
                      <span className="font-bold text-amber-300">
                        {WIND_ZH[WINDS[seatWindOf(3, gameState.dealerSeat)]!]}
                      </span>
                      {!isNarrowPortrait && !isShortLandscape && <span>{p3.score >= 0 ? `+${p3.score}` : p3.score}</span>}
                    </div>

                    {/* Center Round + Giant Gold Wall Counter */}
                    <div className="text-center px-0.5">
                      {!isShortLandscape && (
                        <div className={`font-black text-amber-300 tracking-wide ${isCompactTable ? 'text-[9px]' : 'text-[11px]'}`}>
                          {WIND_ZH[WINDS[gameState.roundWindIndex]!]} {gameState.handNumber}局
                        </div>
                      )}
                      <div
                        className={`font-black font-mono-num text-white leading-none drop-shadow ${
                          isShortLandscape ? 'text-xs' : isCompactTable ? 'text-sm my-0.5' : 'text-xl my-0.5'
                        }`}
                      >
                        餘<span className="text-amber-300">{gameState.wall.length}</span>
                      </div>
                      {!isShortLandscape && (
                        <div className={`text-emerald-300/75 font-mono-num ${isCompactTable ? 'text-[8px]' : 'text-[9px]'}`}>
                          {gameState.dealerStreak > 0 ? `連${gameState.dealerStreak}` : '初莊'}
                          {totalPendingLa > 0 ? `·拉${totalPendingLa}` : ''}
                        </div>
                      )}
                    </div>

                    <div
                      className={`flex flex-col items-center justify-center rounded font-mono-num transition-all ${
                        isCompactTable ? 'px-0.5 py-0 text-[8px] leading-tight' : 'px-1.5 py-1 text-[10px]'
                      } ${
                        activeTurnSeat === 1
                          ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/70 font-black'
                          : 'text-emerald-200/65'
                      }`}
                    >
                      <span className="font-bold text-amber-300">
                        {WIND_ZH[WINDS[seatWindOf(1, gameState.dealerSeat)]!]}
                      </span>
                      {!isNarrowPortrait && !isShortLandscape && <span>{p1.score >= 0 ? `+${p1.score}` : p1.score}</span>}
                    </div>
                  </div>

                  {/* Bottom Edge: 自家 Seat Wind & Score */}
                  <div
                    className={`w-full flex items-center justify-center gap-1 font-mono-num rounded transition-all ${
                      isCompactTable ? 'text-[8px] px-1 py-0' : 'text-[10px] px-2 py-0.5'
                    } ${
                      activeTurnSeat === 0
                        ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/70 font-black'
                        : 'text-emerald-200/65'
                    }`}
                  >
                    <span className="font-bold text-amber-300">
                      {WIND_ZH[WINDS[seatWindOf(0, gameState.dealerSeat)]!]}
                    </span>
                    <span>{p0.score >= 0 ? `+${p0.score}` : p0.score}</span>
                  </div>
                </div>

                {/* 自家 Discard River */}
                {renderRiver(p0, isNarrowPortrait ? 5 : 6)}
              </div>

              {/* RIGHT SIDE: 下家 (Seat 1) */}
              <div className={`${isCompactTable ? '' : 'md:col-span-4'} flex flex-col gap-1 sm:gap-2 items-end min-w-0`}>
                <div className="flex items-center gap-1 sm:gap-2 flex-wrap justify-end">
                  {renderMeldsAndFlowers(p1, 'right')}
                  {renderAvatarPlate(p1, true)}
                </div>
                <div className="flex items-center gap-1 sm:gap-2 w-full justify-end">
                  <div className={`flex-1 flex ${isCompactTable ? 'justify-end' : 'justify-end md:justify-start'}`}>
                    {renderRiver(p1, isNarrowPortrait ? 4 : 6)}
                  </div>
                  {renderOpponentBackRow(p1.concealed.length, 'vertical')}
                </div>
              </div>
            </div>

            {/* === 3. BOTTOM EDGE: HERO (Seat 0) NAMEPLATE, MELDS, & 3D UPRIGHT HAND RACK === */}
            <div className={`relative z-10 ${isShortLandscape ? 'space-y-1 pt-0' : 'space-y-1.5 sm:space-y-2 pt-0.5 sm:pt-1'}`}>
              {!(isShortLandscape && gameState.phase === 'await_swap' && p0.melds.length === 0 && p0.flowers.length === 0) && (
                <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
                  <div className="flex items-center gap-1.5 sm:gap-2.5 flex-wrap min-w-0">
                    {renderAvatarPlate(p0, isCompactTable)}
                    {!(isShortLandscape && gameState.phase === 'await_swap') && (
                      <span className="text-[11px] sm:text-xs text-amber-100/85 bg-black/35 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full border border-white/10 truncate max-w-[260px] sm:max-w-none">
                        {isSwapSelecting && gameState.swapState
                          ? `🎲 第${gameState.swapState.round}/2輪：擲${gameState.swapState.diceRoll}點，點選${gameState.swapState.swapCount}張交換`
                          : isSwapDecidingSecond
                            ? '👑 莊家決定是否加換第 2 輪'
                            : isHumanTurn
                              ? selfHuBlockedByFuriten
                                ? '⚠️ 同張禁胡，請切牌繼續或轉聽'
                                : tingMode
                                  ? twoTapDiscard
                                    ? '🔔 點選高亮牌預覽聽張，再點一次宣告聽牌！'
                                    : '🔔 移至高亮手牌預覽聽張，點擊即可宣告聽牌！'
                                  : human.declaredTing
                                    ? canSelfHu
                                      ? '🏆 自摸可食糊！'
                                      : autoDiscardOnTing
                                        ? '已報聽 · 自動摸切中'
                                        : '已報聽 · 請切出剛摸的牌'
                                    : twoTapDiscard
                                      ? '輪到你 · 點一下預覽，再點一下打出'
                                      : tingCandidates.length > 0
                                        ? '輪到你 · 移至「聽」手牌預覽待牌'
                                        : '輪到你出牌 · 點擊一張手牌切出'
                              : gameState.phase === 'await_claim'
                                ? '可選擇鳴牌或過水'
                                : gameState.phase === 'hand_over'
                                  ? '本局已結束'
                                  : `${AVATAR_META[gameState.activeSeat].shortName} 思考中…`}
                      </span>
                    )}
                  </div>

                  {/* Hero Open Melds & Flowers on bottom-right just like Mahjong Soul */}
                  {renderMeldsAndFlowers(p0, 'right')}
                </div>
              )}

              {/* 3-in-a-row fresh-tile follow warning banner (跟打 / 圍打) */}
              {isHumanTurn &&
                config.enableInstantCash &&
                gameState.freshDiscardStreak?.count === 3 &&
                gameState.freshDiscardStreak.expectedNextSeat === 0 && (
                  <div className="rounded-xl bg-rose-950/80 border border-rose-400/70 px-3 py-1.5 text-xs text-rose-100 font-bold flex items-center justify-between gap-2 shadow-lg">
                    <span>
                      {human.concealed.includes(gameState.freshDiscardStreak.tile)
                        ? `🔥 三家連打生張【${TILE_SHORT_ZH[gameState.freshDiscardStreak.tile]}】！跟打可向首家收 5 番，不跟賠三家各 5 番！`
                        : `💸 三家連打生張【${TILE_SHORT_ZH[gameState.freshDiscardStreak.tile]}】！手牌無此張，打出他張將賠三家各 5 番`}
                    </span>
                    <MahjongTile tile={gameState.freshDiscardStreak.tile} size="xs" variant="flat" highlighted="danger" />
                  </div>
                )}

              {/* Pre-Hand Tile Swap Control Panel (換牌制: 1st mandatory, 2nd decided by 莊家) */}
              {gameState.phase === 'await_swap' && gameState.swapState && (
                <div className={`rounded-xl sm:rounded-2xl bg-[#09191c]/95 border-2 border-purple-400/65 shadow-[0_10px_32px_rgba(0,0,0,0.75)] backdrop-blur-md ${isShortLandscape ? 'px-2 py-1 space-y-1' : 'px-2.5 sm:px-3.5 py-1.5 sm:py-2.5 space-y-1.5 sm:space-y-2'}`}>
                  {/* Show last completed swap summary (so hero sees received tiles & partner read!) */}
                  {gameState.swapState.history.length > 0 && (() => {
                    const lastSwap = gameState.swapState.history[gameState.swapState.history.length - 1]!;
                    const dirZh =
                      lastSwap.direction === 'clockwise'
                        ? '順時針'
                        : lastSwap.direction === 'counterclockwise'
                          ? '逆時針'
                          : '對家互換';
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pb-1.5 border-b border-white/10 text-[10px] sm:text-[11px]">
                        <span className="text-emerald-200/90 font-semibold">
                          ✅ 第{lastSwap.round}輪完成（{dirZh}）· 收到{' '}
                          <strong className="text-amber-300">
                            {AVATAR_META[lastSwap.receivedFromSeat].shortName}
                          </strong>{' '}
                          {lastSwap.swapCount}張：
                        </span>
                        <div className="flex items-center gap-1">
                          {lastSwap.humanReceived.map((t, ri) => (
                            <MahjongTile key={`${t}-${ri}`} tile={t} size={isCompactTable ? 'xxs' : 'xs'} variant="flat" highlighted="drawn" />
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {isSwapSelecting && (
                    <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2.5">
                      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg sm:rounded-xl bg-gradient-to-r from-purple-500 to-indigo-500 text-white font-black text-[11px] sm:text-xs shadow">
                          <Dices className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                          擲{gameState.swapState.diceRoll}點→換{gameState.swapState.swapCount}張
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md bg-amber-400/20 border border-amber-400/45 text-amber-200 text-[10px] sm:text-[11px] font-bold">
                          第{gameState.swapState.round}/2輪·{gameState.swapState.round === 1 ? '必換' : '加換'}
                        </span>
                        <span className="text-[11px] sm:text-xs font-mono-num font-bold text-emerald-200">
                          已選{' '}
                          <strong
                            className={
                              selectedSwapIndices.length === gameState.swapState.swapCount
                                ? 'text-emerald-300'
                                : 'text-amber-300'
                            }
                          >
                            {selectedSwapIndices.length}
                          </strong>
                          /{gameState.swapState.swapCount}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        {coachEnabled && swapRecommendation && (
                          <button
                            type="button"
                            onClick={() => setSelectedSwapIndices(swapRecommendation.indices)}
                            className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg sm:rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 font-bold text-[11px] sm:text-xs hover:bg-emerald-500/30 cursor-pointer"
                          >
                            <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                            套用 AI
                          </button>
                        )}
                        {selectedSwapIndices.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedSwapIndices([])}
                            className="px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl bg-white/10 text-emerald-100/80 text-[11px] sm:text-xs font-semibold hover:bg-white/15 cursor-pointer"
                          >
                            重選
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={selectedSwapIndices.length !== gameState.swapState.swapCount}
                          onClick={handleConfirmSwap}
                          className={`inline-flex items-center gap-1 px-3 sm:px-4 py-1 sm:py-1.5 rounded-lg sm:rounded-xl font-black text-[11px] sm:text-xs shadow-lg transition ${
                            selectedSwapIndices.length === gameState.swapState.swapCount
                              ? 'bg-gradient-to-r from-amber-300 to-amber-500 text-slate-950 hover:brightness-110 cursor-pointer'
                              : 'bg-white/10 text-white/40 cursor-not-allowed'
                          }`}
                        >
                          <ArrowLeftRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                          確認 ({selectedSwapIndices.length}/{gameState.swapState.swapCount})
                        </button>
                      </div>
                    </div>
                  )}

                  {isSwapDecidingSecond && (
                    <div className="space-y-1.5 sm:space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                          <span className="text-[11px] sm:text-xs text-amber-100 font-bold">
                            👑 莊家決定：再換第 2 輪，還是直接開局？
                          </span>
                          {coachEnabled && secondSwapAdvice && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-[11px] font-black border ${
                                secondSwapAdvice.shouldSwapAgain
                                  ? 'bg-purple-500/25 border-purple-300/60 text-purple-100'
                                  : 'bg-emerald-500/25 border-emerald-300/60 text-emerald-100'
                              }`}
                            >
                              <Sparkles className="w-3 h-3" />
                              AI {secondSwapAdvice.headlineZh}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                          <button
                            type="button"
                            onClick={() => setGameState((prev) => startNextSwapRound(prev))}
                            className={`inline-flex items-center gap-1 px-3 sm:px-4 py-1 sm:py-1.5 rounded-lg sm:rounded-xl bg-gradient-to-r from-purple-400 to-indigo-500 text-white font-black text-[11px] sm:text-xs shadow-lg hover:brightness-110 cursor-pointer ${
                              coachEnabled && secondSwapAdvice?.shouldSwapAgain
                                ? 'ring-2 ring-amber-300'
                                : ''
                            }`}
                          >
                            <Dices className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                            {coachEnabled && secondSwapAdvice?.shouldSwapAgain ? '★ ' : ''}換第 2 輪
                          </button>
                          <button
                            type="button"
                            onClick={() => setGameState((prev) => finishSwapPhase(prev))}
                            className={`inline-flex items-center gap-1 px-3 sm:px-4 py-1 sm:py-1.5 rounded-lg sm:rounded-xl bg-gradient-to-r from-amber-300 to-amber-500 text-slate-950 font-black text-[11px] sm:text-xs shadow-lg hover:brightness-110 cursor-pointer ${
                              coachEnabled && secondSwapAdvice && !secondSwapAdvice.shouldSwapAgain
                                ? 'ring-2 ring-emerald-300'
                                : ''
                            }`}
                          >
                            <Play className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                            {coachEnabled && secondSwapAdvice && !secondSwapAdvice.shouldSwapAgain ? '★ ' : ''}直接開局
                          </button>
                        </div>
                      </div>
                      {coachEnabled && secondSwapAdvice && !isShortLandscape && (
                        <p className="text-[10px] sm:text-[11px] text-emerald-100/85 bg-black/30 rounded-xl px-2.5 py-1 border border-white/10">
                          <strong className="text-amber-300 mr-1">AI 解析：</strong>
                          {secondSwapAdvice.reasonZh}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Persistent Mahjong Soul Waiting Tiles Panel (聽牌中 / 默聽待牌面板) */}
              {activeTenpaiWaits && (
                <div className="rounded-xl sm:rounded-2xl bg-[#071613]/92 border border-amber-400/55 px-2.5 sm:px-3 py-1.5 sm:py-2 shadow-[0_6px_24px_rgba(0,0,0,0.65)] backdrop-blur-md">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
                    <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setWaitsPanelCollapsed((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-black cursor-pointer transition ${
                          human.declaredTing
                            ? 'bg-gradient-to-r from-rose-500 to-amber-500 text-slate-950 shadow'
                            : 'bg-amber-400/20 border border-amber-400/50 text-amber-200'
                        }`}
                        title="展開 / 收起待牌面板"
                      >
                        <BellRing className="w-3 h-3" />
                        {human.declaredTianDiTing ? '天/地聽中' : human.declaredTing ? '聽牌中' : '默聽待牌'}
                        {waitsPanelCollapsed ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                      <span className="text-[10px] sm:text-[11px] text-emerald-100/85 font-semibold">
                        待 <strong className="text-amber-300 font-mono-num">{activeTenpaiWaits.waits.length}</strong> 扉
                      </span>
                      <span
                        className={`px-1.5 sm:px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-black font-mono-num ${
                          activeTenpaiWaits.totalRemaining > 0
                            ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-200'
                            : 'bg-rose-500/25 border border-rose-400/50 text-rose-200'
                        }`}
                      >
                        {activeTenpaiWaits.totalRemaining > 0
                          ? `共剩 ${activeTenpaiWaits.totalRemaining} 張`
                          : '空聽 (0張)'}
                      </span>
                      {activeTenpaiWaits.allFuriten ? (
                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black">
                          ⚠️ 全振聽
                        </span>
                      ) : activeTenpaiWaits.hasAnyFuriten ? (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/25 border border-rose-400/50 text-rose-200 text-[10px] font-bold">
                          部分曾打禁胡
                        </span>
                      ) : null}
                      {human.permanentlyPassedAfterTing && !activeTenpaiWaits.allFuriten && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-400/40 text-rose-200 text-[10px] font-bold">
                          過水·限自摸
                        </span>
                      )}
                    </div>

                    {!waitsPanelCollapsed && (
                      <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
                        {activeTenpaiWaits.waits.map((w) => (
                          <div
                            key={w.tile}
                            className={`flex items-center gap-1 sm:gap-1.5 rounded-lg sm:rounded-xl px-1.5 sm:px-2 py-0.5 sm:py-1 border ${
                              w.previouslyDiscarded || w.remaining === 0
                                ? 'bg-rose-950/45 border-rose-400/45 opacity-85'
                                : 'bg-black/45 border-amber-300/25'
                            }`}
                          >
                            <MahjongTile
                              tile={w.tile}
                              size={isCompactTable ? 'xxs' : 'xs'}
                              variant="flat"
                              highlighted={w.previouslyDiscarded || w.remaining === 0 ? 'danger' : 'wait'}
                            />
                            <div className="leading-tight font-mono-num">
                              <div
                                className={`text-[10px] sm:text-[11px] font-black ${
                                  w.previouslyDiscarded
                                    ? 'text-rose-300'
                                    : w.remaining === 0
                                      ? 'text-rose-300'
                                      : w.remaining >= 3
                                        ? 'text-emerald-300'
                                        : 'text-amber-200'
                                }`}
                              >
                                {w.previouslyDiscarded ? '曾打' : `剩${w.remaining}`}
                              </div>
                              <div className="text-[9px] sm:text-[10px] text-emerald-100/70">
                                {w.ronFaan === w.selfDrawFaan
                                  ? `${w.ronFaan}番`
                                  : `${w.ronFaan}/${w.selfDrawFaan}番`}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Hero 16/17-Tile 3D Upright Hand Rack + Zero-Shift Floating Overlays */}
              <div className="relative">
                {/* Zero-Shift Floating Stack above Hand Rack: Wait Preview + Claim/Self Action Buttons + 2-Tap Confirm */}
                {((activePreviewTile && hoveredWaitPreview) ||
                  (gameState.phase === 'await_claim' && gameState.pendingClaim) ||
                  (isHumanTurn && (canSelfHu || selfKongs.length > 0 || (tingCandidates.length > 0 && !human.declaredTing))) ||
                  (twoTapDiscard && isHumanTurn && !isSwapSelecting && selectedDiscard)) && (
                  <div className="pointer-events-none absolute bottom-full left-0 right-0 mb-2 z-30 flex flex-col items-center gap-1.5">
                    {/* 1. Mahjong Soul Hover/Tap-to-Preview Waiting Tiles Popover */}
                    {activePreviewTile && hoveredWaitPreview && (
                      <div className="w-max max-w-full">
                        <div className="rounded-xl sm:rounded-2xl bg-[#061411]/96 border-2 border-amber-400/80 px-2.5 sm:px-3.5 py-2 sm:py-2.5 shadow-[0_14px_38px_rgba(0,0,0,0.88)] backdrop-blur-md space-y-1.5 sm:space-y-2">
                          <div className="flex items-center justify-between gap-2 sm:gap-3 border-b border-amber-300/20 pb-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-1.5 sm:px-2 py-0.5 rounded-md text-[9px] sm:text-[10px] font-black ${
                                  hoveredWaitPreview.allFuriten
                                    ? 'bg-rose-600 text-white'
                                    : tingMode
                                      ? 'bg-rose-500 text-white'
                                      : 'bg-amber-400 text-slate-950'
                                }`}
                              >
                                {hoveredWaitPreview.allFuriten
                                  ? '⚠️ 全待牌曾打過'
                                  : tingMode
                                    ? hoveredWaitPreview.isTianDiTing
                                      ? '天/地聽 (+30番)'
                                      : '報聽 (+5番)'
                                    : hoveredWaitPreview.hasAnyFuriten
                                      ? '聽牌（含振聽）'
                                      : '聽牌預覽'}
                              </span>
                              <span className="text-[11px] sm:text-xs font-black text-white">
                                切 <span className="text-amber-300">{TILE_SHORT_ZH[activePreviewTile]}</span>
                              </span>
                            </div>
                            <span
                              className={`font-mono-num text-[11px] sm:text-xs font-black ${
                                hoveredWaitPreview.totalRemaining > 0 ? 'text-emerald-300' : 'text-rose-400'
                              }`}
                            >
                              {hoveredWaitPreview.totalRemaining > 0
                                ? `${hoveredWaitPreview.waits.length}扉·剩${hoveredWaitPreview.totalRemaining}張`
                                : '空聽'}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-center gap-1 sm:gap-1.5">
                            {hoveredWaitPreview.waits.map((w) => (
                              <div
                                key={w.tile}
                                className={`flex flex-col items-center gap-0.5 rounded-lg sm:rounded-xl px-1.5 sm:px-2 py-1 border min-w-[44px] sm:min-w-[54px] ${
                                  w.remaining === 0
                                    ? 'bg-rose-950/45 border-rose-400/35 opacity-75'
                                    : 'bg-black/45 border-white/12'
                                }`}
                              >
                                <MahjongTile
                                  tile={w.tile}
                                  size={isCompactTable ? 'xxs' : 'xs'}
                                  variant="flat"
                                  highlighted={w.previouslyDiscarded || w.remaining === 0 ? 'danger' : 'none'}
                                />
                                <span
                                  className={`font-mono-num text-[10px] sm:text-[11px] font-black leading-none mt-0.5 ${
                                    w.previouslyDiscarded || w.remaining === 0
                                      ? 'text-rose-300'
                                      : w.remaining >= 3
                                        ? 'text-emerald-300'
                                        : 'text-amber-200'
                                  }`}
                                >
                                  {w.previouslyDiscarded ? '曾打' : `剩${w.remaining}`}
                                </span>
                                <span className="font-mono-num text-[8px] sm:text-[9px] text-emerald-100/70 leading-none">
                                  {w.ronFaan === w.selfDrawFaan
                                    ? `${w.ronFaan}番`
                                    : `${w.ronFaan}/${w.selfDrawFaan}番`}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* 2. Floating Majsoul Action Buttons (Claim / Hu / Kong / Ting) */}
                    {((gameState.phase === 'await_claim' && gameState.pendingClaim) ||
                      (isHumanTurn && (canSelfHu || selfKongs.length > 0 || (tingCandidates.length > 0 && !human.declaredTing)))) && (
                      <div className="pointer-events-auto w-full flex flex-wrap items-center justify-center sm:justify-end gap-1.5 sm:gap-2">
                        {gameState.phase === 'await_claim' && gameState.pendingClaim && (
                          <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 rounded-xl sm:rounded-2xl bg-slate-950/92 border-2 border-amber-400/75 px-2.5 sm:px-3.5 py-1.5 sm:py-2 shadow-[0_10px_32px_rgba(0,0,0,0.85)] backdrop-blur-md">
                            <div className="flex items-center gap-1.5 pr-2 border-r border-white/15">
                              <MahjongTile tile={gameState.pendingClaim.tile} size={isCompactTable ? 'xxs' : 'xs'} variant="flat" highlighted="drawn" />
                              <div className="text-[10px] sm:text-[11px] leading-tight">
                                <div className="text-amber-300 font-black">
                                  {AVATAR_META[gameState.pendingClaim.discarder].shortName}
                                  {gameState.pendingClaim.isQiangGang ? '加槓' : '打出'}
                                </div>
                                <div className="text-white font-bold">{TILE_SHORT_ZH[gameState.pendingClaim.tile]}</div>
                              </div>
                            </div>

                            {gameState.pendingClaim.canHu && (
                              <button
                                type="button"
                                onClick={() => setGameState((prev) => resolveHumanClaim(prev, 'hu'))}
                                className="px-4 sm:px-5 py-1.5 sm:py-2 rounded-xl bg-gradient-to-b from-amber-300 via-amber-400 to-orange-500 text-slate-950 font-black text-sm sm:text-base shadow-[0_0_24px_rgba(251,191,36,0.75)] hover:brightness-110 cursor-pointer animate-pulse"
                              >
                                食糊！
                              </button>
                            )}
                            {gameState.pendingClaim.canMingKong && (
                              <button
                                type="button"
                                onClick={() => setGameState((prev) => resolveHumanClaim(prev, 'ming_kong'))}
                                className="px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-gradient-to-b from-purple-400 to-purple-600 text-white font-black text-xs sm:text-sm shadow-lg hover:brightness-110 cursor-pointer"
                              >
                                槓
                              </button>
                            )}
                            {gameState.pendingClaim.canPung && (
                              <button
                                type="button"
                                onClick={() => setGameState((prev) => resolveHumanClaim(prev, 'pung'))}
                                className="px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-600 text-slate-950 font-black text-xs sm:text-sm shadow-lg hover:brightness-110 cursor-pointer"
                              >
                                碰
                              </button>
                            )}
                            {gameState.pendingClaim.chowOptions.map((c, ci) => (
                              <button
                                key={ci}
                                type="button"
                                onClick={() => setGameState((prev) => resolveHumanClaim(prev, 'chow', c))}
                                className="px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-gradient-to-b from-cyan-400 to-teal-600 text-slate-950 font-black text-xs sm:text-sm shadow-lg hover:brightness-110 cursor-pointer"
                              >
                                上 {c.map((x) => TILE_SHORT_ZH[x]).join('')}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => setGameState((prev) => resolveHumanClaim(prev, 'pass'))}
                              className="px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-white/10 border border-white/25 text-slate-100 font-bold text-xs sm:text-sm hover:bg-white/20 cursor-pointer"
                            >
                              過
                            </button>
                          </div>
                        )}

                        {isHumanTurn && (
                          <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                            {canSelfHu && (
                              <button
                                type="button"
                                onClick={() => setGameState((prev) => executeSelfDrawHu(prev, 0))}
                                className="px-5 sm:px-6 py-1.5 sm:py-2.5 rounded-xl sm:rounded-2xl bg-gradient-to-b from-amber-300 via-amber-400 to-orange-500 text-slate-950 font-black text-sm sm:text-base shadow-[0_0_28px_rgba(251,191,36,0.85)] hover:brightness-110 cursor-pointer animate-bounce"
                              >
                                🏆 自摸！
                              </button>
                            )}
                            {selfKongs.map((k) => (
                              <button
                                key={`${k.kind}-${k.tile}`}
                                type="button"
                                onClick={() => setGameState((prev) => executeSelfKong(prev, 0, k.kind, k.tile))}
                                className="px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-gradient-to-b from-purple-400 to-indigo-600 text-white font-black text-xs sm:text-sm shadow-lg border border-purple-200/40 hover:brightness-110 cursor-pointer"
                              >
                                {k.kind === 'an_kong'
                                  ? `暗槓 ${TILE_SHORT_ZH[k.tile]} (+${config.enableInstantCash ? '15' : '2番'})`
                                  : `加槓 ${TILE_SHORT_ZH[k.tile]}`}
                              </button>
                            ))}
                            {tingCandidates.length > 0 && !human.declaredTing && (
                              <button
                                type="button"
                                onClick={() => setTingMode((v) => !v)}
                                className={`inline-flex items-center gap-1 px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-black shadow-lg border cursor-pointer transition ${
                                  tingMode
                                    ? 'bg-rose-500 text-white border-rose-200'
                                    : 'bg-gradient-to-b from-rose-500 to-red-700 text-amber-100 border-amber-300/60 hover:brightness-110'
                                }`}
                              >
                                <BellRing className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                                {tingMode ? '取消報聽' : '聽牌 (+5番)'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 3. Touch 2-Tap Discard Confirmation Strip (floats cleanly without shifting hand tiles!) */}
                    {twoTapDiscard && isHumanTurn && !isSwapSelecting && selectedDiscard && (() => {
                      const evInfo = coachEnabled ? evalByTile.get(selectedDiscard.tile) : undefined;
                      return (
                        <div className="pointer-events-auto w-full flex items-center justify-between gap-2 rounded-xl bg-slate-950/95 border border-amber-400/75 px-2.5 py-1.5 shadow-[0_10px_28px_rgba(0,0,0,0.85)] backdrop-blur-md">
                          <div className="flex items-center gap-2 min-w-0 text-xs">
                            <span className="font-black text-amber-300 whitespace-nowrap">
                              已選 {TILE_SHORT_ZH[selectedDiscard.tile]}
                            </span>
                            {evInfo && (
                              <span className="font-mono-num text-[11px] text-emerald-200/90 truncate">
                                EV {evInfo.ev.toFixed(1)} · 危{evInfo.danger}%
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setSelectedDiscard(null)}
                              className="px-2.5 py-1 rounded-lg bg-white/10 text-emerald-100/80 text-xs font-bold cursor-pointer"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDiscardClick(selectedDiscard.tile)}
                              className="px-3.5 py-1 rounded-lg bg-gradient-to-r from-amber-300 to-amber-500 text-slate-950 text-xs font-black shadow cursor-pointer"
                            >
                              {tingMode ? '宣告聽牌切出' : `切出 ${TILE_SHORT_ZH[selectedDiscard.tile]}`}
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {(() => {
                  const renderMainTile = (tile: StandardTileId, i: number) => {
                    const tileKey = `main-${i}`;
                    const evInfo = coachEnabled ? evalByTile.get(tile) : undefined;
                    const previewInfo = tenpaiPreviewByDiscard.get(tile);
                    const canReachTenpai = Boolean(previewInfo);
                    const isFuritenCut = Boolean(previewInfo?.allFuriten);
                    const isSwapSelected = isSwapSelecting && selectedSwapIndices.includes(i);
                    const isDiscardSelected = !isSwapSelecting && selectedDiscard?.key === tileKey;
                    const isSwapRecommended =
                      isSwapSelecting &&
                      coachEnabled &&
                      Boolean(swapRecommendation?.indices.includes(i));
                    const isTingAllowed = !tingMode || tingCandidates.includes(tile);
                    const isForbidden =
                      human.lastClaimForbiddenDiscards.includes(tile) &&
                      human.concealed.some((t) => !human.lastClaimForbiddenDiscards.includes(t));
                    const isDisabled = isSwapSelecting
                      ? false
                      : !isHumanTurn ||
                        isForbidden ||
                        (human.declaredTing && Boolean(heroTilesWithDraw.drawn)) ||
                        !isTingAllowed;

                    const highlight = isSwapSelecting
                      ? isSwapRecommended && !isSwapSelected
                        ? 'wait'
                        : 'none'
                      : hoveredCoachTile === tile
                        ? 'wait'
                        : tingMode && tingCandidates.includes(tile)
                          ? 'wait'
                          : evInfo?.isBest
                            ? 'best'
                            : evInfo?.isSafe
                              ? 'safe'
                              : (evInfo && evInfo.danger >= 40) || isFuritenCut
                                ? 'danger'
                                : canReachTenpai
                                  ? 'wait'
                                  : 'none';

                    const badgeText = isSwapSelecting
                      ? isSwapSelected
                        ? '已選'
                        : isSwapRecommended
                          ? '薦換'
                          : undefined
                      : tingMode && tingCandidates.includes(tile)
                        ? '聽'
                        : isFuritenCut
                          ? '振聽'
                          : evInfo?.isBest
                            ? '最佳'
                            : evInfo?.isSafe
                              ? '安全'
                              : evInfo && evInfo.danger >= 40
                                ? `危${evInfo.danger}%`
                                : canReachTenpai
                                  ? '聽'
                                  : undefined;

                    const badgeTone = isSwapSelecting
                      ? isSwapSelected
                        ? 'emerald'
                        : 'amber'
                      : tingMode && tingCandidates.includes(tile)
                        ? 'amber'
                        : isFuritenCut
                          ? 'rose'
                          : evInfo?.isBest
                            ? 'emerald'
                            : evInfo?.isSafe
                              ? 'sky'
                              : evInfo && evInfo.danger >= 40
                                ? 'rose'
                                : 'amber';

                    return (
                      <span
                        key={`${tile}-${i}`}
                        className="inline-flex shrink-0"
                        onMouseEnter={() => !viewport.isTouch && canReachTenpai && setHoveredHandTile(tile)}
                        onMouseLeave={() => !viewport.isTouch && setHoveredHandTile((cur) => (cur === tile ? null : cur))}
                      >
                        <MahjongTile
                          tile={tile}
                          size="hand"
                          variant="upright"
                          selected={isSwapSelected || isDiscardSelected}
                          disabled={isDisabled}
                          highlighted={highlight}
                          badgeText={badgeText}
                          badgeTone={badgeTone}
                          onClick={() =>
                            isSwapSelecting ? handleToggleSwapIndex(i) : handleTileDiscardTap(tileKey, tile)
                          }
                        />
                      </span>
                    );
                  };

                  const renderDrawnTile = () => {
                    if (!heroTilesWithDraw.drawn) return null;
                    const tile = heroTilesWithDraw.drawn;
                    const tileKey = 'drawn';
                    const evInfo = coachEnabled ? evalByTile.get(tile) : undefined;
                    const canReachTenpai = tenpaiPreviewByDiscard.has(tile);
                    const isTingAllowed = !tingMode || tingCandidates.includes(tile);
                    const isDiscardSelected = !isSwapSelecting && selectedDiscard?.key === tileKey;

                    return (
                      <div className="ml-1.5 sm:ml-2.5 pl-1.5 sm:pl-2 border-l-2 border-amber-400/45 inline-flex shrink-0">
                        <span
                          className="inline-flex"
                          onMouseEnter={() => !viewport.isTouch && canReachTenpai && setHoveredHandTile(tile)}
                          onMouseLeave={() => !viewport.isTouch && setHoveredHandTile((cur) => (cur === tile ? null : cur))}
                        >
                          <MahjongTile
                            tile={tile}
                            size="hand"
                            variant="upright"
                            selected={isDiscardSelected}
                            disabled={!isHumanTurn || !isTingAllowed}
                            highlighted={
                              hoveredCoachTile === tile || (tingMode && canReachTenpai)
                                ? 'wait'
                                : evInfo?.isBest
                                  ? 'best'
                                  : evInfo && evInfo.danger >= 40
                                    ? 'danger'
                                    : 'drawn'
                            }
                            badgeText={
                              tingMode && canReachTenpai
                                ? '聽'
                                : evInfo?.isBest
                                  ? '摸切佳'
                                  : canReachTenpai
                                    ? '摸·聽'
                                    : '剛摸'
                            }
                            badgeTone={evInfo?.isBest && !tingMode ? 'emerald' : 'amber'}
                            onClick={() => handleTileDiscardTap(tileKey, tile)}
                          />
                        </span>
                      </div>
                    );
                  };

                  const totalTiles = heroTilesWithDraw.main.length + (heroTilesWithDraw.drawn ? 1 : 0);
                  const useTwoRows = isNarrowPortrait && totalTiles > 9;
                  const topRowCount = useTwoRows ? Math.min(9, Math.ceil(totalTiles / 2)) : heroTilesWithDraw.main.length;

                  return (
                    <div
                      className={`hand-rack-container rounded-xl sm:rounded-2xl bg-gradient-to-b from-black/30 to-black/55 border border-amber-200/15 shadow-inner ${
                        isShortLandscape ? 'px-1.5 pt-2.5 pb-1.5' : 'px-1.5 sm:px-2.5 pt-3.5 sm:pt-4 pb-2 sm:pb-2.5'
                      }`}
                    >
                      {useTwoRows ? (
                        <div className="flex flex-col items-center gap-y-4">
                          <div className="flex items-end justify-center gap-[2px] w-full">
                            {heroTilesWithDraw.main.slice(0, topRowCount).map((tile, i) => renderMainTile(tile, i))}
                          </div>
                          <div className="flex items-end justify-center gap-[2px] w-full">
                            {heroTilesWithDraw.main
                              .slice(topRowCount)
                              .map((tile, offset) => renderMainTile(tile, topRowCount + offset))}
                            {renderDrawnTile()}
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-end justify-center gap-[2px] sm:gap-[3px] w-full">
                          {heroTilesWithDraw.main.map((tile, i) => renderMainTile(tile, i))}
                          {renderDrawnTile()}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* === 5. MAHJONG SOUL 和了 / 流局 SETTLEMENT OVERLAY MODAL (viewport-fixed so never clipped on mobile) === */}
            {gameState.phase === 'hand_over' && gameState.handOver && !peekTableOnOver && (
              <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
                <div className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-2xl sm:rounded-3xl border-2 border-amber-400/65 bg-gradient-to-b from-[#162b24]/98 via-[#0d1c18]/98 to-[#091310]/98 p-4 sm:p-6 shadow-[0_24px_64px_rgba(0,0,0,0.85)] space-y-3 sm:space-y-4 my-auto">
                  {/* Top Calligraphic Victory Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-amber-300/20 pb-3">
                    <div className="flex items-center gap-2.5 sm:gap-3">
                      <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-gradient-to-br from-amber-300 to-orange-500 flex items-center justify-center text-slate-950 shadow-lg shrink-0">
                        <Trophy className="w-5 h-5 sm:w-6 sm:h-6" />
                      </div>
                      <div>
                        <div className="text-[10px] sm:text-[11px] text-amber-300/80 font-bold tracking-widest uppercase">
                          第 {gameState.handNumber} 局結算
                        </div>
                        <h3 className="text-base sm:text-xl font-black text-amber-300">
                          {gameState.handOver.outcome === 'draw'
                            ? '流局（牌牆摸盡）'
                            : gameState.handOver.outcome === 'flower_win'
                              ? `${gameState.players[gameState.handOver.winner!].name} · ${gameState.handOver.flowerWinLabel}！`
                              : `${gameState.players[gameState.handOver.winner!].name} ${
                                  gameState.handOver.discarder === null ? '自摸和了！' : '食出沖和了！'
                                }`}
                        </h3>
                      </div>
                    </div>

                    {/* Hero Hand AI Grade Badge */}
                    <div className="flex items-center gap-2 rounded-xl sm:rounded-2xl bg-black/45 border border-emerald-400/35 px-3 py-1.5 sm:py-2">
                      <div className="text-right">
                        <div className="text-[9px] sm:text-[10px] text-emerald-200/70">本局 AI 評級</div>
                        <div className="text-[11px] sm:text-xs font-black text-emerald-300 font-mono-num">
                          {handAccuracy.score} 分 · 損 {handAccuracy.totalEvLoss}
                        </div>
                      </div>
                      <span className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-emerald-400 text-slate-950 font-black text-base sm:text-lg flex items-center justify-center shadow">
                        {handAccuracy.grade}
                      </span>
                    </div>
                  </div>

                  {/* Winning Hand Tiles + Itemized Faan Grid */}
                  {gameState.handOver.outcome === 'win' &&
                    gameState.handOver.winner !== undefined &&
                    gameState.handOver.scoreResult && (
                      <div className="space-y-2.5 sm:space-y-3">
                        <div className="flex flex-wrap items-center justify-center gap-1 bg-black/40 rounded-xl sm:rounded-2xl p-2 sm:p-3 border border-amber-200/15">
                          {gameState.players[gameState.handOver.winner].melds.map((m, mi) => (
                            <div key={mi} className="inline-flex gap-[2px] mr-1.5">
                              {m.tiles.map((t, ti) => (
                                <MahjongTile key={ti} tile={t} size={isCompactTable ? 'xxs' : 'xs'} variant="flat" />
                              ))}
                            </div>
                          ))}
                          {gameState.players[gameState.handOver.winner].concealed.map((t, i) => (
                            <MahjongTile
                              key={i}
                              tile={t}
                              size={isCompactTable ? 'xxs' : 'xs'}
                              variant="upright"
                              highlighted={t === gameState.handOver?.winningTile ? 'wait' : 'none'}
                            />
                          ))}
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 sm:gap-2 max-h-[160px] overflow-y-auto pr-1">
                          {gameState.handOver.scoreResult.items.map((item, i) => (
                            <div
                              key={`${item.id}-${i}`}
                              className="flex items-center justify-between rounded-xl bg-black/35 border border-amber-300/20 px-2.5 py-1.5 text-[11px] sm:text-xs"
                            >
                              <span className="text-emerald-50 font-bold truncate">
                                {item.name}
                                {item.count && item.count > 1 ? ` ×${item.count}` : ''}
                              </span>
                              <span className="font-mono-num font-black text-amber-300 ml-1">+{item.faan}</span>
                            </div>
                          ))}
                        </div>

                        <div className="flex items-center justify-between rounded-xl sm:rounded-2xl bg-gradient-to-r from-amber-500/20 via-amber-400/10 to-emerald-500/15 border border-amber-400/40 px-3 sm:px-4 py-2">
                          <span className="text-[11px] sm:text-xs font-bold text-amber-200">
                            總計番數（含底 {gameState.handOver.scoreResult.baseFaan} 番）
                          </span>
                          <span className="text-base sm:text-xl font-black font-mono-num text-amber-300">
                            {gameState.handOver.scoreResult.totalFaan} 番 · {gameState.handOver.scoreResult.totalWithBase} 分
                          </span>
                        </div>
                      </div>
                    )}

                  {/* La/Kick Settlement Strip */}
                  {gameState.handOver.laEvents.length > 0 && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 px-3 py-1.5 text-[11px] sm:text-xs text-amber-200 flex items-center gap-2">
                      <Flame className="w-4 h-4 shrink-0 text-amber-400" />
                      <span>{gameState.handOver.laEvents.join(' ｜ ')}</span>
                    </div>
                  )}

                  {/* Action Footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPeekTableOnOver(true)}
                      className="px-3 py-1.5 sm:py-2 rounded-xl bg-white/10 border border-white/15 text-emerald-100 text-xs font-bold hover:bg-white/15 cursor-pointer"
                    >
                      查看牌桌
                    </button>

                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={onOpenReplay}
                        className="inline-flex items-center gap-1 px-3 py-1.5 sm:py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 font-bold text-xs hover:bg-emerald-500/30 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        覆盤
                      </button>
                      {canCutLa && (
                        <button
                          type="button"
                          onClick={() => handleNextHand(true)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 sm:py-2 rounded-xl bg-rose-500/25 border border-rose-400/50 text-rose-200 font-bold text-xs hover:bg-rose-500/35 cursor-pointer"
                        >
                          <Scissors className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                          斬拉
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleNextHand(false)}
                        className="inline-flex items-center gap-1.5 px-4 sm:px-5 py-1.5 sm:py-2 rounded-xl bg-gradient-to-r from-amber-300 to-amber-500 text-slate-950 font-black text-xs shadow-lg hover:brightness-110 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        開始下一局
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* MOBILE / TABLET INLINE AI COACH QUICK STRIP (< xl) — tap to open full AI drawer without losing table view */}
        {coachEnabled && (
          <div className="xl:hidden rounded-xl border border-emerald-400/35 bg-[#0a211b]/95 px-2.5 py-1.5 flex items-center justify-between gap-2 shadow-md">
            <div className="flex items-center gap-2 min-w-0 text-[11px] sm:text-xs">
              <Brain className="w-4 h-4 text-emerald-400 shrink-0" />
              {callReport ? (
                <span className="truncate text-amber-200 font-bold">
                  AI 鳴牌：{callReport.bestOption.option.labelZh} (EV {callReport.bestOption.netEv.toFixed(1)})
                </span>
              ) : discardReport ? (
                <span className="truncate text-emerald-100">
                  <strong className="text-emerald-300 mr-1">{discardReport.stanceLabelZh}</strong>
                  最佳切 <strong className="text-amber-300">{TILE_SHORT_ZH[discardReport.bestDiscard.tile]}</strong>{' '}
                  <span className="font-mono-num text-emerald-300/90">
                    (EV {discardReport.bestDiscard.netEv.toFixed(1)})
                  </span>
                </span>
              ) : isSwapSelecting && swapRecommendation ? (
                <span className="truncate text-purple-200 font-semibold">
                  AI 換牌：{swapRecommendation.strategyLabelZh} · 薦換{' '}
                  {swapRecommendation.tiles.map((t) => TILE_SHORT_ZH[t]).join(' ')}
                </span>
              ) : isSwapDecidingSecond && secondSwapAdvice ? (
                <span className="truncate text-amber-200 font-semibold">
                  AI 第 2 輪建議：{secondSwapAdvice.headlineZh}
                </span>
              ) : (
                <span className="truncate text-emerald-200/70">AI 教練待命中 · 輪到你時即時提示最佳切牌</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setMobileCoachOpen(true)}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 text-[11px] font-bold hover:bg-emerald-500/35 cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              詳情
            </button>
          </div>
        )}

        {/* Compact Collapsible Live Ticker Bar Below Wooden Rim */}
        <div className="rounded-xl border border-white/10 bg-black/35 px-2.5 sm:px-3.5 py-1.5 sm:py-2">
          <button
            type="button"
            onClick={() => setShowLogDrawer((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] sm:text-xs text-emerald-100/80 cursor-pointer"
          >
            <span className="truncate">
              <strong className="text-amber-300/90 mr-1.5">動態</strong>
              {gameState.logs[gameState.logs.length - 1]?.text ?? '牌局進行中'}
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] text-emerald-300/70 shrink-0 ml-2">
              {showLogDrawer ? '收起' : `記錄(${gameState.logs.length})`}
              {showLogDrawer ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </span>
          </button>
          {showLogDrawer && (
            <div className="mt-2 pt-2 border-t border-white/10 max-h-[120px] overflow-y-auto space-y-1">
              {gameState.logs
                .slice(-14)
                .reverse()
                .map((log) => (
                  <div
                    key={log.id}
                    className={`text-[11px] ${
                      log.tone === 'win'
                        ? 'text-amber-300 font-bold'
                        : log.tone === 'cash'
                          ? 'text-emerald-300 font-semibold'
                          : log.tone === 'alert'
                            ? 'text-rose-300 font-semibold'
                            : 'text-emerald-100/70'
                    }`}
                  >
                    {log.text}
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* DESKTOP RIGHT HUD SIDEBAR (xl+): Live AI Strategy Coach */}
      {coachEnabled && (
        <div className="hidden xl:block xl:col-span-4 space-y-3">
          {isSwapSelecting && swapRecommendation && gameState.swapState && (
            <div className="rounded-2xl border border-purple-400/45 bg-purple-950/35 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-purple-200 flex items-center gap-1.5">
                  <Dices className="w-4 h-4 text-amber-300" />
                  AI 換牌策略建議（第 {gameState.swapState.round}/2 輪）
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 text-[10px] font-bold">
                  {swapRecommendation.strategyLabelZh}
                </span>
              </div>
              <p className="text-xs text-emerald-100/85 leading-relaxed">{swapRecommendation.reasonZh}</p>
              <div className="flex flex-wrap gap-1">
                {swapRecommendation.tiles.map((t, ti) => (
                  <MahjongTile key={`${t}-${ti}`} tile={t} size="xs" variant="flat" highlighted="wait" />
                ))}
              </div>
            </div>
          )}
          {isSwapDecidingSecond && secondSwapAdvice && (
            <div className="rounded-2xl border border-amber-400/45 bg-[#12201d]/90 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4" />
                  莊家第 2 輪換牌決策
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                    secondSwapAdvice.shouldSwapAgain
                      ? 'bg-purple-500 text-white'
                      : 'bg-emerald-400 text-slate-950'
                  }`}
                >
                  {secondSwapAdvice.shouldSwapAgain ? '建議再換' : '建議開局'}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px] font-mono-num text-emerald-200/85">
                <span className="px-2 py-0.5 rounded bg-black/35 border border-white/10">
                  {secondSwapAdvice.shanten === 0 ? '已聽牌' : `${secondSwapAdvice.shanten} 向聽`}
                </span>
                <span className="px-2 py-0.5 rounded bg-black/35 border border-white/10">
                  進張 {secondSwapAdvice.ukeireCount} 枚
                </span>
                <span className="px-2 py-0.5 rounded bg-black/35 border border-white/10">
                  孤張廢牌 ≈{secondSwapAdvice.expendableCount}
                </span>
              </div>
              <p className="text-xs text-emerald-100/90 leading-relaxed">{secondSwapAdvice.reasonZh}</p>
            </div>
          )}
          <CoachPanel
            report={discardReport}
            callReport={callReport}
            onHighlightTile={setHoveredCoachTile}
          />
          {!discardReport && !callReport && !isSwapSelecting && !isSwapDecidingSecond && (
            <div className="rounded-2xl border border-emerald-500/20 bg-[#0a1d18]/80 p-4 text-xs text-emerald-200/70 flex items-center gap-2.5">
              <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
              <span>等待他家出牌中… 輪到你的回合時，AI 教練會即時計算牌效、番數期望值與攻守危險度。</span>
            </div>
          )}
        </div>
      )}

      {/* MOBILE / TABLET SLIDE-UP AI COACH DRAWER */}
      {coachEnabled && mobileCoachOpen && (
        <div
          className="xl:hidden fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4"
          onClick={() => setMobileCoachOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[84dvh] rounded-2xl border border-emerald-400/40 bg-[#071814] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-emerald-500/20 bg-[#0b231d]">
              <span className="text-sm font-black text-emerald-200 flex items-center gap-1.5">
                <Brain className="w-4 h-4 text-emerald-400" />
                AI 戰術教練即時分析
              </span>
              <button
                type="button"
                onClick={() => setMobileCoachOpen(false)}
                className="p-1.5 rounded-lg bg-white/10 text-emerald-100 hover:bg-white/20 cursor-pointer"
                aria-label="關閉 AI 教練面板"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 overflow-y-auto space-y-3 safe-pb">
              {isSwapSelecting && swapRecommendation && gameState.swapState && (
                <div className="rounded-2xl border border-purple-400/45 bg-purple-950/35 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-purple-200 flex items-center gap-1.5">
                      <Dices className="w-4 h-4 text-amber-300" />
                      AI 換牌建議（第 {gameState.swapState.round}/2 輪）
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 text-[10px] font-bold">
                      {swapRecommendation.strategyLabelZh}
                    </span>
                  </div>
                  <p className="text-xs text-emerald-100/85 leading-relaxed">{swapRecommendation.reasonZh}</p>
                  <div className="flex flex-wrap gap-1">
                    {swapRecommendation.tiles.map((t, ti) => (
                      <MahjongTile key={`${t}-${ti}`} tile={t} size="xs" variant="flat" highlighted="wait" />
                    ))}
                  </div>
                </div>
              )}
              {isSwapDecidingSecond && secondSwapAdvice && (
                <div className="rounded-2xl border border-amber-400/45 bg-[#12201d]/90 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4" />
                      莊家第 2 輪換牌決策
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                        secondSwapAdvice.shouldSwapAgain
                          ? 'bg-purple-500 text-white'
                          : 'bg-emerald-400 text-slate-950'
                      }`}
                    >
                      {secondSwapAdvice.shouldSwapAgain ? '建議再換' : '建議開局'}
                    </span>
                  </div>
                  <p className="text-xs text-emerald-100/90 leading-relaxed">{secondSwapAdvice.reasonZh}</p>
                </div>
              )}
              <CoachPanel
                report={discardReport}
                callReport={callReport}
                onHighlightTile={setHoveredCoachTile}
                compact
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
