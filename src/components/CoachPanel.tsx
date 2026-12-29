/**
 * Reusable AI Strategy Coach & Min/Max EV Analysis Panel.
 * Displays tactical stance, top candidate discards (Shanten, Ukeire, Faan EV, Danger %),
 * Ting vs Silent comparison, and Opponent Threat / La Radar.
 */

import React, { useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Flame,
  Shield,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import type {
  CallAdviceReport,
  DiscardAdviceReport,
  DiscardEvaluation,
} from '../engine/coach';
import { TILE_SHORT_ZH, type StandardTileId } from '../engine/tiles';
import { MahjongTile } from './MahjongTile';

interface CoachPanelProps {
  report: DiscardAdviceReport | null;
  callReport?: CallAdviceReport | null;
  onHighlightTile?: (tile: StandardTileId | null) => void;
  compact?: boolean;
}

const STANCE_STYLES = {
  all_in_attack: {
    bg: 'bg-emerald-500/15 border-emerald-400/40',
    badge: 'bg-emerald-500 text-slate-950',
    icon: Flame,
  },
  balanced_push: {
    bg: 'bg-teal-500/15 border-teal-400/35',
    badge: 'bg-teal-400 text-slate-950',
    icon: TrendingUp,
  },
  cautious_pivot: {
    bg: 'bg-amber-500/15 border-amber-400/40',
    badge: 'bg-amber-400 text-slate-950',
    icon: AlertTriangle,
  },
  full_fold: {
    bg: 'bg-rose-500/18 border-rose-500/45',
    badge: 'bg-rose-500 text-white',
    icon: Shield,
  },
};

export const CoachPanel: React.FC<CoachPanelProps> = ({
  report,
  callReport,
  onHighlightTile,
  compact = false,
}) => {
  const [expandedTile, setExpandedTile] = useState<StandardTileId | null>(null);

  if (!report && !callReport) {
    return (
      <div className="rounded-2xl border border-emerald-500/20 bg-[#0b1f1a]/90 p-5 text-center text-sm text-emerald-200/60">
        <Brain className="w-6 h-6 mx-auto mb-2 text-emerald-400/70" />
        輪到你摸牌或鳴牌時，AI 教練會即時顯示牌效、番數期望值與攻守危險度分析。
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Call EV Report if currently deciding a claim */}
      {callReport && (
        <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4">
          <div className="flex items-center gap-2 text-amber-300 font-bold text-sm mb-2">
            <Sparkles className="w-4 h-4" />
            鳴牌 / 開槓 EV 比較
          </div>
          <p className="text-xs text-amber-100/90 leading-relaxed mb-3">{callReport.summaryZh}</p>
          <div className="space-y-1.5">
            {callReport.options.map((opt, idx) => (
              <div
                key={`${opt.option.kind}-${opt.option.labelZh}`}
                className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs border ${
                  idx === 0
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-100'
                    : 'bg-black/25 border-white/10 text-emerald-100/75'
                }`}
              >
                <div>
                  <span className="font-bold mr-1.5">{idx === 0 ? '★ ' : ''}{opt.option.labelZh}</span>
                  <span className="text-[11px] opacity-80">
                    (
                    {opt.bestShapeAfter && opt.bestShapeAfter !== 'standard'
                      ? `${
                          opt.bestShapeAfter === 'ligu'
                            ? '嚦咕'
                            : opt.bestShapeAfter === 'shiliubuda'
                              ? '十六不搭'
                              : '十三么'
                        } `
                      : ''}
                    {opt.shantenAfter === 0 ? '聽牌' : `${opt.shantenAfter}向聽`} · {opt.ukeireAfter}張)
                  </span>
                  {opt.instantCashBonus > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-400/25 text-amber-300 font-bold text-[10px]">
                      現金 +{opt.instantCashBonus}
                    </span>
                  )}
                </div>
                <span className="font-mono-num font-bold text-emerald-300">EV {opt.netEv.toFixed(1)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {report && (
        <>
          {/* Tactical Stance Banner */}
          {(() => {
            const st = STANCE_STYLES[report.stance];
            const Icon = st.icon;
            return (
              <div className={`rounded-2xl border p-3.5 ${st.bg}`}>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-extrabold ${st.badge}`}>
                      <Icon className="w-3.5 h-3.5" />
                      {report.stanceLabelZh}
                    </span>
                    <span className="text-xs text-emerald-100/70">最佳切牌</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-emerald-200">
                      {TILE_SHORT_ZH[report.bestDiscard.tile]}
                    </span>
                    <span className="font-mono-num text-xs font-bold text-emerald-400">
                      EV {report.bestDiscard.netEv.toFixed(1)}
                    </span>
                  </div>
                </div>
                <p className="text-xs text-emerald-50/85 leading-relaxed">{report.stanceSummaryZh}</p>
              </div>
            );
          })()}

          {/* Ting (報聽) vs Silent Tenpai EV Card */}
          {report.tingRecommendation?.canTing && (
            <div className="rounded-2xl border border-amber-400/35 bg-[#1a1a0d]/85 p-3.5">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5" />
                  聽牌決策：報聽 (+5番) vs 默聽
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    report.tingRecommendation.shouldTing
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-sky-400/20 text-sky-300 border border-sky-400/40'
                  }`}
                >
                  {report.tingRecommendation.shouldTing ? '建議報聽！' : '建議默聽'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 my-2 text-xs font-mono-num">
                <div className="rounded-lg bg-black/30 p-2 border border-white/5">
                  <div className="text-[10px] text-emerald-200/60">宣告報聽 EV</div>
                  <div className="text-sm font-bold text-amber-300">{report.tingRecommendation.tingEv.toFixed(1)}</div>
                </div>
                <div className="rounded-lg bg-black/30 p-2 border border-white/5">
                  <div className="text-[10px] text-emerald-200/60">保持默聽 EV</div>
                  <div className="text-sm font-bold text-sky-300">{report.tingRecommendation.silentEv.toFixed(1)}</div>
                </div>
              </div>
              <p className="text-[11px] text-amber-100/80 leading-relaxed">{report.tingRecommendation.reasonZh}</p>
            </div>
          )}

          {/* Top 5 Candidate Discards Table */}
          <div className="rounded-2xl border border-emerald-500/20 bg-[#0a1d18]/90 p-3.5">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-bold text-emerald-200 flex items-center gap-1.5">
                <Brain className="w-3.5 h-3.5 text-emerald-400" />
                Top 切牌期望值排行 (點擊展開聽張)
              </span>
              <span className="text-[10px] text-emerald-300/60 font-mono-num">
                安全牌：{TILE_SHORT_ZH[report.safestDiscard.tile]}
              </span>
            </div>

            <div className="space-y-1.5">
              {report.candidates.slice(0, compact ? 4 : 6).map((cand: DiscardEvaluation, idx: number) => {
                const isExpanded = expandedTile === cand.tile;
                const diffFromBest = cand.netEv - report.bestDiscard.netEv;
                const dangerColor =
                  cand.safety.dangerScore >= 40
                    ? 'text-rose-400'
                    : cand.safety.dangerScore >= 20
                      ? 'text-amber-300'
                      : 'text-sky-300';

                return (
                  <div
                    key={cand.tile}
                    onMouseEnter={() => onHighlightTile?.(cand.tile)}
                    onMouseLeave={() => onHighlightTile?.(null)}
                    onClick={() => setExpandedTile(isExpanded ? null : cand.tile)}
                    className={`rounded-xl border px-2.5 py-2 cursor-pointer transition-colors ${
                      idx === 0
                        ? 'bg-emerald-500/15 border-emerald-400/45'
                        : 'bg-black/25 border-white/10 hover:border-emerald-400/30'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono-num text-[11px] font-bold text-emerald-300/70 w-4">
                        #{idx + 1}
                      </span>
                      <MahjongTile tile={cand.tile} size="xs" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold text-white">
                            {cand.bestShape !== 'standard'
                              ? `${
                                  cand.bestShape === 'ligu'
                                    ? '嚦咕 '
                                    : cand.bestShape === 'shiliubuda'
                                      ? '十六不搭 '
                                      : '十三么 '
                                }`
                              : ''}
                            {cand.shanten === 0 ? '聽牌' : `${cand.shanten}向聽`}
                          </span>
                          <span className="text-[11px] font-mono-num text-emerald-300">
                            {cand.ukeireCount}張
                          </span>
                          <span className="text-[11px] font-mono-num text-amber-300/90">
                            價值≈{Math.round(cand.expectedWinFaan)}
                          </span>
                          <span className={`text-[11px] font-mono-num font-semibold ${dangerColor}`}>
                            危{cand.safety.dangerScore}%
                          </span>
                        </div>
                        <div className="flex items-center gap-1 flex-wrap mt-0.5">
                          {cand.safety.safetyTags.slice(0, 1).map((tag) => (
                            <span
                              key={tag}
                              className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-300 text-[10px]"
                            >
                              {tag}
                            </span>
                          ))}
                          {cand.targetPatterns.slice(0, 2).map((p) => (
                            <span
                              key={p}
                              className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-200/85 text-[10px]"
                            >
                              {p}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="text-right font-mono-num">
                        <div className="text-xs font-bold text-emerald-300">{cand.netEv.toFixed(1)}</div>
                        {idx > 0 && (
                          <div className="text-[10px] text-rose-300/80">{diffFromBest.toFixed(1)}</div>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-2 pt-2 border-t border-white/10 text-[11px] space-y-1.5">
                        <p className="text-emerald-100/85">{cand.reasonZh}</p>
                        {cand.safety.dangerReasons.length > 0 && (
                          <p className="text-rose-300">
                            風險警示：{cand.safety.dangerReasons.join(' · ')}（預期放銃損失 -{cand.safety.expectedDealInLoss}）
                          </p>
                        )}
                        {cand.ukeireTiles.length > 0 && (
                          <div>
                            <div className="text-[10px] text-emerald-300/70 mb-1">
                              有效進張 / 聽牌（共 {cand.ukeireCount} 枚剩餘）：
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {cand.ukeireTiles.slice(0, 14).map((u) => (
                                <span
                                  key={u.tile}
                                  className="inline-flex items-center gap-1 rounded bg-black/40 border border-white/10 px-1.5 py-0.5 text-[10px]"
                                >
                                  <span className="text-white font-semibold">{TILE_SHORT_ZH[u.tile]}</span>
                                  <span className="font-mono-num text-emerald-400">×{u.remaining}</span>
                                </span>
                              ))}
                              {cand.ukeireTiles.length > 14 && (
                                <span className="text-[10px] text-emerald-300/60">+{cand.ukeireTiles.length - 14}種</span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Opponent Threat & La Radar */}
          <div className="rounded-2xl border border-emerald-500/20 bg-[#0a1d18]/90 p-3.5">
            <div className="text-xs font-bold text-emerald-200 mb-2 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-sky-400" />
              三家對手威脅與拉數雷達
            </div>
            <div className="space-y-1.5">
              {report.threats.map((th) => {
                const pct = Math.round(th.threatScore * 100);
                const seatLabels = ['自家', '下家', '對家', '上家'];
                return (
                  <div key={th.seat} className="rounded-lg bg-black/25 px-2.5 py-1.5 border border-white/5">
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-semibold text-emerald-100">{seatLabels[th.seat]}</span>
                      <div className="flex items-center gap-2 font-mono-num text-[11px]">
                        <span className="text-amber-300/90">估打點≈{th.estimatedFaan}</span>
                        <span className={pct >= 70 ? 'text-rose-400 font-bold' : pct >= 40 ? 'text-amber-300' : 'text-emerald-300'}>
                          威脅 {pct}%
                        </span>
                      </div>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden mb-1">
                      <div
                        className={`h-full rounded-full transition-all ${
                          pct >= 70 ? 'bg-rose-500' : pct >= 40 ? 'bg-amber-400' : 'bg-emerald-400'
                        }`}
                        style={{ width: `${Math.max(5, pct)}%` }}
                      />
                    </div>
                    {th.suspectedPatterns.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {th.suspectedPatterns.map((sp) => (
                          <span
                            key={sp}
                            className="px-1.5 py-0.2 rounded bg-rose-500/18 text-rose-200 text-[10px] border border-rose-500/30"
                          >
                            {sp}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
