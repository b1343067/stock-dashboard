// 資產配置頁存在瀏覽器裡的東西（localStorage，key 都有 stockdash: 前綴）：問卷、觀點、設定、目標配置
// ⚠️ 這些是個人資料：只存在使用者自己的瀏覽器，不會送到伺服器、也不會寫進 GitHub。
// 讀回來的資料可能是舊版或被改壞的，所以每一種都有 sanitize 函式檢查（測試在 allocationStore.test.ts）。

import type { CapSource } from "./robo";
import { KYC, type KycAnswers } from "./riskProfile";

export const KEY_KYC = "allocation:kyc";
export const KEY_VIEWS = "allocation:views";
export const KEY_SETTINGS = "allocation:settings";
export const KEY_TARGET = "allocation:target";
/** 再平衡的設定、執行紀錄（lib/rebalance.ts 的 sanitizeRebalanceSettings／sanitizeHistory 檢查） */
export const KEY_REBALANCE = "allocation:rebalance";
export const KEY_HISTORY = "allocation:history";

export interface KycState {
  answers: KycAnswers;
  texts: [string, string, string];
  /** 最後一次填寫或確認的日期（YYYY-MM-DD）：客戶資料要標記時間，太久沒確認就要重新確認；舊資料沒有 */
  updatedAt?: string;
}

export function sanitizeKyc(raw: unknown): KycState {
  const o = (raw ?? {}) as Partial<KycState>;
  const answers: KycAnswers = {};
  for (const q of KYC) {
    const v = (o.answers as Record<string, unknown> | undefined)?.[q.key];
    if (typeof v === "string" && q.options.includes(v)) answers[q.key] = v;
  }
  const texts = [0, 1, 2].map((i) => (Array.isArray(o.texts) && typeof o.texts[i] === "string" ? o.texts[i].slice(0, 500) : "")) as [string, string, string];
  const updatedAt = typeof o.updatedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.updatedAt) ? o.updatedAt : undefined;
  return { answers, texts, ...(updatedAt ? { updatedAt } : {}) };
}

export interface AllocSettings {
  /** 除了原本 10 檔以外加進來的資產 */
  extra: string[];
  /** 使用者填的 ETF 規模（十億美元） */
  caps: Record<string, number>;
  /** 估計期（年）；10 年讀 public/data/long/ 的長歷史 */
  years: 3 | 5 | 10;
  /** 市值權重的來源：latest = 最新市值與 ETF 規模、2023 = 原本版本的常數 */
  capSource: CapSource;
  /** 資產清單：default = 原本的 10 檔；holdings = 我的持股；auto（沒選過）= 有自己的持股就用持股（都會加上自己加的資產） */
  universe: "auto" | "default" | "holdings";
  /** 核心只放 ETF：排除確定是個股的資產（個股屬於自己操盤的衛星，不放進長期核心） */
  etfOnly: boolean;
}

export const DEFAULT_SETTINGS: AllocSettings = { extra: [], caps: {}, years: 5, capSource: "latest", universe: "auto", etfOnly: false };

export function sanitizeSettings(raw: unknown, known?: Set<string>): AllocSettings {
  const o = (raw ?? {}) as Partial<AllocSettings>;
  const extra = Array.isArray(o.extra) ? [...new Set(o.extra.filter((s): s is string => typeof s === "string" && (!known || known.has(s))))] : [];
  const caps: Record<string, number> = {};
  for (const [k, v] of Object.entries(o.caps ?? {})) if (typeof v === "number" && Number.isFinite(v) && v > 0) caps[k] = v;
  return { extra, caps, years: o.years === 3 || o.years === 10 ? o.years : 5, capSource: o.capSource === "2023" ? "2023" : "latest", universe: o.universe === "holdings" || o.universe === "default" ? o.universe : "auto", etfOnly: o.etfOnly === true };
}

export type TargetSource = "bl" | "mvo" | "market" | "equal" | "current" | "manual";

export interface TargetAllocation {
  /** 代號 → 權重（0～1，總和 1） */
  weights: Record<string, number>;
  source: TargetSource;
  profile: string | null;
  savedAt: string;
}

/** 權重要是非負的有限數字，總和調整成 1；全部是 0 或格式不對 → null */
export function sanitizeTarget(raw: unknown): TargetAllocation | null {
  const o = (raw ?? {}) as Partial<TargetAllocation>;
  const w: Record<string, number> = {};
  for (const [k, v] of Object.entries(o.weights ?? {})) if (typeof v === "number" && Number.isFinite(v) && v > 0) w[k] = v;
  const sum = Object.values(w).reduce((a, b) => a + b, 0);
  if (sum <= 0) return null;
  for (const k of Object.keys(w)) w[k] /= sum;
  const source: TargetSource = o.source === "mvo" || o.source === "market" || o.source === "equal" || o.source === "current" || o.source === "manual" ? o.source : "bl";
  return { weights: w, source, profile: typeof o.profile === "string" ? o.profile : null, savedAt: typeof o.savedAt === "string" ? o.savedAt : "" };
}

/**
 * 手動微調：輸入的是百分比（可能加總不是 100）。回傳總和與是否「差不多 100%」（±0.05 容許四捨五入），
 * 以及「依比例調整成 100%」後的結果（使用者按按鈕才套用）。
 */
export function checkPercents(p: Record<string, number>): { sum: number; ok: boolean; scaled: Record<string, number> } {
  const clean = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Number.isFinite(v) && v > 0 ? v : 0]));
  const sum = Object.values(clean).reduce((a, b) => a + b, 0);
  // 依比例調成 100%（到 0.1%）：每一檔各自四捨五入，加起來可能變成 99.9 或 100.1，按了還是存不了。
  // 改用「最大餘數法」：先全部無條件捨去到 0.1%，差幾個 0.1% 就補給捨去最多的那幾檔，總和一定剛好 100.0
  const keys = Object.keys(clean);
  const raw = keys.map((k) => (sum > 0 ? (clean[k] / sum) * 1000 : 0));
  const tenths = raw.map((x) => Math.floor(x + 1e-9));
  let left = sum > 0 ? 1000 - tenths.reduce((a, b) => a + b, 0) : 0;
  const order = raw.map((x, i) => [x - tenths[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    tenths[i]++;
    left--;
  }
  const scaled = Object.fromEntries(keys.map((k, i) => [k, tenths[i] / 10]));
  return { sum, ok: Math.abs(sum - 100) < 0.05, scaled };
}

// ---- 目標試算（第三階段）----
export const KEY_GOAL = "allocation:goal";
/** 匯入的交易日誌 CSV 原文（只存在這個瀏覽器） */
export const KEY_JOURNAL = "allocation:journal";

export type GoalAssumption = "bl" | "equilibrium" | "historical" | "manual";

export interface GoalSettings {
  /** 目標名稱（例如「去澳洲」） */
  label: string;
  /** 目標金額（台幣）、年限 */
  target: number;
  years: number;
  /** 起始金額、每月投入（台幣）；null = 用目前的核心持股市值／再平衡頁的每月投入 */
  initial: number | null;
  monthly: number | null;
  assumption: GoalAssumption;
  /** 手動假設的年報酬、年化波動（%） */
  muPct: number;
  sigmaPct: number;
  /** 每月手續費（台幣；null = 美股 ETF 一筆手續費 × 匯率）、換匯成本（%） */
  feePerMonth: number | null;
  fxCostPct: number;
  /** 通膨（年，%）：目標金額當作「今天的錢」；0 = 不考慮 */
  inflationPct: number;
  /** 是否計入美元兌台幣的匯率波動（用歷史匯率估計波動與相關） */
  fxRisk: boolean;
  /** 假設美元兌台幣每年變動（%）；負數 = 台幣升值，台幣計的報酬變少 */
  fxMuPct: number;
}

export const DEFAULT_GOAL: GoalSettings = { label: "", target: 3000000, years: 5, initial: null, monthly: null, assumption: "bl", muPct: 7, sigmaPct: 15, feePerMonth: null, fxCostPct: 0.1, inflationPct: 2, fxRisk: true, fxMuPct: 0 };

export function sanitizeGoal(raw: unknown): GoalSettings {
  const o = (raw ?? {}) as Partial<GoalSettings>;
  const n = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(Math.max(v, min), max) : def);
  const opt = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(v, 1e11) : null);
  return {
    label: typeof o.label === "string" ? o.label.slice(0, 40) : "",
    target: n(o.target, DEFAULT_GOAL.target, 1, 1e11),
    years: Math.round(n(o.years, DEFAULT_GOAL.years, 1, 40)),
    initial: opt(o.initial),
    monthly: opt(o.monthly),
    assumption: o.assumption === "equilibrium" || o.assumption === "historical" || o.assumption === "manual" ? o.assumption : "bl",
    muPct: n(o.muPct, DEFAULT_GOAL.muPct, -50, 100),
    sigmaPct: n(o.sigmaPct, DEFAULT_GOAL.sigmaPct, 0, 200),
    feePerMonth: opt(o.feePerMonth),
    fxCostPct: n(o.fxCostPct, DEFAULT_GOAL.fxCostPct, 0, 10),
    inflationPct: n(o.inflationPct, DEFAULT_GOAL.inflationPct, 0, 20),
    fxRisk: typeof o.fxRisk === "boolean" ? o.fxRisk : DEFAULT_GOAL.fxRisk,
    fxMuPct: n(o.fxMuPct, DEFAULT_GOAL.fxMuPct, -20, 20),
  };
}
