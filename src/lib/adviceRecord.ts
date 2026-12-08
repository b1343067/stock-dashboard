// 可審查的建議單（課程第 12 單元「輸出：可審查的建議物件」；測試在 adviceRecord.test.ts）
//
// 為什麼？「建議」和「交易指令」要分開：網站只產生建議，下單一定是使用者自己到券商做（人工核准）。
// 建議要能事後檢查：當時根據什麼資料（輸入與時間）、用什麼方法與參數（假設與版本）、
// 為什麼這樣建議（理由）、檢查有沒有通過（建議前檢查、壓力測試）。
// 這裡把這些整理成一個 JSON 物件，讓使用者下載保存。
// ⚠️ 內容包含個人的風險屬性與配置，只在瀏覽器產生、下載到使用者自己的電腦，不會上傳。

import type { GateIssue } from "./adviceGate";

/** 建議單格式版本；改欄位時要加 1 */
export const ADVICE_SCHEMA = 1;
/** 計算方法的版本（改了演算法或參數要更新，事後才知道當時是用哪一版算的） */
export const MODEL_VERSION = "robo-1.3（BL δ=2.5 τ=0.05、MVO 投影梯度、滾動回測、兩因子壓力測試）";

export interface AdviceInput {
  now: Date;
  profile: string;
  lambda: number;
  kycUpdatedAt?: string;
  dataDate: string | null;
  estimation: { from: string; to: string; years: number; capSource: string; rf: number; views: number; universe: string };
  method: string;
  tickers: string[];
  weights: number[];
  rationale: string[];
  checks: GateIssue[];
  stress?: { scenario: string; loss: number }[];
}

export interface AdviceRecord {
  type: "stockdash-advice";
  schema: number;
  id: string;
  createdAt: string;
  /** 明確標示：這不是交易指令 */
  isOrder: false;
  approval: { required: true; by: string; how: string };
  versions: { model: string; dataDate: string | null };
  inputs: { profile: string; lambda: number; kycUpdatedAt: string | null; estimation: AdviceInput["estimation"] };
  recommendation: { method: string; weights: Record<string, number> };
  rationale: string[];
  assumptions: string[];
  checks: { level: string; text: string }[];
  stress: { scenario: string; loss: number }[];
}

/** 把 {0}{1} 代入參數（建議單裡存中文原文，方便日後人工閱讀） */
const fill = (text: string, params: (string | number)[]) => text.replace(/\{(\d+)\}/g, (_, i) => String(params[Number(i)] ?? ""));

export function buildAdviceRecord(a: AdviceInput): AdviceRecord {
  const createdAt = a.now.toISOString();
  return {
    type: "stockdash-advice",
    schema: ADVICE_SCHEMA,
    id: `adv-${createdAt.replace(/\D/g, "").slice(0, 14)}`,
    createdAt,
    isOrder: false,
    approval: { required: true, by: "使用者本人", how: "這是建議，不是交易指令；網站不連接任何券商帳戶，下單由使用者自行決定並執行。" },
    versions: { model: MODEL_VERSION, dataDate: a.dataDate },
    inputs: { profile: a.profile, lambda: a.lambda, kycUpdatedAt: a.kycUpdatedAt ?? null, estimation: a.estimation },
    recommendation: { method: a.method, weights: Object.fromEntries(a.tickers.map((t, i) => [t, Math.round(a.weights[i] * 10000) / 10000]).filter(([, w]) => (w as number) > 0)) },
    rationale: a.rationale,
    assumptions: [
      `預期報酬與共變異數用 ${a.estimation.from} ～ ${a.estimation.to} 的日報酬估計（近 ${a.estimation.years} 年）`,
      `無風險利率 ${(a.estimation.rf * 100).toFixed(2)}%；市值權重來源：${a.estimation.capSource}；啟用觀點 ${a.estimation.views} 個`,
      "滾動回測顯示：預期報酬的誤差很大，只能當作假設；風險（波動）的估計比較可靠",
      "壓力測試是證據，不是保證：結果受情境、資料與假設限制",
    ],
    checks: a.checks.map((c) => ({ level: c.level, text: fill(c.text, c.params) })),
    stress: (a.stress ?? []).map((s) => ({ scenario: s.scenario, loss: Math.round(s.loss * 10000) / 10000 })),
  };
}

/** 檔名：stockdash-advice-YYYYMMDD-HHMM.json（列在 .gitignore，不小心放進專案也不會被 commit） */
export function adviceFileName(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `stockdash-advice-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
}
