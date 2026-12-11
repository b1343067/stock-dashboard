// 資料健康（#/health）：把每次資料更新的紀錄（runs.json，scripts/record_run.py 產生）
// 和最新一次的逐檔結果（status.json）整理成畫面要的數字。全部是純函式，畫面只負責顯示。
//
// 為什麼要有這一頁（留痕）：data 分支只留一個 commit、status.json 每次覆蓋，
// 以前查不到「哪一天沒更新、哪一檔常常失敗」。現在每次更新都留下一筆紀錄（最多 90 次），
// 出問題時可以從這裡一路追到 GitHub Actions 當次的執行記錄。

import { missedWeekdays } from "./freshness";

export type RunResult = "ok" | "partial" | "failed";
export type StepOutcome = "success" | "failure" | "skipped" | "cancelled";
export const STEP_KEYS = ["fetch", "ml", "signalStats", "news", "notify"] as const;
export type StepKey = (typeof STEP_KEYS)[number];

/** 畫面上的步驟名稱（中文原文，顯示時再 t()） */
export const STEP_LABEL: Record<StepKey, string> = {
  fetch: "抓資料",
  ml: "ML 實驗室",
  signalStats: "訊號回測",
  news: "新聞",
  notify: "Discord 通知",
};

/** 觸發來源（中文原文，顯示時再 t()） */
export const SOURCE_LABEL: Record<string, string> = {
  cron: "每日排程（Vercel）",
  schedule: "備援排程（GitHub）",
  manual: "手動執行",
  workflow_dispatch: "手動執行",
  push: "程式更新",
};

export interface RunRecord {
  at: string; // UTC ISO 時間
  source: string;
  result: RunResult;
  total: number;
  ok: number;
  failed: string[];
  incomplete: string[];
  repaired: string[];
  steps: Record<StepKey, StepOutcome>;
  latest: Record<string, string>; // 幣別 → 最新資料日期
  durationSec?: number;
  runUrl?: string;
}

export interface TickerStatus {
  result: string; // ok | download | invalid | skipped
  reason?: string;
  lastDate?: string;
  repaired?: string[];
  incompleteLatest?: boolean;
}

export interface StatusFile {
  generatedAt: string;
  summary: { total: number; ok: number; failed: string[]; incomplete?: string[]; fx?: string; riskFree?: string };
  tickers: Record<string, TickerStatus>;
}

const strList = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : 0);

/** 讀回來的 runs.json 一筆一筆檢查；格式不對的跳過（壞掉一筆不影響整頁） */
export function sanitizeRuns(raw: unknown): RunRecord[] {
  const list = (raw as { runs?: unknown })?.runs;
  if (!Array.isArray(list)) return [];
  const out: RunRecord[] = [];
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.at !== "string" || Number.isNaN(Date.parse(o.at))) continue;
    const result: RunResult = o.result === "ok" || o.result === "partial" ? o.result : "failed";
    const stepsRaw = (o.steps ?? {}) as Record<string, unknown>;
    const steps = {} as Record<StepKey, StepOutcome>;
    for (const k of STEP_KEYS) {
      const v = stepsRaw[k];
      steps[k] = v === "success" || v === "failure" || v === "cancelled" ? v : "skipped";
    }
    const latest: Record<string, string> = {};
    for (const [cur, d] of Object.entries((o.latest ?? {}) as Record<string, unknown>)) {
      if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) latest[cur] = d;
    }
    out.push({
      at: o.at,
      source: typeof o.source === "string" ? o.source : "manual",
      result,
      total: num(o.total),
      ok: num(o.ok),
      failed: strList(o.failed),
      incomplete: strList(o.incomplete),
      repaired: strList(o.repaired),
      steps,
      latest,
      durationSec: typeof o.durationSec === "number" && o.durationSec >= 0 ? o.durationSec : undefined,
      // 只接受 GitHub Actions 的網址，避免畫面出現奇怪的連結
      runUrl: typeof o.runUrl === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(o.runUrl) ? o.runUrl : undefined,
    });
  }
  // 新的在前（檔案本來就是，但保險起見再排一次）
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** UTC 時間 → 台灣日期（YYYY-MM-DD）：每天的排程是台灣早上 6 點，用台灣日期分組才不會一天被切兩半 */
export function taipeiDate(iso: string): string {
  return new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 10);
}

export type DayState = RunResult | "none";

/**
 * 最近 days 天，每天（台灣日期）最好的結果：當天只要有一次成功就算成功。
 * 「none」＝那天完全沒有執行（GitHub 排程曾經連續兩天沒觸發，就是要讓這種情況看得到）。
 * 回傳舊到新。
 */
export function dailyTimeline(runs: RunRecord[], today: string, days = 30): { date: string; state: DayState; runs: number }[] {
  const rank: Record<DayState, number> = { none: 0, failed: 1, partial: 2, ok: 3 };
  const byDay = new Map<string, { state: DayState; runs: number }>();
  for (const r of runs) {
    const d = taipeiDate(r.at);
    const cur = byDay.get(d) ?? { state: "none" as DayState, runs: 0 };
    byDay.set(d, { state: rank[r.result] > rank[cur.state] ? r.result : cur.state, runs: cur.runs + 1 });
  }
  const out: { date: string; state: DayState; runs: number }[] = [];
  const end = Date.parse(`${today}T00:00:00Z`);
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(end - i * 86_400_000).toISOString().slice(0, 10);
    out.push({ date, ...(byDay.get(date) ?? { state: "none" as DayState, runs: 0 }) });
  }
  return out;
}

export interface HealthSummary {
  runs: number;
  okRuns: number;
  partialRuns: number;
  failedRuns: number;
  /** 有執行的天數中，至少成功一次的比例（0～1）；沒有任何紀錄時為 null */
  daySuccessRate: number | null;
  /** 完全沒有執行的天數（排程漏掉） */
  missingDays: number;
  /** 從最新一次往回數，連續完全成功幾次 */
  okStreak: number;
  lastOkAt: string | null;
  avgDurationSec: number | null;
  /** 最常失敗的股票（次數多的在前，最多 5 檔） */
  topFailed: { symbol: string; count: number }[];
  /** 最常被自動修正的股票（最多 5 檔） */
  topRepaired: { symbol: string; count: number }[];
  /** 各步驟失敗次數（沒有失敗的不列） */
  stepFailures: { step: StepKey; count: number }[];
}

function topCounts(lists: string[][], n = 5): { symbol: string; count: number }[] {
  const m = new Map<string, number>();
  for (const l of lists) for (const s of new Set(l)) m.set(s, (m.get(s) ?? 0) + 1);
  return [...m.entries()]
    .map(([symbol, count]) => ({ symbol, count }))
    .sort((a, b) => b.count - a.count || a.symbol.localeCompare(b.symbol))
    .slice(0, n);
}

/** 只看最近 days 天的紀錄算摘要（today 是台灣日期） */
export function healthSummary(all: RunRecord[], today: string, days = 30): HealthSummary {
  const timeline = dailyTimeline(all, today, days);
  const first = timeline[0].date;
  const runs = all.filter((r) => taipeiDate(r.at) >= first && taipeiDate(r.at) <= today);
  const ran = timeline.filter((d) => d.state !== "none");
  let okStreak = 0;
  for (const r of runs) {
    if (r.result !== "ok") break;
    okStreak++;
  }
  const durations = runs.map((r) => r.durationSec).filter((x): x is number => x !== undefined);
  const stepFailures = STEP_KEYS.map((step) => ({ step, count: runs.filter((r) => r.steps[step] === "failure").length })).filter((x) => x.count > 0);
  return {
    runs: runs.length,
    okRuns: runs.filter((r) => r.result === "ok").length,
    partialRuns: runs.filter((r) => r.result === "partial").length,
    failedRuns: runs.filter((r) => r.result === "failed").length,
    daySuccessRate: ran.length ? ran.filter((d) => d.state === "ok").length / ran.length : null,
    // 紀錄開始之前的天數不算「漏掉」（第一次有紀錄之前，本來就沒有 runs.json）
    missingDays: runs.length ? timeline.filter((d) => d.state === "none" && d.date >= taipeiDate(runs[runs.length - 1].at)).length : 0,
    okStreak,
    lastOkAt: all.find((r) => r.result === "ok")?.at ?? null,
    avgDurationSec: durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null,
    topFailed: topCounts(runs.map((r) => [...r.failed, ...r.incomplete])),
    topRepaired: topCounts(runs.map((r) => r.repaired)),
    stepFailures,
  };
}

export type IssueKind = "failed" | "incomplete" | "repaired";
export interface TickerIssue {
  symbol: string;
  kind: IssueKind;
  /** 失敗原因或自動修正內容（Python 寫的中文，畫面直接顯示） */
  detail: string[];
}

/** 最新一次更新裡有狀況的股票：失敗 → 最新一天空白 → 有自動修正；全部正常的不列 */
export function tickerIssues(status: StatusFile | null): TickerIssue[] {
  if (!status?.tickers) return [];
  const order: Record<IssueKind, number> = { failed: 0, incomplete: 1, repaired: 2 };
  const out: TickerIssue[] = [];
  for (const [symbol, r] of Object.entries(status.tickers)) {
    if (!r || typeof r !== "object") continue;
    const repaired = strList(r.repaired);
    if (r.result !== "ok") out.push({ symbol, kind: "failed", detail: [typeof r.reason === "string" ? r.reason : r.result, ...repaired] });
    else if (r.incompleteLatest) out.push({ symbol, kind: "incomplete", detail: repaired });
    else if (repaired.length) out.push({ symbol, kind: "repaired", detail: repaired });
  }
  return out.sort((a, b) => order[a.kind] - order[b.kind] || a.symbol.localeCompare(b.symbol));
}

/** 各幣別的資料日期落後幾個平日（美股、台股分開看；落後 ≥ 3 個平日在頁首也會提醒） */
export function latestLag(latest: Record<string, string>, today: string): { currency: string; date: string; missed: number }[] {
  return Object.entries(latest)
    .map(([currency, date]) => ({ currency, date, missed: missedWeekdays(date, today) }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

/** 最新一次的整體結論（畫面最上面那一行一直顯示） */
export function latestVerdict(runs: RunRecord[]): { level: "ok" | "warn" | "bad" | "none"; run: RunRecord | null } {
  const run = runs[0] ?? null;
  if (!run) return { level: "none", run };
  return { level: run.result === "ok" ? "ok" : run.result === "partial" ? "warn" : "bad", run };
}
