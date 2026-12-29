/**
 * Hand Replay & Mistake Diagnosis View (牌譜覆盤與失誤評級).
 * Grades every human decision from played hands with EV Loss, S/A/B/C/D badges,
 * skill category breakdowns, and full 17-tile hand snapshot inspection.
 */

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  History,
  Trash2,
} from 'lucide-react';
import {
  computeAccuracyScore,
  type DecisionGrade,
  type DecisionRecord,
} from '../engine/coach';
import { MahjongTile } from './MahjongTile';

export interface ArchivedHandReplay {
  id: string;
  handNumber: number;
  timestamp: string;
  outcomeLabel: string;
  scoreSummary: string;
  decisions: DecisionRecord[];
}

interface ReplayViewProps {
  currentDecisions: DecisionRecord[];
  archivedHands: ArchivedHandReplay[];
  onClearHistory: () => void;
}

const GRADE_STYLE: Record<DecisionGrade, string> = {
  S: 'bg-emerald-500 text-slate-950',
  A: 'bg-teal-400 text-slate-950',
  B: 'bg-sky-400 text-slate-950',
  C: 'bg-amber-400 text-slate-950',
  D: 'bg-rose-500 text-white',
};

const CAT_LABELS: Record<DecisionRecord['category'], string> = {
  efficiency: '牌效進張',
  defense: '攻守避銃',
  value: '做牌打點',
  call: '鳴牌決策',
};

export const ReplayView: React.FC<ReplayViewProps> = ({
  currentDecisions,
  archivedHands,
  onClearHistory,
}) => {
  const [selectedHandId, setSelectedHandId] = useState<string>('current');
  const [selectedTurnIdx, setSelectedTurnIdx] = useState<number>(0);
  const [onlyBlunders, setOnlyBlunders] = useState(false);

  const activeDecisions = useMemo(() => {
    if (selectedHandId === 'current') return currentDecisions;
    return archivedHands.find((h) => h.id === selectedHandId)?.decisions ?? [];
  }, [selectedHandId, currentDecisions, archivedHands]);

  const filteredDecisions = useMemo(
    () => (onlyBlunders ? activeDecisions.filter((d) => d.grade === 'B' || d.grade === 'C' || d.grade === 'D') : activeDecisions),
    [activeDecisions, onlyBlunders],
  );

  const stats = useMemo(() => computeAccuracyScore(activeDecisions), [activeDecisions]);

  const categoryBreakdown = useMemo(() => {
    const map: Record<DecisionRecord['category'], { count: number; loss: number }> = {
      efficiency: { count: 0, loss: 0 },
      defense: { count: 0, loss: 0 },
      value: { count: 0, loss: 0 },
      call: { count: 0, loss: 0 },
    };
    for (const d of activeDecisions) {
      map[d.category].count++;
      map[d.category].loss += d.evLoss;
    }
    return map;
  }, [activeDecisions]);

  const selectedDecision = filteredDecisions[selectedTurnIdx] ?? filteredDecisions[0] ?? null;

  return (
    <div className="space-y-4">
      {/* Hand Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-[#0a1e19]/90 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSelectedHandId('current');
              setSelectedTurnIdx(0);
            }}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
              selectedHandId === 'current'
                ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                : 'bg-black/30 text-emerald-200 border-white/10'
            }`}
          >
            進行中 / 最新一局 ({currentDecisions.length} 手)
          </button>

          {archivedHands.slice(0, 8).map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => {
                setSelectedHandId(h.id);
                setSelectedTurnIdx(0);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                selectedHandId === h.id
                  ? 'bg-amber-400 text-slate-950 border-amber-300 font-bold'
                  : 'bg-black/30 text-emerald-200/75 border-white/10 hover:border-emerald-400/35'
              }`}
            >
              第 {h.handNumber} 局 · {h.outcomeLabel}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setOnlyBlunders((v) => !v);
              setSelectedTurnIdx(0);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
              onlyBlunders
                ? 'bg-rose-500/25 border-rose-400/50 text-rose-200'
                : 'bg-black/30 border-white/15 text-emerald-200/75'
            }`}
          >
            {onlyBlunders ? '僅看失誤手數' : '顯示全部手數'}
          </button>
          {archivedHands.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-black/30 border border-white/10 text-rose-300/80 hover:text-rose-200 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清除紀錄
            </button>
          )}
        </div>
      </div>

      {activeDecisions.length === 0 ? (
        <div className="rounded-3xl border border-emerald-500/20 bg-[#0b1f1a]/90 p-10 text-center space-y-2">
          <History className="w-10 h-10 mx-auto text-emerald-400/60" />
          <h3 className="text-base font-bold text-white">尚未有牌譜決策紀錄</h3>
          <p className="text-xs text-emerald-200/70 max-w-md mx-auto">
            請先到「實戰牌桌」打幾手牌！你的每一次切牌、鳴牌與報聽決策都會自動被 AI 評分並儲存在此，方便逐手檢討 EV 損失。
          </p>
        </div>
      ) : (
        <>
          {/* KPI Summary Row */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="rounded-2xl border border-emerald-500/25 bg-[#0b201a]/90 p-4 flex items-center justify-between">
              <div>
                <div className="text-[11px] text-emerald-200/65">綜合牌技評級</div>
                <div className="text-2xl font-black text-emerald-300 font-mono-num">{stats.score}</div>
              </div>
              <span className={`w-11 h-11 rounded-2xl font-black text-xl flex items-center justify-center ${GRADE_STYLE[stats.grade]}`}>
                {stats.grade}
              </span>
            </div>

            <div className="rounded-2xl border border-emerald-500/20 bg-[#0b201a]/90 p-4">
              <div className="text-[11px] text-emerald-200/65">總 EV 損失</div>
              <div className="text-2xl font-black text-amber-300 font-mono-num">
                {stats.totalEvLoss === 0 ? '0.0' : `-${stats.totalEvLoss}`}
              </div>
              <div className="text-[10px] text-emerald-200/50">共 {activeDecisions.length} 次決策</div>
            </div>

            <div className="rounded-2xl border border-emerald-500/20 bg-[#0b201a]/90 p-4">
              <div className="text-[11px] text-emerald-200/65">完美 S 級打法</div>
              <div className="text-2xl font-black text-emerald-300 font-mono-num">{stats.perfectMoves}</div>
              <div className="text-[10px] text-emerald-200/50">
                佔比 {Math.round((stats.perfectMoves / activeDecisions.length) * 100)}%
              </div>
            </div>

            <div className="rounded-2xl border border-emerald-500/20 bg-[#0b201a]/90 p-4">
              <div className="text-[11px] text-emerald-200/65">重大失誤 (C/D)</div>
              <div className="text-2xl font-black text-rose-400 font-mono-num">{stats.blunders}</div>
              <div className="text-[10px] text-emerald-200/50">建議重點覆盤</div>
            </div>

            <div className="col-span-2 lg:col-span-1 rounded-2xl border border-emerald-500/20 bg-[#0b201a]/90 p-3.5 space-y-1">
              <div className="text-[11px] text-emerald-200/70 font-bold flex items-center gap-1">
                <BarChart3 className="w-3.5 h-3.5 text-emerald-400" />
                弱項損失分布
              </div>
              {(['efficiency', 'defense', 'value', 'call'] as const).map((cat) => (
                <div key={cat} className="flex justify-between text-[11px]">
                  <span className="text-emerald-100/75">{CAT_LABELS[cat]}</span>
                  <span className="font-mono-num text-amber-300">
                    -{categoryBreakdown[cat].loss.toFixed(1)} ({categoryBreakdown[cat].count})
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Decision List + Snapshot Inspector */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <div className="xl:col-span-5 rounded-2xl border border-emerald-500/20 bg-[#0a1d18]/90 p-3 max-h-[520px] overflow-y-auto space-y-1.5">
              {filteredDecisions.map((d, idx) => {
                const isSelected = selectedDecision === d;
                return (
                  <button
                    key={`${d.turn}-${idx}`}
                    type="button"
                    onClick={() => setSelectedTurnIdx(idx)}
                    className={`w-full text-left rounded-xl border px-3 py-2.5 transition cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-emerald-500/18 border-emerald-400/60'
                        : 'bg-black/25 border-white/10 hover:border-emerald-400/30'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`w-6 h-6 rounded-lg font-black text-xs flex items-center justify-center shrink-0 ${GRADE_STYLE[d.grade]}`}>
                        {d.grade}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">
                          第 {d.turn} 巡 · {d.chosenLabel}
                          {d.evLoss > 0.4 && (
                            <span className="text-emerald-300 font-normal ml-1.5">→ AI: {d.bestLabel}</span>
                          )}
                        </div>
                        <div className="text-[10px] text-emerald-200/60">
                          {CAT_LABELS[d.category]} · {d.stanceLabelZh} · 餘 {d.wallRemaining} 張
                        </div>
                      </div>
                    </div>
                    <span className={`font-mono-num text-xs font-bold shrink-0 ${d.evLoss > 1.6 ? 'text-rose-400' : 'text-emerald-300'}`}>
                      {d.evLoss === 0 ? '±0.0' : `-${d.evLoss.toFixed(1)}`}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="xl:col-span-7">
              {selectedDecision && (
                <div className="rounded-3xl border border-emerald-500/30 bg-[#0b211b]/95 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className={`px-3 py-1 rounded-xl font-black text-sm ${GRADE_STYLE[selectedDecision.grade]}`}>
                        評級 {selectedDecision.grade}
                      </span>
                      <div>
                        <div className="text-sm font-black text-white">
                          第 {selectedDecision.turn} 巡 · {CAT_LABELS[selectedDecision.category]} ({selectedDecision.stanceLabelZh})
                        </div>
                        <div className="text-xs text-emerald-200/65 font-mono-num">
                          當時牌牆剩餘 {selectedDecision.wallRemaining} 張
                        </div>
                      </div>
                    </div>

                    <div className="text-right font-mono-num">
                      <div className="text-xs text-emerald-200/70">期望值對比</div>
                      <div className="text-sm font-bold text-amber-300">
                        你的選擇 {selectedDecision.chosenEv.toFixed(1)} vs 最佳 {selectedDecision.bestEv.toFixed(1)}
                      </div>
                    </div>
                  </div>

                  {/* Hand Snapshot */}
                  <div className="mahjong-felt rounded-2xl border border-emerald-500/30 p-3.5 overflow-x-auto space-y-2">
                    {selectedDecision.meldsSnapshot.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {selectedDecision.meldsSnapshot.map((m, mi) => (
                          <div key={mi} className="inline-flex gap-0.5 bg-black/35 p-1 rounded">
                            {m.tiles.map((t, ti) => (
                              <MahjongTile key={ti} tile={t} size="xs" />
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex items-end gap-1 min-w-max">
                      {selectedDecision.handSnapshot.map((t, ti) => (
                        <MahjongTile key={`${t}-${ti}`} tile={t} size="sm" />
                      ))}
                    </div>
                  </div>

                  {/* Explanation */}
                  <div className="rounded-2xl bg-black/30 border border-white/10 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
                      {selectedDecision.evLoss <= 0.4 ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-amber-400" />
                      )}
                      AI 教練覆盤解析
                    </div>
                    <p className="text-sm text-emerald-50/90 leading-relaxed">
                      {selectedDecision.explanationZh}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
