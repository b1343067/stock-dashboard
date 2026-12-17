// 每日 Discord 通知：純函式，測試在 notify.test.ts
//
// 流程（scripts/notify.ts，由每天早上的 GitHub Actions 執行）：
//   config/notify.json（關注清單、價位、規則）+ 最新的 screener.json
//     → 🚨 特別注意：關注的股票有大事（大漲大跌、碰到價位、接近 52 週新高新低、出現危險訊號）
//     → 📊 每日摘要：市場、我關注的股票、💎 基本面（創新高新低、殖利率、本益比、除息、分割）、⚠️ 危險訊號、✅ 偏多訊號
//     → 組成 Discord 的彩色卡片（embed）送出
// 判斷都用網站篩選器同一套程式（runScreen），所以結果和網頁一致。
// ⚠️ config/notify.json 在公開儲存庫裡：只放關注清單與條件，不要放持股數量或成本。

import { dedupeNews, rankMarketNews, recentNews, type EarningsItem, type NewsItem } from "./finnhub";
import { breadth, topMovers } from "./market";
import type { MlVolData } from "./ml";
import { runScreen, sanitizeConditions, type CombineMode, type Condition, type ScreenerData, type ScreenerTicker } from "./screener";
import { macdStatus, maStatus, rsiStatus } from "./signals";
import type { SignalStatsFile } from "./signalStats";
import type { TickerSummary } from "./types";

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------

export interface NotifyRule {
  name: string;
  mode: CombineMode;
  /** 只篩某個分類；"all" = 全部 */
  category: string;
  conditions: Condition[];
}

export interface PriceAlert {
  symbol: string;
  /** 收盤價「向上穿越」這個價位時通知 */
  above: number | null;
  /** 收盤價「向下穿越」這個價位時通知 */
  below: number | null;
}

export interface NotifyConfig {
  siteUrl: string;
  /** 市場摘要的大盤指標 */
  benchmarks: string[];
  /** 不想在通知裡看到的股票（市場排行、訊號都略過） */
  exclude: string[];
  /** 漲幅／跌幅各列幾名 */
  topMovers: number;
  /** 我關注的股票（每天列出狀態；有大事會「特別注意」） */
  watch: string[];
  /** 關注的股票單日漲跌超過幾 % 算大事 */
  bigMovePct: number;
  /** 關注的股票距 52 週高／低點幾 % 以內算大事 */
  near52wPct: number;
  priceAlerts: PriceAlert[];
  /** ⚠️ 危險訊號規則（掃全部股票） */
  danger: NotifyRule[];
  /** ✅ 偏多訊號規則（掃全部股票） */
  rules: NotifyRule[];
  /** 💎 基本面通知（掃全部股票） */
  fundamental: FundamentalConfig;
}

/**
 * 基本面通知的設定。使用者：「這些都是技術面的，有沒有基本面的通知，像是創新高之類的」。
 * 殖利率、本益比只在「剛跨過門檻」那天通知（和上一次比），否則高殖利率的 ETF 會天天出現。
 */
export interface FundamentalConfig {
  /** 今天創 52 週新高／新低 */
  new52w: boolean;
  /** 殖利率升到幾 % 以上（null＝不通知） */
  yieldAbove: number | null;
  /** 本益比降到幾倍以下（null＝不通知；ETF 沒有本益比） */
  peBelow: number | null;
  /** 幾天內要除息就提醒（0＝不通知） */
  exDividendDays: number;
  /** 剛除息、剛分割 */
  corporate: boolean;
}

export const DEFAULT_FUNDAMENTAL: FundamentalConfig = { new52w: true, yieldAbove: 4, peBelow: 15, exDividendDays: 7, corporate: true };

const DEFAULT_SITE = "https://stock-dashboard-peach-sigma.vercel.app/";
const one = (kind: Condition["kind"], extra: Record<string, unknown> = {}) => ({ kind, tf: "daily", ...extra });

/** 設定檔沒寫 danger 時用的預設危險訊號 */
export const DEFAULT_DANGER = [
  { name: "MACD 死亡交叉", conditions: [one("macdDeath", { n: 1 })] },
  { name: "50／200 日線死亡交叉", conditions: [one("maCrossDown", { ma: 50, ma2: 200, n: 3 })] },
  { name: "RSI 急轉直下", conditions: [one("rsiDrop", { value: 15, n: 3 })] },
  { name: "跌破 200 日線", conditions: [one("priceCrossDownMa", { ma: 200, n: 1 })] },
  { name: "跌破布林下軌", conditions: [one("bbBreakDown", { band: "lower", n: 1 })] },
];

function sanitizeRules(raw: unknown): NotifyRule[] {
  const rules: NotifyRule[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const x = (r ?? {}) as Record<string, unknown>;
    const conditions = sanitizeConditions(x.conditions);
    if (typeof x.name !== "string" || !x.name.trim() || conditions.length === 0) continue;
    rules.push({
      name: x.name.trim().slice(0, 40),
      mode: x.mode === "or" ? "or" : "and",
      category: typeof x.category === "string" && x.category ? x.category : "all",
      conditions,
    });
  }
  return rules;
}

const symbols = (raw: unknown, fallback: string[]): string[] =>
  Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string" && !!s.trim()).map((s) => s.trim().toUpperCase()).slice(0, 30) : fallback;
const num = (v: unknown, d: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : d);
const pos = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/** 檢查設定檔格式；缺的欄位補預設值，壞掉的規則丟掉 */
export function sanitizeNotifyConfig(raw: unknown): NotifyConfig {
  const o = (raw ?? {}) as Record<string, unknown>;
  const site = typeof o.siteUrl === "string" && /^https:\/\//.test(o.siteUrl) ? o.siteUrl : DEFAULT_SITE;
  const alerts: PriceAlert[] = [];
  for (const a of Array.isArray(o.priceAlerts) ? o.priceAlerts : []) {
    const x = (a ?? {}) as Record<string, unknown>;
    const symbol = typeof x.symbol === "string" ? x.symbol.trim().toUpperCase() : "";
    const above = pos(x.above);
    const below = pos(x.below);
    if (symbol && (above !== null || below !== null)) alerts.push({ symbol, above, below });
  }
  return {
    siteUrl: site.endsWith("/") ? site : `${site}/`,
    benchmarks: symbols(o.benchmarks, ["VOO", "QQQ", "VT"]),
    exclude: symbols(o.exclude, []),
    topMovers: Math.round(num(o.topMovers, 3, 0, 10)),
    watch: symbols(o.watch, []),
    bigMovePct: num(o.bigMovePct, 5, 0.1, 100),
    near52wPct: num(o.near52wPct, 1, 0, 50),
    priceAlerts: alerts,
    danger: sanitizeRules(o.danger === undefined ? DEFAULT_DANGER : o.danger),
    rules: sanitizeRules(o.rules),
    fundamental: sanitizeFundamental(o.fundamental),
  };
}

function sanitizeFundamental(raw: unknown): FundamentalConfig {
  if (raw === undefined) return { ...DEFAULT_FUNDAMENTAL };
  const o = (raw ?? {}) as Record<string, unknown>;
  // 填 null 或 0 代表關掉這一項
  const opt = (v: unknown, d: number | null, max: number) => (v === null || v === 0 ? null : v === undefined ? d : num(v, d ?? 0, 0.01, max) || null);
  return {
    new52w: o.new52w !== false,
    yieldAbove: opt(o.yieldAbove, DEFAULT_FUNDAMENTAL.yieldAbove, 50),
    peBelow: opt(o.peBelow, DEFAULT_FUNDAMENTAL.peBelow, 500),
    exDividendDays: Math.round(num(o.exDividendDays, DEFAULT_FUNDAMENTAL.exDividendDays, 0, 60)),
    corporate: o.corporate !== false,
  };
}

// ---------------------------------------------------------------------------
// 判斷
// ---------------------------------------------------------------------------

/** 一檔股票符合了哪些規則（同一檔的多個訊號合併成一行） */
export interface SignalHit {
  ticker: ScreenerTicker;
  rules: string[];
  isNew: boolean;
}

/** 上一次通知的紀錄（存在 data 分支的 notify-state.json）：判斷「新出現」與避免同一天重複通知 */
export interface NotifyState {
  dataDate: string;
  /** 各市場的最新日期（例如 "TWD:2026-11-17|USD:2026-11-16"），用來判斷「這份資料通知過了沒」 */
  dataKey?: string;
  /** 「規則名稱 → 符合的代號」 */
  rules: Record<string, string[]>;
  /** 基本面：已經在門檻內的代號（殖利率、本益比）、已經提醒過的除息（「代號:日期」）；舊紀錄沒有 */
  fund?: { yield: string[]; pe: string[]; exDiv: string[] };
}

/** 跑一組規則，依股票合併。previous 是上一次的紀錄（沒有就全部算新的） */
export function evaluateSignals(data: ScreenerData, rules: NotifyRule[], previous: NotifyState | null, watch: string[] = []): SignalHit[] {
  const map = new Map<string, SignalHit>();
  for (const rule of rules) {
    const pool = rule.category === "all" ? data.tickers : data.tickers.filter((tk) => (tk.category ?? "") === rule.category);
    const before = new Set(previous?.rules[rule.name] ?? []);
    for (const r of runScreen(pool, rule.conditions, rule.mode)) {
      if (!r.matched) continue;
      const hit = map.get(r.ticker.symbol) ?? { ticker: r.ticker, rules: [], isNew: false };
      hit.rules.push(rule.name);
      if (!before.has(r.ticker.symbol)) hit.isNew = true;
      map.set(r.ticker.symbol, hit);
    }
  }
  // 排序：關注的股票 → 新出現的 → 訊號多的 → 代號
  const w = new Set(watch);
  return [...map.values()].sort(
    (a, b) =>
      Number(w.has(b.ticker.symbol)) - Number(w.has(a.ticker.symbol)) ||
      Number(b.isNew) - Number(a.isNew) ||
      b.rules.length - a.rules.length ||
      a.ticker.symbol.localeCompare(b.ticker.symbol),
  );
}

/** 去掉 exclude 裡的股票 */
export function withoutExcluded(data: ScreenerData, cfg: NotifyConfig): ScreenerData {
  if (cfg.exclude.length === 0) return data;
  const ex = new Set(cfg.exclude);
  return { ...data, tickers: data.tickers.filter((tk) => !ex.has(tk.symbol)) };
}

/**
 * 這份資料的識別：每個市場（幣別）各自的最新日期。
 * 為什麼不只用「最新日期」？台股和美股收盤日不同：例如台股 11/17、美股 11/16 的資料，
 * 和隔天台股 11/17、美股 11/17 的資料，最新日期都是 11/17，會被誤判成「已經通知過」。
 */
export function dataKeyOf(data: ScreenerData): string {
  const latest = new Map<string, string>();
  for (const tk of data.tickers) {
    const cur = latest.get(tk.currency);
    if (!cur || tk.lastDate > cur) latest.set(tk.currency, tk.lastDate);
  }
  return [...latest.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([c, d]) => `${c}:${d}`)
    .join("|");
}

export function buildState(dataDate: string, allData: ScreenerData, cfg: NotifyConfig): NotifyState {
  const data = withoutExcluded(allData, cfg);
  const rules: Record<string, string[]> = {};
  for (const rule of [...cfg.danger, ...cfg.rules]) {
    const pool = rule.category === "all" ? data.tickers : data.tickers.filter((tk) => (tk.category ?? "") === rule.category);
    rules[rule.name] = runScreen(pool, rule.conditions, rule.mode)
      .filter((r) => r.matched)
      .map((r) => r.ticker.symbol);
  }
  return { dataDate, dataKey: dataKeyOf(allData), rules, fund: fundamentalEvents(data, cfg.fundamental, null, dataDate).state };
}

// ---------------------------------------------------------------------------
// 💎 基本面
// ---------------------------------------------------------------------------

export interface FundamentalEvents {
  newHigh: ScreenerTicker[];
  newLow: ScreenerTicker[];
  /** 殖利率剛升到門檻以上 */
  yieldUp: ScreenerTicker[];
  /** 本益比剛降到門檻以下 */
  peDown: ScreenerTicker[];
  /** 幾天內要除息（還沒提醒過的） */
  exDivSoon: { ticker: ScreenerTicker; date: string; amount: number | null }[];
  /** 最新一根 K 棒是除息日／分割日 */
  dividends: { ticker: ScreenerTicker; date: string; amount: number }[];
  splits: { ticker: ScreenerTicker; date: string; ratio: number }[];
  /** 存回 notify-state.json，明天用來判斷「剛跨過」 */
  state: NonNullable<NotifyState["fund"]>;
}

/** YYYY-MM-DD 加幾天（用 UTC 算，不受時區影響） */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "TWD:2026-11-17|USD:2026-11-16" → {TWD: "2026-11-17", USD: "2026-11-16"} */
function parseDataKey(key: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (key ?? "").split("|")) {
    const [c, d] = part.split(":");
    if (c && d) out[c] = d;
  }
  return out;
}

/**
 * 找出今天的基本面大事。dataDate＝這份資料最新的日期（除息「幾天內」從這天算，不看電腦時鐘，結果才固定）。
 *
 * 「今天」的判斷：只看這次真的有更新的股票（最新日期比上一次通知時新）。
 * 例如只有美股更新、台股沒更新時，台股昨天的新高不會再通知一次。
 */
export function fundamentalEvents(data: ScreenerData, cfg: FundamentalConfig, previous: NotifyState | null, dataDate: string): FundamentalEvents {
  const prevDate = parseDataKey(previous?.dataKey);
  const fresh = (tk: ScreenerTicker) => !prevDate[tk.currency] || tk.lastDate > prevDate[tk.currency];
  // 「剛發生」的事件：日期在上次通知之後、最新一根（含）之前；沒有上次紀錄就只算最新一根那天
  const happened = (tk: ScreenerTicker, date: string) => date <= tk.lastDate && (prevDate[tk.currency] ? date > prevDate[tk.currency] : date === tk.lastDate);
  const out: FundamentalEvents = { newHigh: [], newLow: [], yieldUp: [], peDown: [], exDivSoon: [], dividends: [], splits: [], state: { yield: [], pe: [], exDiv: [] } };
  const before = previous?.fund;
  const until = addDays(dataDate, cfg.exDividendDays);

  for (const tk of data.tickers) {
    const f = tk.fundamentals;
    if (cfg.new52w && f && fresh(tk)) {
      if (f.high52w != null && f.high52wPrev != null && f.high52w > f.high52wPrev) out.newHigh.push(tk);
      if (f.low52w != null && f.low52wPrev != null && f.low52w < f.low52wPrev) out.newLow.push(tk);
    }
    // 門檻：今天在門檻內、昨天不在（沒有昨天的紀錄＝第一次，全部列出）
    if (cfg.yieldAbove !== null && f?.dividendYield != null && f.dividendYield >= cfg.yieldAbove) {
      out.state.yield.push(tk.symbol);
      if (!before?.yield.includes(tk.symbol)) out.yieldUp.push(tk);
    }
    // 本益比只看個股：Yahoo 偶爾給 ETF 本益比（例如 VWO 4.5 倍），意義不同也不可靠
    if (cfg.peBelow !== null && f?.quoteType !== "ETF" && f?.pe != null && f.pe > 0 && f.pe <= cfg.peBelow) {
      out.state.pe.push(tk.symbol);
      if (!before?.pe.includes(tk.symbol)) out.peDown.push(tk);
    }
    // 即將除息：除息日在資料日期之後的 N 天內，同一個除息日只提醒一次
    const ex = f?.exDividendDate;
    if (cfg.exDividendDays > 0 && ex && ex > dataDate && ex <= until) {
      const key = `${tk.symbol}:${ex}`;
      out.state.exDiv.push(key);
      if (!before?.exDiv.includes(key)) out.exDivSoon.push({ ticker: tk, date: ex, amount: f.lastDividendValue ?? null });
    }
    if (cfg.corporate) {
      if (tk.lastDividend && happened(tk, tk.lastDividend.date)) out.dividends.push({ ticker: tk, ...tk.lastDividend });
      if (tk.lastSplit && happened(tk, tk.lastSplit.date)) out.splits.push({ ticker: tk, ...tk.lastSplit });
    }
  }
  out.exDivSoon.sort((a, b) => a.date.localeCompare(b.date) || a.ticker.symbol.localeCompare(b.ticker.symbol));
  out.yieldUp.sort((a, b) => (b.fundamentals?.dividendYield ?? 0) - (a.fundamentals?.dividendYield ?? 0));
  out.peDown.sort((a, b) => (a.fundamentals?.pe ?? 0) - (b.fundamentals?.pe ?? 0));
  return out;
}

/** 特別注意：關注的股票（和設了價位的股票）今天發生的大事 */
export interface Alert {
  ticker: ScreenerTicker;
  reasons: string[];
}

const last2 = (tk: ScreenerTicker): [number | null, number] => {
  const c = tk.daily.close;
  return [c.length >= 2 ? c[c.length - 2] : null, c[c.length - 1] ?? tk.lastClose];
};

export function findAlerts(data: ScreenerData, cfg: NotifyConfig, danger: SignalHit[]): Alert[] {
  const bySymbol = new Map(data.tickers.map((tk) => [tk.symbol, tk]));
  const out = new Map<string, Alert>();
  const add = (tk: ScreenerTicker, reason: string) => {
    const a = out.get(tk.symbol) ?? { ticker: tk, reasons: [] };
    if (!a.reasons.includes(reason)) a.reasons.push(reason);
    out.set(tk.symbol, a);
  };
  for (const sym of cfg.watch) {
    const tk = bySymbol.get(sym);
    if (!tk) continue;
    if (Math.abs(tk.changePct) >= cfg.bigMovePct) add(tk, tk.changePct > 0 ? `單日大漲 ${fmtPct(tk.changePct)}` : `單日大跌 ${fmtPct(tk.changePct)}`);
    const f = tk.fundamentals;
    if (f?.high52w && tk.lastClose >= f.high52w * (1 - cfg.near52wPct / 100)) add(tk, "接近 52 週新高");
    if (f?.low52w && tk.lastClose <= f.low52w * (1 + cfg.near52wPct / 100)) add(tk, "接近 52 週新低");
  }
  // 價位：用「昨天收盤 → 今天收盤」有沒有穿越，避免價格一直停在價位上方時天天通知
  for (const a of cfg.priceAlerts) {
    const tk = bySymbol.get(a.symbol);
    if (!tk) continue;
    const [prev, now] = last2(tk);
    if (a.above !== null && now >= a.above && (prev === null || prev < a.above)) add(tk, `漲破 ${a.above}`);
    if (a.below !== null && now <= a.below && (prev === null || prev > a.below)) add(tk, `跌破 ${a.below}`);
  }
  // 關注的股票出現危險訊號
  const w = new Set(cfg.watch);
  for (const d of danger) if (w.has(d.ticker.symbol)) for (const r of d.rules) add(d.ticker, `⚠️ ${r}`);
  // 依關注清單的順序
  const order = (s: string) => {
    const i = cfg.watch.indexOf(s);
    return i < 0 ? 999 : i;
  };
  return [...out.values()].sort((a, b) => order(a.ticker.symbol) - order(b.ticker.symbol));
}

// ---------------------------------------------------------------------------
// Discord 訊息
// ---------------------------------------------------------------------------

export interface DiscordEmbed {
  title: string;
  description: string;
  color: number;
  footer?: { text: string };
}

export interface DiscordMessage {
  content: string;
  embeds: DiscordEmbed[];
}

/** Discord 的上限：embed 說明 4096 字、一則訊息所有 embed 合計 6000 字、最多 10 個 embed */
export const LIMITS = { description: 4096, message: 6000, embeds: 10, content: 2000 };

const COLOR = { fund: 0x8b5cf6, alert: 0xd9363e, market: 0x6366f1, watch: 0x0ea5e9, danger: 0xf97316, bull: 0x118a5c, news: 0x64748b, earnings: 0xeab308 };

export function fmtPct(v: number): string {
  // 用真正的減號「−」：在 Discord 上比「-」清楚
  return `${v > 0 ? "▲ +" : v < 0 ? "▼ −" : ""}${Math.abs(v).toFixed(2)}%`;
}

const link = (cfg: NotifyConfig, tk: ScreenerTicker) => `[${tk.symbol}](${cfg.siteUrl}#/${encodeURIComponent(tk.symbol)}/daily)`;
const price = (tk: ScreenerTicker) => tk.lastClose.toFixed(2);

/** 把多行文字放進 embed，超過上限就截斷並註明還有幾行 */
export function fitLines(lines: string[], limit: number): string {
  let out = "";
  for (let i = 0; i < lines.length; i++) {
    const next = out ? `${out}\n${lines[i]}` : lines[i];
    const rest = lines.length - i - 1;
    // 預留「…還有 N 項」的空間
    if (next.length > limit - (rest > 0 ? 20 : 0)) return `${out}\n…還有 ${lines.length - i} 項`;
    out = next;
  }
  return out;
}

/** 一檔股票的白話狀態：RSI、MACD、均線（和網站「現在的狀態」卡片同一套判斷） */
export function stockLine(tk: ScreenerTicker): string {
  const s = tk.daily;
  const i = s.close.length - 1;
  const parts: string[] = [];
  const rsi = rsiStatus(s.rsi[i] ?? null);
  if (rsi) parts.push(`RSI ${rsi.value} ${rsi.tag}`);
  const macd = macdStatus(s.macd[i] ?? null, s.signal[i] ?? null, s.hist[i] ?? null, i > 0 ? (s.hist[i - 1] ?? null) : null);
  if (macd) parts.push(`MACD ${macd.tag}`);
  const ma = maStatus(s.close[i], s.ma20[i] ?? null, s.ma50[i] ?? null, s.ma200[i] ?? null);
  if (ma) parts.push(`均線 ${ma.tag}`);
  return parts.join("｜");
}

// ---------------------------------------------------------------------------
// 新聞與財報（Finnhub；scripts/notify.ts 抓好傳進來，抓不到就是 null → 整段略過）
// ---------------------------------------------------------------------------

/** 💎 基本面卡片的文字；沒有任何事件 → 空陣列（不放卡片） */
export function fundamentalLines(ev: FundamentalEvents, cfg: NotifyConfig): string[] {
  const lines: string[] = [];
  const md = (d: string) => `${d.slice(5, 7)}/${d.slice(8)}（${WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()]}）`;
  const amt = (v: number, tk: ScreenerTicker) => `每股 ${Number(v.toFixed(4))} ${tk.currency === "TWD" ? "元" : tk.currency}`;
  const f = cfg.fundamental;
  if (ev.newHigh.length) lines.push(`🏔️ **創 52 週新高**（${ev.newHigh.length}）：${ev.newHigh.map((tk) => `${link(cfg, tk)} ${price(tk)}`).join("、")}`);
  if (ev.newLow.length) lines.push(`🕳️ **創 52 週新低**（${ev.newLow.length}）：${ev.newLow.map((tk) => `${link(cfg, tk)} ${price(tk)}`).join("、")}`);
  if (ev.yieldUp.length) lines.push(`💰 **殖利率升到 ${f.yieldAbove}% 以上**：${ev.yieldUp.map((tk) => `${link(cfg, tk)} ${tk.fundamentals?.dividendYield?.toFixed(2)}%`).join("、")}`);
  if (ev.peDown.length) lines.push(`🏷️ **本益比降到 ${f.peBelow} 倍以下**：${ev.peDown.map((tk) => `${link(cfg, tk)} ${tk.fundamentals?.pe?.toFixed(1)} 倍`).join("、")}`);
  for (const e of ev.exDivSoon) lines.push(`📅 **即將除息** ${link(cfg, e.ticker)} ${md(e.date)}${e.amount ? `，上次${amt(e.amount, e.ticker)}` : ""}`);
  for (const e of ev.dividends) lines.push(`💵 **除息** ${link(cfg, e.ticker)} ${md(e.date)}，${amt(e.amount, e.ticker)}（股價會少掉這個金額，不是虧損）`);
  for (const e of ev.splits) lines.push(`✂️ **股票分割** ${link(cfg, e.ticker)} ${md(e.date)}，1 股變 ${Number(e.ratio.toFixed(4))} 股（持股模式記得到網站更新股數）`);
  return lines;
}

export interface NewsBundle {
  /** 市場新聞（Finnhub /news?category=general） */
  market: NewsItem[] | null;
  /** 關注股票的公司新聞（代號 → 新聞） */
  watch: Record<string, NewsItem[]> | null;
  /** 關注股票未來 7 天的財報 */
  earnings: EarningsItem[] | null;
}

/** 標題放進 Discord 連結 [標題](網址) 前，把會弄壞語法的 [ ] 換掉 */
const safeTitle = (s: string) => s.replace(/\[/g, "（").replace(/\]/g, "）").replace(/\s+/g, " ").trim();

function agoText(sec: number, nowSec: number): string {
  const m = Math.max(1, Math.floor((nowSec - sec) / 60));
  return m < 60 ? `${m} 分鐘前` : `${Math.floor(m / 60)} 小時前`;
}

/** 網址裡的括號會讓 Markdown 連結提早結束，換成編碼 */
const safeUrl = (u: string) => u.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s/g, "%20");

const newsLine = (n: NewsItem, nowSec: number) => `• [${safeTitle(n.headline)}](${safeUrl(n.url)})\n　${n.source ? `${n.source} · ` : ""}${agoText(n.datetime, nowSec)}`;

const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];
const HOUR_TEXT: Record<string, string> = { bmo: "盤前", amc: "盤後", dmh: "盤中" };

/**
 * 📰 重大財經新聞（最近 24 小時最重要的 5 則）、🔎 關注股票新聞（每檔最多 2 則）、📅 財報提醒（7 天內）。
 * 同一則新聞只出現一次（先出現在「重大財經新聞」的，就不再列在個股底下）。只放標題和連結，不轉載內文。
 */
export function buildNewsEmbeds(news: NewsBundle | null, cfg: NotifyConfig, nowSec: number, today: string): DiscordEmbed[] {
  if (!news) return [];
  const embeds: DiscordEmbed[] = [];
  const seen: NewsItem[] = [];
  const isSeen = (n: NewsItem) => dedupeNews([...seen, n]).length === seen.length;

  if (news.market) {
    const top = rankMarketNews(recentNews(news.market, nowSec, 24), 5);
    seen.push(...top);
    if (top.length > 0) embeds.push({ title: "📰 重大財經新聞", color: COLOR.news, description: fitLines(top.map((n) => newsLine(n, nowSec)), LIMITS.description) });
  }

  if (news.watch) {
    const lines: string[] = [];
    for (const sym of cfg.watch) {
      const items = dedupeNews(recentNews(news.watch[sym] ?? [], nowSec, 24))
        .filter((n) => !isSeen(n))
        .slice(0, 2);
      if (items.length === 0) continue;
      seen.push(...items);
      lines.push(`**${sym}**`, ...items.map((n) => newsLine(n, nowSec)));
    }
    if (lines.length > 0) embeds.push({ title: "🔎 關注股票新聞", color: COLOR.watch, description: fitLines(lines, LIMITS.description) });
  }

  if (news.earnings) {
    const watch = new Set(cfg.watch);
    const items = news.earnings.filter((e) => watch.has(e.symbol));
    if (items.length > 0) {
      const lines = items.map((e) => {
        const days = Math.round((Date.parse(e.date) - Date.parse(today)) / 86_400_000);
        const wd = WEEKDAY[new Date(`${e.date}T00:00:00Z`).getUTCDay()];
        const when = days <= 0 ? "今天" : days === 1 ? "明天" : `${days} 天後`;
        return `**${e.symbol}** ${e.date.slice(5).replace("-", "/")}（週${wd}）${HOUR_TEXT[e.hour] ? ` ${HOUR_TEXT[e.hour]}` : ""}・${when}`;
      });
      lines.push("⚠️ 財報前一週不開新倉");
      embeds.push({ title: "📅 財報提醒（7 天內）", color: COLOR.earnings, description: fitLines(lines, LIMITS.description) });
    }
  }
  return embeds;
}

/**
 * 組成要送出的訊息（每則 = 一段文字 + 幾張彩色卡片）：
 *   第 1 則（有大事才有）：🚨 特別注意 —— 手機通知預覽會先看到這則
 *   第 2 則：📊 每日摘要 —— 市場、我關注的股票、⚠️ 危險訊號、✅ 偏多訊號（0 檔的不列）
 */
/**
 * 今天出現的規則，過去 5 年出現後 20 天的平均報酬／上漲機率（和平常比較），讓人知道這條規則值不值得在意。
 * 沒有回測資料、或今天的規則都沒有統計 → 空陣列（不附）。
 */
export function statLines(hits: SignalHit[], stats: SignalStatsFile | null): string[] {
  if (!stats || stats.baseline.h20.avg === null) return [];
  const names = [...new Set(hits.flatMap((h) => h.rules))];
  const pct = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);
  const rows = names
    .map((n) => stats.rules.find((r) => r.name === n))
    .filter((r): r is NonNullable<typeof r> => !!r && r.h20.avg !== null)
    .map((r) => `・${r.name} ${pct(r.h20.avg)}／上漲 ${Math.round(r.h20.win ?? 0)}%${r.h20.n < 30 ? "（樣本少）" : ""}`);
  if (rows.length === 0) return [];
  const b = stats.baseline.h20;
  return [`📈 過去 5 年出現後 20 天（平常 ${pct(b.avg)}／上漲 ${Math.round(b.win ?? 0)}%）`, ...rows];
}

export function buildMessages(
  allData: ScreenerData,
  cfg: NotifyConfig,
  dataDate: string,
  previous: NotifyState | null,
  news: NewsBundle | null = null,
  nowSec: number = Math.floor(Date.now() / 1000),
  /** 市場狀態（ML 實驗室 ③，public/data/ml-vol.json）；沒有就不列 */
  regime: MlVolData["regime"] | null = null,
  /** 訊號回測（public/data/signal-stats.json）；有的話在危險／偏多卡片下面附上規則過去的表現 */
  stats: SignalStatsFile | null = null,
): DiscordMessage[] {
  const data = withoutExcluded(allData, cfg);
  const messages: DiscordMessage[] = [];
  const danger = evaluateSignals(data, cfg.danger, previous, cfg.watch);
  const bull = evaluateSignals(data, cfg.rules, previous, cfg.watch);
  const alerts = findAlerts(data, cfg, danger);
  const footer = { text: "僅供學習參考，非投資建議 · 設定在 config/notify.json" };
  const day = dataDate.slice(5).replace("-", "/");

  if (alerts.length > 0) {
    // 文字部分會出現在手機通知預覽：直接寫重點
    const preview = alerts.map((a) => `${a.ticker.symbol} ${a.reasons[0].replace("⚠️ ", "")}`).join("、");
    messages.push({
      content: `🚨 **特別注意（${day}）**：${preview}`.slice(0, LIMITS.content),
      embeds: [
        {
          title: "🚨 特別注意",
          color: COLOR.alert,
          description: fitLines(
            alerts.map((a) => `**${link(cfg, a.ticker)}** ${price(a.ticker)}　${fmtPct(a.ticker.changePct)}\n　${a.reasons.join("、")}`),
            LIMITS.description,
          ),
        },
      ],
    });
  }

  const embeds: DiscordEmbed[] = [];
  // 市場摘要
  const bySymbol = new Map(data.tickers.map((tk) => [tk.symbol, tk]));
  const asSummary = data.tickers as unknown as TickerSummary[]; // 只用到 symbol／name／changePct，欄位相容
  const b = breadth(asSummary, "day");
  const market: string[] = cfg.benchmarks
    .map((s) => bySymbol.get(s))
    .filter((tk): tk is ScreenerTicker => !!tk)
    .map((tk) => `**${tk.symbol}** ${price(tk)}　${fmtPct(tk.changePct)}`);
  const states = Object.values(regime ?? {});
  if (states.length > 0) market.unshift(`市場狀態：${states.map((r) => `${r.label} **${r.name}**（第 ${r.days} 天）`).join("・")}`);
  market.push(`上漲 **${b.up}**・下跌 **${b.down}**・平盤 ${b.flat}（共 ${data.tickers.length} 檔）`);
  if (cfg.topMovers > 0) {
    const fmt = (list: ReturnType<typeof topMovers>) => list.map((m) => `${m.ticker.symbol} ${fmtPct(m.change)}`).join("、") || "無";
    market.push(`漲幅前 ${cfg.topMovers}：${fmt(topMovers(asSummary, "day", cfg.topMovers, "up"))}`);
    market.push(`跌幅前 ${cfg.topMovers}：${fmt(topMovers(asSummary, "day", cfg.topMovers, "down"))}`);
  }
  embeds.push({ title: `📊 市場摘要（${dataDate} 收盤）`, color: COLOR.market, description: fitLines(market, LIMITS.description) });
  // 新聞與財報（沒有 Finnhub 金鑰或抓取失敗時是空的，其他卡片照常）
  const newsEmbeds = buildNewsEmbeds(news, cfg, nowSec, new Date(nowSec * 1000).toISOString().slice(0, 10));
  const marketNews = newsEmbeds.filter((e) => e.title.startsWith("📰"));
  const otherNews = newsEmbeds.filter((e) => !e.title.startsWith("📰"));
  embeds.push(...marketNews);

  // 我關注的股票
  const watched = cfg.watch.map((s) => bySymbol.get(s)).filter((tk): tk is ScreenerTicker => !!tk);
  if (watched.length > 0) {
    embeds.push({
      title: "👀 我關注的股票",
      color: COLOR.watch,
      description: fitLines(
        watched.map((tk) => `**${link(cfg, tk)}** ${price(tk)}　${fmtPct(tk.changePct)}\n　${stockLine(tk)}`),
        LIMITS.description,
      ),
    });
  }

  embeds.push(...otherNews);

  // 💎 基本面（創新高新低、殖利率、本益比、除息、分割）：沒有事件就不放
  const fundLines = fundamentalLines(fundamentalEvents(data, cfg.fundamental, previous, dataDate), cfg);
  if (fundLines.length > 0) embeds.push({ title: "💎 基本面", color: COLOR.fund, description: fitLines(fundLines, LIMITS.description) });

  const signalLines = (hits: SignalHit[]) =>
    hits.map((h) => `${h.isNew ? "🆕 " : ""}**${link(cfg, h.ticker)}** ${fmtPct(h.ticker.changePct)}　${h.rules.join("・")}`);
  // 卡片最後附上「這些規則過去的表現」：先留好它的字數，再把股票清單塞進剩下的空間
  const withStats = (hits: SignalHit[]) => {
    const extra = statLines(hits, stats);
    const tail = extra.length ? "\n\n" + extra.join("\n") : "";
    return fitLines(signalLines(hits), LIMITS.description - tail.length) + tail;
  };
  if (danger.length > 0) embeds.push({ title: `⚠️ 危險訊號（${danger.length} 檔）`, color: COLOR.danger, description: withStats(danger) });
  if (bull.length > 0) embeds.push({ title: `✅ 偏多訊號（${bull.length} 檔）`, color: COLOR.bull, description: withStats(bull) });
  embeds[embeds.length - 1].footer = footer;

  // 一則訊息的卡片合計超過 6000 字就拆成兩則
  let cur: DiscordEmbed[] = [];
  let size = 0;
  const flush = (content: string) => {
    if (cur.length) messages.push({ content, embeds: cur });
    cur = [];
    size = 0;
  };
  let first = true;
  for (const e of embeds) {
    const len = e.title.length + e.description.length + (e.footer?.text.length ?? 0);
    if (cur.length && (size + len > LIMITS.message || cur.length >= LIMITS.embeds)) {
      flush(first ? `📊 **每日摘要（${day}）**` : "");
      first = false;
    }
    cur.push(e);
    size += len;
  }
  flush(first ? `📊 **每日摘要（${day}）**` : "");
  return messages;
}

/** 篩選器頁「複製成通知規則」：把目前條件轉成可以貼進 config/notify.json 的 JSON（去掉 id） */
export function toRuleJson(name: string, mode: CombineMode, category: string, conditions: Condition[]): string {
  const rule = {
    name,
    mode,
    category,
    conditions: conditions.map((c) => {
      const { id: _id, ...rest } = c;
      void _id;
      return rest;
    }),
  };
  return JSON.stringify(rule, null, 2);
}
