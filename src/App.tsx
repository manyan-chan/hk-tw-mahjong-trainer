/**
 * Main Application Shell for 港式台灣麻雀 AI 戰術教練 (HK-Style Taiwanese 16-Tile Mahjong Trainer).
 * 100% client-side static React + TypeScript app ready for GitHub Pages.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Calculator,
  Gamepad2,
  GraduationCap,
  History,
  Sparkles,
} from 'lucide-react';
import { DrillsView } from './components/DrillsView';
import { ReplayView, type ArchivedHandReplay } from './components/ReplayView';
import { RulesEditorView } from './components/RulesEditorView';
import { SandboxView } from './components/SandboxView';
import { TableView } from './components/TableView';
import { createNewHand, type GameState } from './engine/game';
import {
  loadRulesConfig,
  saveRulesConfig,
  type RulesConfig,
} from './engine/rulesConfig';

type NavTab = 'table' | 'drills' | 'replay' | 'sandbox' | 'rules';

const REPLAY_STORAGE_KEY = 'hk_tw_mahjong_replays_v1';

function loadArchivedReplays(): ArchivedHandReplay[] {
  try {
    const raw = localStorage.getItem(REPLAY_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as ArchivedHandReplay[];
  } catch {
    // ignore
  }
  return [];
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('table');
  const [config, setConfig] = useState<RulesConfig>(loadRulesConfig);
  const [gameState, setGameState] = useState<GameState>(() =>
    createNewHand({ config: loadRulesConfig() }),
  );
  const [archivedHands, setArchivedHands] = useState<ArchivedHandReplay[]>(loadArchivedReplays);

  const handleChangeConfig = useCallback((next: RulesConfig) => {
    setConfig(next);
    saveRulesConfig(next);
  }, []);

  const handleHandFinished = useCallback((finishedState: GameState) => {
    if (!finishedState.handOver || finishedState.decisionHistory.length === 0) return;
    const ho = finishedState.handOver;
    const outcomeLabel =
      ho.outcome === 'draw'
        ? '流局'
        : ho.outcome === 'flower_win'
          ? ho.flowerWinLabel ?? '花糊'
          : ho.winner === 0
            ? ho.discarder === null
              ? '自家自摸'
              : '自家食糊'
            : ho.discarder === 0
              ? '自家出沖'
              : '他家食糊';

    const entry: ArchivedHandReplay = {
      id: `${Date.now()}-${finishedState.handNumber}`,
      handNumber: finishedState.handNumber,
      timestamp: new Date().toLocaleTimeString('zh-HK', { hour: '2-digit', minute: '2-digit' }),
      outcomeLabel,
      scoreSummary: ho.scoreResult ? `${ho.scoreResult.totalFaan}番` : outcomeLabel,
      decisions: finishedState.decisionHistory,
    };

    setArchivedHands((prev) => {
      const next = [entry, ...prev].slice(0, 20);
      try {
        localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleClearReplays = useCallback(() => {
    setArchivedHands([]);
    try {
      localStorage.removeItem(REPLAY_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    document.title = '港式台灣麻雀 AI 戰術教練 | HK-TW Mahjong Trainer';
  }, []);

  const navItems: {
    id: NavTab;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }[] = [
    { id: 'table', label: '實戰牌桌', shortLabel: '牌桌', icon: Gamepad2 },
    { id: 'drills', label: '專項訓練', shortLabel: '訓練', icon: GraduationCap },
    {
      id: 'replay',
      label: '牌譜覆盤',
      shortLabel: '覆盤',
      icon: History,
      badge: gameState.decisionHistory.length > 0 ? String(gameState.decisionHistory.length) : undefined,
    },
    { id: 'sandbox', label: '沙盒計番', shortLabel: '計番', icon: Calculator },
    { id: 'rules', label: '番數規則表', shortLabel: '規則', icon: BookOpen },
  ];

  const handleSelectTab = useCallback((tab: NavTab) => {
    setActiveTab((prev) => {
      if (prev !== tab) {
        window.scrollTo({ top: 0 });
      }
      return tab;
    });
  }, []);

  return (
    <div className="min-h-[100dvh] flex flex-col mobile-nav-offset">
      {/* Top Header & Navigation — slim brand bar on portrait phones; tabs in header on sm+ / landscape */}
      <header className="sticky top-0 landscape-unstick z-30 border-b border-emerald-500/20 bg-[#061310]/92 backdrop-blur-md safe-pt">
        <div className="max-w-[1440px] mx-auto safe-px py-1.5 lg:py-2.5 landscape-compact-py flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 shrink-0 min-w-0">
            <div className="w-7 h-7 lg:w-9 lg:h-9 rounded-lg lg:rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 flex items-center justify-center text-slate-950 font-black text-sm lg:text-lg shadow-lg shrink-0">
              雀
            </div>
            <span className="sm:hidden text-sm font-black tracking-tight text-white truncate">
              港式台灣麻雀教練
            </span>
            <div className="hidden lg:block">
              <h1 className="text-base font-black tracking-tight text-white flex items-center gap-1.5">
                港式台灣麻雀 AI 戰術教練
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/35 text-amber-300 text-[10px] font-bold">
                  <Sparkles className="w-3 h-3" />
                  16張 · 無尾牌 · 拉踢EV
                </span>
              </h1>
              <p className="text-[11px] text-emerald-200/60">
                Min/Max 牌效進張 · 精準港式台牌計番 · 報聽與拉數攻守分析
              </p>
            </div>
          </div>

          <nav
            aria-label="主導航"
            className="hidden sm:flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => handleSelectTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 lg:px-3 lg:py-2 rounded-lg lg:rounded-xl text-xs font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-emerald-500 text-slate-950 shadow-md'
                      : 'text-emerald-100/80 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                  {item.badge && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono-num font-black ${
                        active ? 'bg-slate-950/20 text-slate-950' : 'bg-emerald-500/25 text-emerald-300'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto safe-px py-1.5 sm:py-3 lg:py-4 landscape-compact-py sm:pb-4">
        {activeTab === 'table' && (
          <TableView
            config={config}
            onChangeConfig={handleChangeConfig}
            gameState={gameState}
            setGameState={setGameState}
            onOpenReplay={() => handleSelectTab('replay')}
            onHandFinished={handleHandFinished}
          />
        )}
        {activeTab === 'drills' && <DrillsView config={config} />}
        {activeTab === 'replay' && (
          <ReplayView
            currentDecisions={gameState.decisionHistory}
            archivedHands={archivedHands}
            onClearHistory={handleClearReplays}
          />
        )}
        {activeTab === 'sandbox' && <SandboxView config={config} />}
        {activeTab === 'rules' && (
          <RulesEditorView config={config} onChangeConfig={handleChangeConfig} />
        )}
      </main>

      {/* Compact Footer */}
      <footer className="landscape-hide border-t border-emerald-500/15 py-2.5 px-4 text-center text-[10px] sm:text-[11px] text-emerald-200/45">
        港式台灣麻雀 AI 戰術教練 · 改編整合開源 MIT 麻雀引擎架構（eugene-cheung/mahjong-table & mahjong-bot） · 100% 瀏覽器端離線運行
      </footer>

      {/* Bottom Tab Bar — phone portrait mode only */}
      <nav
        aria-label="主導航"
        className="sm:hidden fixed bottom-0 inset-x-0 z-40 border-t border-emerald-500/25 bg-[#061310]/95 backdrop-blur-md shadow-[0_-8px_24px_rgba(0,0,0,0.45)] safe-pb-nav"
      >
        <div className="grid grid-cols-5 safe-px pt-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleSelectTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] py-1 rounded-xl transition cursor-pointer ${
                  active
                    ? 'text-emerald-300'
                    : 'text-emerald-100/60 active:text-white active:bg-white/5'
                }`}
              >
                <span
                  className={`relative flex items-center justify-center w-10 h-6 rounded-full transition ${
                    active ? 'bg-emerald-500/22 border border-emerald-400/35' : ''
                  }`}
                >
                  <Icon className="w-[18px] h-[18px] shrink-0" />
                  {item.badge && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-emerald-400 text-slate-950 text-[9px] font-mono-num font-black flex items-center justify-center leading-none shadow-sm">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span className={`text-[10px] leading-tight ${active ? 'font-black' : 'font-semibold'}`}>
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
