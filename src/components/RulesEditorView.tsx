/**
 * Complete HK-Style Taiwanese Mahjong Scoring Sheet & House Rules Editor (番數規則表與設定).
 * Displays every category, handwritten house rule, and all 13 notes from the user's PNG,
 * plus official HKMA La/Kick rules, with live editable faan overrides persisted to localStorage.
 */

import React, { useState } from 'react';
import {
  BookOpen,
  RotateCcw,
  Save,
  Sliders,
} from 'lucide-react';
import {
  DEFAULT_RULES_CONFIG,
  FAAN_CATALOG,
  SHEET_NOTES,
  getFaanValue,
  type FaanCategory,
  type RulesConfig,
} from '../engine/rulesConfig';

interface RulesEditorViewProps {
  config: RulesConfig;
  onChangeConfig: (next: RulesConfig) => void;
}

const CATEGORIES: FaanCategory[] = [
  '花字將類',
  '胡牌型式',
  '胡牌狀態',
  '胡牌時態',
  '胡牌組合',
  '組合(順子)',
  '組合(刻子)',
  '組合(四歸)',
  '組合(般高)',
  '現金獎',
  '罰則',
];

export const RulesEditorView: React.FC<RulesEditorViewProps> = ({
  config,
  onChangeConfig,
}) => {
  const [selectedCat, setSelectedCat] = useState<'all' | FaanCategory>('all');
  const [savedToast, setSavedToast] = useState(false);

  const updateFaan = (id: string, val: number) => {
    const clean = Math.max(0, Math.min(999, Math.round(val)));
    onChangeConfig({
      ...config,
      faanOverrides: { ...config.faanOverrides, [id]: clean },
    });
    setSavedToast(true);
    window.setTimeout(() => setSavedToast(false), 1200);
  };

  const resetAll = () => {
    onChangeConfig({ ...DEFAULT_RULES_CONFIG, faanOverrides: {} });
    setSavedToast(true);
    window.setTimeout(() => setSavedToast(false), 1200);
  };

  const visibleCats = selectedCat === 'all' ? CATEGORIES : [selectedCat];

  return (
    <div className="space-y-4">
      {/* Global Match Mechanics Settings */}
      <div className="rounded-3xl border border-emerald-500/25 bg-[#0a1e19]/95 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-black text-white flex items-center gap-2">
              <Sliders className="w-5 h-5 text-emerald-400" />
              牌局制度與客製番數設定（即時套用至實戰與 AI 教練）
            </h2>
            <p className="text-xs text-emerald-200/70">
              預設已完整收錄你提供的港式台灣麻雀番數表（含手寫加番、門清自摸 8 番、特殊牌型自摸 +1、無尾牌與香港麻雀協會拉/踢規則）。
            </p>
          </div>
          <div className="flex items-center gap-2">
            {savedToast && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 text-xs font-bold">
                <Save className="w-3.5 h-3.5" />
                已即時儲存
              </span>
            )}
            <button
              type="button"
              onClick={resetAll}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-amber-300 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              還原番表預設值
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="rounded-2xl bg-black/30 border border-white/10 p-3.5">
            <div className="text-emerald-200/70 mb-1">底番（每局起計底數）</div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={50}
                value={config.baseFaan}
                onChange={(e) => onChangeConfig({ ...config, baseFaan: Math.max(0, Number(e.target.value)) })}
                className="w-20 rounded-lg bg-black/50 border border-emerald-400/40 px-2.5 py-1 text-base font-black font-mono-num text-amber-300 focus:outline-none"
              />
              <span className="text-emerald-100/75">番（自摸三家各付）</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, enableLaKick: !config.enableLaKick })}
            className={`text-left rounded-2xl border p-3.5 cursor-pointer transition ${
              config.enableLaKick
                ? 'bg-emerald-500/15 border-emerald-400/50'
                : 'bg-black/30 border-white/10 opacity-75'
            }`}
          >
            <div className="font-bold text-white mb-0.5">
              拉 / 踢（滾存制度）：{config.enableLaKick ? '開啟' : '關閉'}
            </div>
            <div className="text-[11px] text-emerald-200/70">
              連食 ×1.5 向上取整；踢半 ÷2 向下取整；三口可斬拉
            </div>
          </button>

          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, noDeadWall: !config.noDeadWall })}
            className={`text-left rounded-2xl border p-3.5 cursor-pointer transition ${
              config.noDeadWall
                ? 'bg-emerald-500/15 border-emerald-400/50'
                : 'bg-black/30 border-white/10 opacity-75'
            }`}
          >
            <div className="font-bold text-white mb-0.5">
              無尾牌制（摸盡牌牆）：{config.noDeadWall ? '開啟' : '關閉'}
            </div>
            <div className="text-[11px] text-emerald-200/70">
              不留八棟尾牌，摸至最後一張流局
            </div>
          </button>

          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, enableInstantCash: !config.enableInstantCash })}
            className={`text-left rounded-2xl border p-3.5 cursor-pointer transition ${
              config.enableInstantCash
                ? 'bg-emerald-500/15 border-emerald-400/50'
                : 'bg-black/30 border-white/10 opacity-75'
            }`}
          >
            <div className="font-bold text-white mb-0.5">
              即時現金獎：{config.enableInstantCash ? '開啟' : '關閉'}
            </div>
            <div className="text-[11px] text-emerald-200/70">
              一台花(5/家)、暗槓(5/家)、七搶一(30)、八仙過海(40)
            </div>
          </button>

          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, strictFuriten: !config.strictFuriten })}
            className={`text-left rounded-2xl border p-3.5 cursor-pointer transition ${
              config.strictFuriten
                ? 'bg-emerald-500/15 border-emerald-400/50'
                : 'bg-black/30 border-white/10 opacity-75'
            }`}
          >
            <div className="font-bold text-white mb-0.5">
              打過同張禁胡：{config.strictFuriten ? '開啟' : '關閉'}
            </div>
            <div className="text-[11px] text-emerald-200/70">
              曾打過之該張牌不可食出沖亦不可自摸，其他未打過待牌仍可胡
            </div>
          </button>

          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, enableTileSwap: !config.enableTileSwap })}
            className={`text-left rounded-2xl border p-3.5 cursor-pointer transition ${
              config.enableTileSwap
                ? 'bg-emerald-500/15 border-emerald-400/50'
                : 'bg-black/30 border-white/10 opacity-75'
            }`}
          >
            <div className="font-bold text-white mb-0.5">
              開局換牌制（最多2次）：{config.enableTileSwap ? '開啟' : '關閉'}
            </div>
            <div className="text-[11px] text-emerald-200/70">
              擲骰1–3點換3張、4/5/6點換4/5/6張，隨機對象；第1次必換，第2次由莊家決定
            </div>
          </button>
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setSelectedCat('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
            selectedCat === 'all'
              ? 'bg-emerald-500 text-slate-950 border-emerald-300'
              : 'bg-black/30 text-emerald-200/75 border-white/10'
          }`}
        >
          全部類別
        </button>
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setSelectedCat(c)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
              selectedCat === c
                ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                : 'bg-black/30 text-emerald-200/75 border-white/10 hover:border-emerald-400/35'
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      {/* Full Categorized Faan Grid */}
      <div className="space-y-4">
        {visibleCats.map((cat) => {
          const defs = FAAN_CATALOG.filter((r) => r.category === cat);
          return (
            <div key={cat} className="rounded-2xl border border-emerald-500/20 bg-[#0a1d18]/90 p-4">
              <h3 className="text-sm font-black text-amber-300 mb-3">{cat}</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {defs.map((def) => {
                  const val = getFaanValue(def.id, config);
                  const isEdited = def.id in config.faanOverrides && config.faanOverrides[def.id] !== def.defaultFaan;
                  return (
                    <div
                      key={def.id}
                      className={`rounded-xl border p-3 flex items-start justify-between gap-3 ${
                        isEdited
                          ? 'bg-amber-500/10 border-amber-400/45'
                          : 'bg-black/25 border-white/10'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          <span>{def.name}</span>
                          {isEdited && (
                            <span className="text-[9px] px-1 py-0.2 rounded bg-amber-400 text-slate-950 font-extrabold">
                              自訂
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-emerald-200/65 mt-0.5 leading-snug">{def.description}</p>
                      </div>
                      {def.isNoteFormula ? (
                        <span className="shrink-0 font-mono-num text-xs font-black text-amber-300 bg-black/40 px-2 py-1 rounded-lg border border-white/10">
                          2n+1
                        </span>
                      ) : (
                        <input
                          type="number"
                          min={0}
                          max={999}
                          value={val}
                          onChange={(e) => updateFaan(def.id, Number(e.target.value))}
                          className="shrink-0 w-16 text-right font-mono-num text-sm font-black text-amber-300 bg-black/45 border border-emerald-500/30 rounded-lg px-2 py-1 focus:outline-none focus:border-amber-400"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* All 13 Notes from User's PNG + Official HKMA La/Kick Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-emerald-500/20 bg-[#0a1d18]/90 p-5">
          <h3 className="text-sm font-black text-emerald-300 mb-3 flex items-center gap-2">
            <BookOpen className="w-4 h-4" />
            番數表備註（全部 13 項嚴格執行）
          </h3>
          <ol className="space-y-1.5 text-xs text-emerald-100/85 list-decimal list-inside leading-relaxed">
            {SHEET_NOTES.map((note, idx) => (
              <li key={idx}>{note}</li>
            ))}
          </ol>
        </div>

        <div className="rounded-2xl border border-amber-400/25 bg-[#141c14]/90 p-5 space-y-2.5 text-xs text-emerald-100/85 leading-relaxed">
          <h3 className="text-sm font-black text-amber-300 flex items-center gap-2">
            <BookOpen className="w-4 h-4" />
            香港麻雀協會「拉 / 踢」正式規則摘錄
          </h3>
          <p>
            1. <strong>記拉</strong>：A 食 B 出沖或自摸，分數先記作拉數（拉一口），不即時清帳。
          </p>
          <p>
            2. <strong>拉數滾存</strong>：下局若 A 再食 B 出沖或 A 自摸，原拉數 <strong>×1.5（向上取整）</strong> 再加上今局番數（拉兩口、拉三口……）。
          </p>
          <p>
            3. <strong>踢半</strong>：若 B 反食 A 出沖或 B 自摸，B 只需付原拉數的一半（<strong>÷2 向下取整</strong>），並反過來由 A 記拉。
          </p>
          <p>
            4. <strong>結算與斬拉</strong>：若第三家食糊或 B 食第三家，原拉數即時全額結算；若被拉滿 <strong>三口</strong>，下局開始前可選擇「三口斬拉」止蝕結清。
          </p>
          <p>
            5. <strong>中途現金獎</strong>：一台花、暗槓、七搶一、八仙過海一律即時現金收付，不受拉/踢影響。
          </p>
        </div>
      </div>
    </div>
  );
};
