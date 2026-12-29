/**
 * Focused HK-Style Taiwanese Mahjong Skill Drills (專項戰術訓練).
 * Curated puzzles + infinite procedural generator across Efficiency, Defense, and Call/Ting.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Flame,
  RefreshCw,
  Shield,
  Shuffle,
  Sparkles,
  Target,
  XCircle,
} from 'lucide-react';
import { gradeEvLoss, type DecisionGrade } from '../engine/coach';
import {
  generateRandomDrill,
  getCuratedDrills,
  type DrillCategory,
  type DrillScenario,
} from '../engine/drills';
import type { RulesConfig } from '../engine/rulesConfig';
import { TILE_SHORT_ZH, type StandardTileId } from '../engine/tiles';
import { CoachPanel } from './CoachPanel';
import { MahjongTile } from './MahjongTile';

interface DrillsViewProps {
  config: RulesConfig;
}

interface DrillStats {
  attempted: number;
  perfect: number;
  streak: number;
  bestStreak: number;
}

const STATS_KEY = 'hk_tw_drill_stats_v1';

function loadStats(): DrillStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (raw) return JSON.parse(raw) as DrillStats;
  } catch {
    // ignore
  }
  return { attempted: 0, perfect: 0, streak: 0, bestStreak: 0 };
}

export const DrillsView: React.FC<DrillsViewProps> = ({ config }) => {
  const [sourceMode, setSourceMode] = useState<'random' | 'curated'>('random');
  const [filter, setFilter] = useState<'all' | DrillCategory>('all');
  const [randomSeed, setRandomSeed] = useState<number>(() => Date.now() + Math.floor(Math.random() * 100000));
  const [activeIndex, setActiveIndex] = useState(0);
  const [chosenAnswer, setChosenAnswer] = useState<string | null>(null);
  const [stats, setStats] = useState<DrillStats>(loadStats);

  const curated = useMemo(() => getCuratedDrills(config), [config]);
  const filteredCurated = useMemo(
    () => (filter === 'all' ? curated : curated.filter((d) => d.category === filter)),
    [curated, filter],
  );

  const randomDrill = useMemo(
    () => (sourceMode === 'random' ? generateRandomDrill(filter, config, randomSeed) : null),
    [sourceMode, filter, config, randomSeed],
  );

  const activeDrill: DrillScenario =
    sourceMode === 'random' && randomDrill
      ? randomDrill
      : filteredCurated[activeIndex % filteredCurated.length]!;

  useEffect(() => {
    setChosenAnswer(null);
  }, [activeDrill.id]);

  const recordOutcome = (grade: DecisionGrade) => {
    setStats((prev) => {
      const isGood = grade === 'S' || grade === 'A';
      const nextStreak = isGood ? prev.streak + 1 : 0;
      const next: DrillStats = {
        attempted: prev.attempted + 1,
        perfect: prev.perfect + (isGood ? 1 : 0),
        streak: nextStreak,
        bestStreak: Math.max(prev.bestStreak, nextStreak),
      };
      try {
        localStorage.setItem(STATS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSelectDiscard = (tile: StandardTileId) => {
    if (chosenAnswer !== null || activeDrill.kind !== 'discard') return;
    setChosenAnswer(tile);
    const chosenEval = activeDrill.solution.candidates.find((c) => c.tile === tile);
    const loss = chosenEval ? Math.max(0, activeDrill.solution.bestDiscard.netEv - chosenEval.netEv) : 99;
    recordOutcome(gradeEvLoss(loss));
  };

  const handleSelectCall = (optKey: string) => {
    if (chosenAnswer !== null || activeDrill.kind !== 'call') return;
    setChosenAnswer(optKey);
    const chosenEval = activeDrill.solution.options.find(
      (o) => `${o.option.kind}-${o.option.labelZh}` === optKey,
    );
    const loss = chosenEval ? Math.max(0, activeDrill.solution.bestOption.netEv - chosenEval.netEv) : 99;
    recordOutcome(gradeEvLoss(loss));
  };

  const handleNextDrill = () => {
    setChosenAnswer(null);
    if (sourceMode === 'random') {
      setRandomSeed(Date.now() + Math.floor(Math.random() * 1000000));
    } else {
      setActiveIndex((i) => (i + 1) % filteredCurated.length);
    }
  };

  // Compute feedback summary once answered
  const feedback = useMemo(() => {
    if (!chosenAnswer) return null;
    if (activeDrill.kind === 'discard') {
      const chosenEval = activeDrill.solution.candidates.find((c) => c.tile === chosenAnswer);
      const best = activeDrill.solution.bestDiscard;
      const evLoss = chosenEval ? Math.max(0, Number((best.netEv - chosenEval.netEv).toFixed(2))) : 0;
      const grade = gradeEvLoss(evLoss);
      return {
        grade,
        evLoss,
        chosenLabel: `切 ${TILE_SHORT_ZH[chosenAnswer as StandardTileId]}`,
        bestLabel: `切 ${TILE_SHORT_ZH[best.tile]}`,
        chosenEv: chosenEval?.netEv ?? 0,
        bestEv: best.netEv,
      };
    } else {
      const chosenEval = activeDrill.solution.options.find(
        (o) => `${o.option.kind}-${o.option.labelZh}` === chosenAnswer,
      );
      const best = activeDrill.solution.bestOption;
      const evLoss = chosenEval ? Math.max(0, Number((best.netEv - chosenEval.netEv).toFixed(2))) : 0;
      const grade = gradeEvLoss(evLoss);
      return {
        grade,
        evLoss,
        chosenLabel: chosenEval?.option.labelZh ?? chosenAnswer,
        bestLabel: best.option.labelZh,
        chosenEv: chosenEval?.netEv ?? 0,
        bestEv: best.netEv,
      };
    }
  }, [chosenAnswer, activeDrill]);

  const accuracyPct = stats.attempted > 0 ? Math.round((stats.perfect / stats.attempted) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* Top Track Selector & Stats */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-[#0a1e19]/90 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Source Mode Switch: Infinite Random (default) vs Curated Classic Lessons */}
          <div className="inline-flex rounded-xl bg-black/40 p-0.5 border border-white/10">
            <button
              type="button"
              onClick={() => {
                setSourceMode('random');
                setRandomSeed(Date.now() + Math.floor(Math.random() * 1000000));
                setChosenAnswer(null);
              }}
              className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                sourceMode === 'random'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-emerald-200/75 hover:text-white'
              }`}
            >
              <Shuffle className="w-3.5 h-3.5" />
              無限隨機出題
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMode('curated');
                setActiveIndex(0);
                setChosenAnswer(null);
              }}
              className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                sourceMode === 'curated'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-emerald-200/75 hover:text-white'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              精選教學題 ({curated.length})
            </button>
          </div>

          <div className="h-5 w-px bg-white/10 mx-0.5 hidden sm:block" />

          {(
            [
              ['all', '全題型'],
              ['efficiency', '切牌牌效何切'],
              ['defense', '攻守棄和實戰'],
              ['call_ting', '鳴牌決策'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setFilter(key);
                setActiveIndex(0);
                if (sourceMode === 'random') {
                  setRandomSeed(Date.now() + Math.floor(Math.random() * 1000000));
                }
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                filter === key
                  ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                  : 'bg-black/30 text-emerald-200/80 border-white/10 hover:border-emerald-400/40'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Persistent Drill Stats */}
        <div className="flex items-center gap-4 text-xs font-mono-num">
          <div className="flex items-center gap-1.5">
            <Award className="w-4 h-4 text-emerald-400" />
            <span className="text-emerald-200/70">準確率</span>
            <strong className="text-emerald-300">{accuracyPct}%</strong>
            <span className="text-emerald-200/50">({stats.perfect}/{stats.attempted})</span>
          </div>
          <div className="flex items-center gap-1">
            <Flame className="w-4 h-4 text-amber-400" />
            <span className="text-emerald-200/70">連對</span>
            <strong className="text-amber-300">{stats.streak}</strong>
          </div>
        </div>
      </div>

      {/* Main Puzzle Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-8 space-y-4">
          <div className="rounded-3xl border border-emerald-500/30 bg-[#0b211b]/95 p-5 shadow-2xl space-y-4">
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold">
                    {activeDrill.category === 'efficiency'
                      ? '牌效做牌'
                      : activeDrill.category === 'defense'
                        ? '攻守棄和'
                        : '鳴牌決策'}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-amber-400/20 text-amber-300 text-[11px] font-bold">
                    難度：{activeDrill.difficulty}
                  </span>
                  <span className="text-xs font-mono-num text-emerald-200/60">
                    剩餘牌牆 {activeDrill.context.wallRemaining} 張
                  </span>
                </div>
                <h2 className="text-lg font-black text-white">{activeDrill.title}</h2>
              </div>

              <button
                type="button"
                onClick={handleNextDrill}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                下一題
              </button>
            </div>

            <p className="text-sm text-emerald-100/90 leading-relaxed bg-black/25 rounded-2xl p-3.5 border border-white/10">
              {activeDrill.situationZh}
            </p>

            {/* Active La Debt Alert if any */}
            {activeDrill.context.laDebts.length > 0 && (
              <div className="rounded-2xl bg-rose-500/15 border border-rose-500/40 px-4 py-2.5 text-xs text-rose-200 font-bold flex items-center gap-2">
                <Flame className="w-4 h-4 text-rose-400 shrink-0" />
                {activeDrill.context.laDebts.map((d, i) => (
                  <span key={i}>
                    ⚠️ 拉數警告：你目前正被對手拉 {d.streakCount} 口（累計 {d.amount} 分），出沖將觸發 1.5 倍滾存！
                  </span>
                ))}
              </div>
            )}

            {/* Opponent Context Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {activeDrill.context.opponents.map((opp) => (
                <div
                  key={opp.seat}
                  className={`rounded-2xl p-2.5 border ${
                    opp.declaredTing
                      ? 'bg-rose-950/35 border-rose-500/45'
                      : 'bg-black/30 border-white/10'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-bold text-white">{opp.name}</span>
                    <div className="flex gap-1">
                      {opp.isDealer && (
                        <span className="px-1.5 py-0.2 rounded bg-amber-400 text-slate-950 text-[10px] font-bold">
                          莊{opp.dealerStreak > 0 ? `+${opp.dealerStreak}` : ''}
                        </span>
                      )}
                      {opp.declaredTing && (
                        <span className="px-1.5 py-0.2 rounded bg-rose-500 text-white text-[10px] font-bold">
                          報聽
                        </span>
                      )}
                    </div>
                  </div>
                  {opp.melds.length > 0 && (
                    <div className="flex flex-wrap gap-1 mb-1.5">
                      {opp.melds.map((m, mi) => (
                        <div key={mi} className="inline-flex gap-0.5 bg-black/40 p-0.5 rounded">
                          {m.tiles.map((t, ti) => (
                            <MahjongTile key={ti} tile={t} size="xs" />
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-0.5">
                    {opp.discards.map((d, di) => (
                      <MahjongTile
                        key={di}
                        tile={d}
                        size="xs"
                        sideways={opp.declaredTing && di === opp.tingDiscardIndex}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Hero Melds & Flowers */}
            {(activeDrill.context.declaredMelds.length > 0 || activeDrill.context.revealedFlowers.length > 0) && (
              <div className="flex flex-wrap items-center gap-2.5">
                {activeDrill.context.declaredMelds.map((m, mi) => (
                  <div key={mi} className="inline-flex gap-0.5 bg-black/35 p-1 rounded-lg border border-emerald-400/25">
                    {m.tiles.map((t, ti) => (
                      <MahjongTile key={ti} tile={t} size="sm" />
                    ))}
                  </div>
                ))}
                {activeDrill.context.revealedFlowers.length > 0 && (
                  <div className="inline-flex items-center gap-1 bg-amber-500/10 px-2 py-1 rounded-lg border border-amber-400/25">
                    <span className="text-[11px] text-amber-300 font-bold">自家花牌</span>
                    {activeDrill.context.revealedFlowers.map((fl, fi) => (
                      <MahjongTile key={fi} tile={fl} size="xs" />
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Incoming Call Tile (for call drills) */}
            {activeDrill.kind === 'call' && (
              <div className="flex items-center gap-3 rounded-2xl bg-amber-500/12 border border-amber-400/35 px-4 py-3">
                <MahjongTile tile={activeDrill.incomingTile} size="md" highlighted="drawn" />
                <div>
                  <div className="text-xs text-amber-200/75">{activeDrill.fromOpponentName}</div>
                  <div className="text-base font-black text-amber-300">
                    關鍵牌：{TILE_SHORT_ZH[activeDrill.incomingTile]}
                  </div>
                </div>
              </div>
            )}

            {/* Interactive Hero Hand */}
            <div className="hand-rack-container mahjong-felt rounded-2xl border border-emerald-500/35 px-2 sm:px-3 pt-3.5 sm:pt-4 pb-3">
              <div className="text-[11px] text-emerald-200/75 mb-3 text-center">
                {activeDrill.kind === 'discard'
                  ? chosenAnswer
                    ? '已作答 · 綠框為 AI 最佳切牌'
                    : '👇 請點擊你認為期望值最高（最該切出）的一張牌：'
                  : '自家目前手牌'}
              </div>
              <div className="flex flex-wrap items-end justify-center gap-x-[2px] sm:gap-x-1 gap-y-4">
                {activeDrill.context.concealed.map((tile, idx) => {
                  const isBestTile =
                    chosenAnswer !== null &&
                    activeDrill.kind === 'discard' &&
                    tile === activeDrill.solution.bestDiscard.tile;
                  const isUserPick = chosenAnswer === tile;
                  return (
                    <MahjongTile
                      key={`${tile}-${idx}`}
                      tile={tile}
                      size="hand"
                      selected={isUserPick && !isBestTile}
                      highlighted={isBestTile ? 'best' : 'none'}
                      badgeText={isBestTile ? 'AI最佳' : isUserPick ? '你的選擇' : undefined}
                      badgeTone={isBestTile ? 'emerald' : 'amber'}
                      onClick={
                        activeDrill.kind === 'discard' && !chosenAnswer
                          ? () => handleSelectDiscard(tile)
                          : undefined
                      }
                    />
                  );
                })}
              </div>
            </div>

            {/* Call Options Buttons (for call drills) */}
            {activeDrill.kind === 'call' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {activeDrill.options.map((opt) => {
                  const key = `${opt.kind}-${opt.labelZh}`;
                  const isBest =
                    chosenAnswer !== null &&
                    `${activeDrill.solution.bestOption.option.kind}-${activeDrill.solution.bestOption.option.labelZh}` === key;
                  const isPicked = chosenAnswer === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={chosenAnswer !== null}
                      onClick={() => handleSelectCall(key)}
                      className={`rounded-2xl border px-4 py-3 text-left font-bold text-sm transition cursor-pointer ${
                        isBest
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                          : isPicked
                            ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                            : 'bg-black/30 border-white/15 text-white hover:border-emerald-400/50 hover:bg-emerald-500/10'
                      }`}
                    >
                      {isBest ? '★ ' : ''}
                      {opt.labelZh}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Answer Feedback Card */}
            {feedback && (
              <div
                className={`rounded-2xl border p-4 space-y-2 ${
                  feedback.grade === 'S' || feedback.grade === 'A'
                    ? 'bg-emerald-500/15 border-emerald-400/45'
                    : 'bg-rose-500/15 border-rose-400/45'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {feedback.grade === 'S' || feedback.grade === 'A' ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                    ) : (
                      <XCircle className="w-5 h-5 text-rose-400" />
                    )}
                    <span className="font-black text-base text-white">
                      評級 {feedback.grade} ·{' '}
                      {feedback.grade === 'S'
                        ? '完美最佳解！'
                        : feedback.grade === 'A'
                          ? '極接近最佳解！'
                          : `EV 損失 -${feedback.evLoss.toFixed(1)}`}
                    </span>
                  </div>
                  <div className="text-xs font-mono-num text-emerald-100/85">
                    你選：{feedback.chosenLabel} (EV {feedback.chosenEv.toFixed(1)}) ｜ 最佳：{feedback.bestLabel} (EV{' '}
                    {feedback.bestEv.toFixed(1)})
                  </div>
                </div>
                <p className="text-xs text-emerald-50/90 leading-relaxed flex items-start gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <span>{activeDrill.keyLessonZh}</span>
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Right Side: Full AI Breakdown (revealed after answering!) */}
        <div className="xl:col-span-4">
          {chosenAnswer ? (
            <CoachPanel
              report={activeDrill.kind === 'discard' ? activeDrill.solution : null}
              callReport={activeDrill.kind === 'call' ? activeDrill.solution : null}
            />
          ) : (
            <div className="rounded-2xl border border-emerald-500/20 bg-[#0a1d18]/90 p-6 text-center space-y-2.5">
              <Target className="w-8 h-8 mx-auto text-emerald-400/70" />
              <h4 className="text-sm font-bold text-white">先獨立思考並作答</h4>
              <p className="text-xs text-emerald-200/70 leading-relaxed">
                選定切牌或鳴牌選項後，右側會立即展開完整 AI 教練報告：含 Top 候選切牌 EV 差距、所有有效聽張枚數、對手威脅雷達與攻守分析。
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
