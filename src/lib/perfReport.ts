// 績效報告（老師：「這段時間報酬多少、alpha 多少、賺不賺，產出一個報告」）。純函式，測試在 perfReport.test.ts。
//
// 做法：用交易紀錄＋每天收盤價，重建「每一天帳戶裡股票值多少錢」（美元），再算：
//   1. 賺多少：期末市值 − 期初市值 − 這段期間投入的淨金額（買進 − 賣出 − 領到的股利）
//   2. 時間加權報酬（TWR）：每天 r = (今天市值 − 今天投入) ÷ 昨天市值 − 1，再連乘。
//      為什麼不用「賺的錢 ÷ 本金」？中途加碼或賣出會讓本金一直變，TWR 把「什麼時候放多少錢」的影響拿掉，
//      才能和大盤（VOO）公平比較——基金公司公布績效也是用這個。
//   3. 資金加權報酬（XIRR）：考慮你自己進出時機的年化報酬（中途加碼剛好買在低點，這個會比 TWR 高）。
//   4. β 與 Jensen's alpha：用「週報酬」對基準做迴歸（台股比美股早收盤，用日報酬會把 β 低估，和壓力測試同一個理由）。
//      alpha 附 t 值：|t| < 2 代表「和 0 分不太出來，可能只是運氣」。
//   5. 同樣的錢買基準：每次買賣改成買賣同金額的 VOO，期末會有多少（最直覺的「贏不贏大盤」）。
//
// 價格口徑：交易紀錄模式用「不含息的價格」（股利另外記在交易紀錄，用還原價格會重複算）；
//          持股模式沒有股利紀錄，用還原價格（含息總報酬），並假設期間內股數不變。
// ⚠️ 交易與持股只存在瀏覽器，這裡只做計算，報告也只在瀏覽器產生、下載。

import { t } from "./i18n";
import { realizedBySale, sortTransactions, xirr, type CashFlow, type Transaction } from "./transactions";

export interface PriceHist {
  time: string[];
  close: (number | null)[];
  currency: string;
}

export interface ReportInput {
  /** 交易紀錄（已做分割調整）；持股模式給空陣列並用 initial */
  txs: Transaction[];
  /** 持股模式：期初就持有的股數（假設期間內不變） */
  initial?: Record<string, number>;
  /** 持股模式的已實現損益紀錄（原幣），只列在報告裡、不影響 TWR */
  extraRealized?: { date: string; symbol: string; pnl: number; currency: string }[];
  /** 代號 → 收盤價（原幣） */
  prices: Record<string, PriceHist>;
  /** 基準（VOO 等），用還原價格＝含息總報酬 */
  bench: PriceHist & { symbol: string };
  fx: { time: string[]; close: number[] } | null;
  latestFx: number;
  /** 無風險利率（年化小數） */
  rf: number;
  start: string;
  end: string;
}

export interface SymbolContribution {
  symbol: string;
  /** 這段期間這檔賺賠（美元）＝期末市值 − 期初市值 − 淨投入 */
  profitUsd: number;
  endValueUsd: number;
}

export interface SaleRow {
  date: string;
  symbol: string;
  pnlUsd: number;
}

export interface AlphaStats {
  beta: number;
  /** 年化 Jensen's alpha（小數） */
  alpha: number;
  /** alpha 的 t 值 */
  tStat: number;
  /** 相關係數 */
  corr: number;
  weeks: number;
}

export interface PerfReport {
  start: string;
  end: string;
  /** 要求的起始日早於資料或第一筆交易，已往後調整 */
  clampedStart: boolean;
  days: number;
  startValueUsd: number;
  endValueUsd: number;
  /** 這段期間的買進金額、賣出拿回、領到股利（美元） */
  buysUsd: number;
  sellsUsd: number;
  dividendsUsd: number;
  /** 賺賠（美元）＝期末 − 期初 − 買進 + 賣出 + 股利 */
  profitUsd: number;
  realizedUsd: number;
  /** 未實現的變化 ＝ 賺賠 − 已實現 − 股利 */
  unrealizedChangeUsd: number;
  /** 時間加權報酬（小數）與年化（期間 < 1 年不年化，null） */
  twr: number;
  twrAnnual: number | null;
  /** 資金加權年化（XIRR），算不出來為 null */
  mwr: number | null;
  vol: number | null;
  sharpe: number | null;
  maxDrawdown: number;
  bench: { symbol: string; ret: number; annual: number | null; vol: number | null; sharpe: number | null; maxDrawdown: number };
  /** 同樣的錢、同樣的時間點買賣基準，期末會有多少（美元）與賺賠 */
  benchSameMoney: { endValueUsd: number; profitUsd: number };
  alpha: AlphaStats | null;
  contributions: SymbolContribution[];
  sales: SaleRow[];
  /** 期間賣出的勝率等（只算有賣出的） */
  saleStats: { count: number; wins: number; best: SaleRow | null; worst: SaleRow | null };
  /** 給圖用：累積報酬（%） */
  series: { time: string[]; port: number[]; bench: number[] };
  /** 沒有價格、沒算進來的代號 */
  missing: string[];
  /** 持股模式（股數假設不變） */
  approx: boolean;
}

const DAY = 86_400_000;
const calDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
const annualize = (cum: number, days: number) => (days >= 365 ? (1 + cum) ** (365 / days) - 1 : null);

/** 依序往前找「那天或之前」最近的有效價格（呼叫的日期要遞增） */
function makeAsOf(h: PriceHist) {
  let i = -1;
  let last: number | null = null;
  return (d: string): number | null => {
    while (i + 1 < h.time.length && h.time[i + 1] <= d) {
      i++;
      const v = h.close[i];
      if (v !== null && v > 0) last = v;
    }
    return last;
  };
}

function firstValid(h: PriceHist): string | null {
  for (let i = 0; i < h.time.length; i++) if (h.close[i] !== null && (h.close[i] as number) > 0) return h.time[i];
  return null;
}

function stdev(xs: number[]): number | null {
  if (xs.length < 2) return null;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

function mdd(nav: number[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const v of nav) {
    peak = Math.max(peak, v);
    if (peak > 0) worst = Math.min(worst, v / peak - 1);
  }
  return worst;
}

/** 日期所在週的星期一（週報酬分組用） */
export function weekKey(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/** 週報酬迴歸：y = 組合超額、x = 基準超額；少於 8 週回傳 null */
export function alphaBeta(port: number[], bench: number[], rfAnnual: number): AlphaStats | null {
  const n = Math.min(port.length, bench.length);
  if (n < 8) return null;
  const rfw = rfAnnual / 52;
  const y = port.slice(0, n).map((r) => r - rfw);
  const x = bench.slice(0, n).map((r) => r - rfw);
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (x[i] - mx) ** 2;
    sxy += (x[i] - mx) * (y[i] - my);
    syy += (y[i] - my) ** 2;
  }
  if (sxx <= 0) return null;
  const beta = sxy / sxx;
  const a = my - beta * mx;
  let sse = 0;
  for (let i = 0; i < n; i++) sse += (y[i] - a - beta * x[i]) ** 2;
  const s2 = sse / (n - 2);
  const se = Math.sqrt(s2 * (1 / n + (mx * mx) / sxx));
  return {
    beta,
    alpha: a * 52,
    tStat: se > 0 ? a / se : 0,
    corr: syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0,
    weeks: n,
  };
}

export function buildReport(inp: ReportInput): PerfReport | null {
  const { fx, latestFx } = inp;
  const fxAsOf = fx ? makeAsOf({ time: fx.time, close: fx.close, currency: "TWD" }) : null;
  const rateAt = (d: string) => (fxAsOf ? fxAsOf(d) : null) ?? latestFx;
  const toUsd = (v: number, cur: string, rate: number) => (cur === "TWD" ? v / rate : v);

  // 沒有價格的代號整個不算（列在 missing）
  const symbols = new Set([...inp.txs.map((x) => x.symbol), ...Object.keys(inp.initial ?? {})]);
  const missing = [...symbols].filter((s) => !inp.prices[s] || !firstValid(inp.prices[s])).sort();
  const ok = (s: string) => !missing.includes(s);
  const txs = sortTransactions(inp.txs.filter((x) => ok(x.symbol)));
  const initial = Object.fromEntries(Object.entries(inp.initial ?? {}).filter(([s, n]) => ok(s) && n > 0));
  const used = [...symbols].filter(ok);
  if (used.length === 0 || !firstValid(inp.bench)) return null;

  // 起始日不能早於「所有用到的價格與基準都有資料」，也不用早於第一筆交易
  // 資料開始那天當不了「期初」（前一天還沒有價格），所以最早從資料開始的隔天算
  const starts = [...used.map((s) => firstValid(inp.prices[s])!), firstValid(inp.bench)!].sort();
  const lastFirst = starts[starts.length - 1];
  const firstTx = txs[0]?.date;
  let start = inp.start;
  // 第一筆交易之前帳戶是空的，期初不需要價格 → 可以從第一筆交易那天開始
  const minStart = !Object.keys(initial).length && firstTx && firstTx >= lastFirst ? firstTx : nextDay(lastFirst);
  const clampedStart = start < minStart;
  if (clampedStart) start = minStart;
  const end = inp.end;
  if (start > end) return null;

  // 日期格線：所有用到的價格與基準的交易日（≤ end）
  const all = new Set<string>();
  for (const s of used) for (const d of inp.prices[s].time) if (d <= end) all.add(d);
  for (const d of inp.bench.time) if (d <= end) all.add(d);
  const grid = [...all].sort();
  const firstIdx = grid.findIndex((d) => d >= start);
  if (firstIdx < 0) return null;
  const baseIdx = firstIdx - 1; // 期初＝起始日前最後一個交易日（−1＝沒有，期初市值 0）

  const asOf = Object.fromEntries(used.map((s) => [s, makeAsOf(inp.prices[s])]));
  const benchAsOf = makeAsOf(inp.bench);
  const shares: Record<string, number> = { ...initial };
  let ti = 0;
  const symValue = (s: string, d: string, rate: number) => {
    const p = asOf[s](d);
    return p === null ? 0 : toUsd((shares[s] ?? 0) * p, inp.prices[s].currency, rate);
  };
  const benchUsd = (d: string, rate: number) => {
    const b = benchAsOf(d);
    return b === null ? null : toUsd(b, inp.bench.currency, rate);
  };

  // 套用 ≤ d 的交易，回傳每檔當天的現金流（美元；投入為正）
  const applyUntil = (d: string, onFlow?: (x: Transaction, usd: number) => void) => {
    while (ti < txs.length && txs[ti].date <= d) {
      const x = txs[ti++];
      const rate = rateAt(x.date);
      const cur = inp.prices[x.symbol].currency;
      if (x.type === "buy") {
        shares[x.symbol] = (shares[x.symbol] ?? 0) + x.shares;
        onFlow?.(x, toUsd(x.shares * x.price + x.fee, cur, rate));
      } else if (x.type === "sell") {
        const n = Math.min(x.shares, shares[x.symbol] ?? 0);
        if (n <= 0) continue;
        shares[x.symbol] -= n;
        onFlow?.(x, -toUsd(n * x.price - x.fee * (n / x.shares), cur, rate));
      } else {
        onFlow?.(x, -toUsd(x.amount, cur, rate));
      }
    }
  };

  // 期初：起始日之前的交易全部套用，算期初市值（每天都要跑過價格查表，讓指標往前走）
  let prevValue = 0;
  let prevBench: number | null = null;
  const startSym: Record<string, number> = {};
  if (baseIdx >= 0) {
    for (let i = 0; i <= baseIdx; i++) {
      const d = grid[i];
      applyUntil(d);
      const rate = rateAt(d);
      for (const s of used) asOf[s](d);
      if (i === baseIdx) {
        for (const s of used) startSym[s] = symValue(s, d, rate);
        prevValue = Object.values(startSym).reduce((a, b) => a + b, 0);
        prevBench = benchUsd(d, rate);
      } else benchAsOf(d);
    }
  }
  const startValue = prevValue;

  let buys = 0;
  let sells = 0;
  let divs = 0;
  const symFlow: Record<string, number> = {};
  const flowsForXirr: CashFlow[] = startValue > 0 ? [{ date: grid[Math.max(baseIdx, 0)], amount: -startValue }] : [];
  let benchUnits = prevBench && startValue > 0 ? startValue / prevBench : 0;
  let nav = 1;
  let bnav = 1;
  const navs: number[] = [];
  const bnavs: number[] = [];
  const times: string[] = [];
  const daily: number[] = [];
  const weekly = new Map<string, { p: number; b: number }>();
  let lastValue = startValue;
  let lastBench = prevBench;
  let lastRate = rateAt(grid[firstIdx]);

  for (let i = firstIdx; i < grid.length; i++) {
    const d = grid[i];
    let flow = 0;
    applyUntil(d, (x, usd) => {
      flow += usd;
      symFlow[x.symbol] = (symFlow[x.symbol] ?? 0) + usd;
      if (x.type === "buy") buys += usd;
      else if (x.type === "sell") sells += -usd;
      else divs += -usd;
      flowsForXirr.push({ date: d, amount: -usd });
    });
    const rate = rateAt(d);
    lastRate = rate;
    let value = 0;
    for (const s of used) value += symValue(s, d, rate);
    const b = benchUsd(d, rate);
    if (b !== null && flow !== 0) benchUnits += flow / b;

    // 有持股（或今天剛投入）才算報酬
    let r: number | null = null;
    if (prevValue > 1e-9) r = (value - flow) / prevValue - 1;
    else if (flow > 1e-9) r = value / flow - 1;
    const rb = b !== null && prevBench !== null && prevBench > 0 ? b / prevBench - 1 : 0;
    if (r !== null && Number.isFinite(r)) {
      nav *= 1 + r;
      daily.push(r);
      const w = weekKey(d);
      const cur = weekly.get(w) ?? { p: 1, b: 1 };
      cur.p *= 1 + r;
      cur.b *= 1 + rb;
      weekly.set(w, cur);
    }
    if (b !== null) bnav *= prevBench !== null && prevBench > 0 ? 1 + rb : 1;
    times.push(d);
    navs.push(nav);
    bnavs.push(bnav);
    prevValue = value;
    if (b !== null) prevBench = b;
    lastValue = value;
    lastBench = b ?? lastBench;
  }

  const endDate = grid[grid.length - 1];
  const endValue = lastValue;
  if (endValue > 0) flowsForXirr.push({ date: endDate, amount: endValue });
  const days = Math.max(calDays(grid[Math.max(baseIdx, 0)], endDate), 1);
  const twr = nav - 1;
  const benchRet = bnav - 1;
  const vol = stdev(daily);
  const annVol = vol === null ? null : vol * Math.sqrt(252);
  const meanD = daily.length ? daily.reduce((a, b) => a + b, 0) / daily.length : 0;
  const bdaily = bnavs.map((v, i) => (i === 0 ? v - 1 : v / bnavs[i - 1] - 1));
  const bvol = stdev(bdaily);
  const bmean = bdaily.length ? bdaily.reduce((a, b) => a + b, 0) / bdaily.length : 0;
  const bAnnVol = bvol === null ? null : bvol * Math.sqrt(252);

  // 每檔貢獻：期末市值 − 期初市值 − 淨投入
  const contributions: SymbolContribution[] = used
    .map((s) => {
      const ev = symValue(s, endDate, lastRate);
      return { symbol: s, endValueUsd: ev, profitUsd: ev - (startSym[s] ?? 0) - (symFlow[s] ?? 0) };
    })
    .filter((c) => Math.abs(c.profitUsd) > 1e-9 || c.endValueUsd > 0)
    .sort((a, b) => b.profitUsd - a.profitUsd);

  // 期間內每筆賣出的已實現損益（移動平均成本，和投資組合頁一致；用賣出當天匯率換美元）
  const perSale = realizedBySale(txs);
  const sales: SaleRow[] = txs
    .filter((x) => x.type === "sell" && x.date >= start && x.date <= end)
    .map((x) => ({ date: x.date, symbol: x.symbol, pnlUsd: toUsd(perSale.get(x.id) ?? 0, inp.prices[x.symbol].currency, rateAt(x.date)) }));
  for (const e of inp.extraRealized ?? []) {
    if (e.date >= start && e.date <= end) sales.push({ date: e.date, symbol: e.symbol, pnlUsd: toUsd(e.pnl, e.currency, rateAt(e.date)) });
  }
  sales.sort((a, b) => a.date.localeCompare(b.date));
  const realized = sales.reduce((a, s) => a + s.pnlUsd, 0);
  const profit = endValue - startValue - buys + sells + divs;
  const benchEnd = lastBench !== null ? benchUnits * lastBench : 0;
  const wk = [...weekly.values()];

  return {
    start,
    end,
    clampedStart,
    days,
    startValueUsd: startValue,
    endValueUsd: endValue,
    buysUsd: buys,
    sellsUsd: sells,
    dividendsUsd: divs,
    profitUsd: profit,
    realizedUsd: realized,
    unrealizedChangeUsd: profit - realized - divs,
    twr,
    twrAnnual: annualize(twr, days),
    mwr: days >= 30 ? xirr(flowsForXirr) : null,
    vol: annVol,
    sharpe: annVol && annVol > 0 ? (meanD * 252 - inp.rf) / annVol : null,
    maxDrawdown: mdd(navs),
    bench: { symbol: inp.bench.symbol, ret: benchRet, annual: annualize(benchRet, days), vol: bAnnVol, sharpe: bAnnVol && bAnnVol > 0 ? (bmean * 252 - inp.rf) / bAnnVol : null, maxDrawdown: mdd(bnavs) },
    benchSameMoney: { endValueUsd: benchEnd, profitUsd: benchEnd - startValue - buys + sells + divs },
    alpha: alphaBeta(wk.map((w) => w.p - 1), wk.map((w) => w.b - 1), inp.rf),
    contributions,
    sales,
    saleStats: {
      count: sales.length,
      wins: sales.filter((s) => s.pnlUsd > 0).length,
      best: sales.length ? sales.reduce((a, b) => (b.pnlUsd > a.pnlUsd ? b : a)) : null,
      worst: sales.length ? sales.reduce((a, b) => (b.pnlUsd < a.pnlUsd ? b : a)) : null,
    },
    series: { time: times, port: navs.map((v) => (v - 1) * 100), bench: bnavs.map((v) => (v - 1) * 100) },
    missing,
    approx: txs.length === 0,
  };
}

// ---------------------------------------------------------------------------
// 期間
// ---------------------------------------------------------------------------

export type PeriodPreset = "mtd" | "ytd" | "3m" | "6m" | "1y" | "3y" | "all" | "custom";
export const PERIOD_PRESETS: PeriodPreset[] = ["mtd", "ytd", "3m", "6m", "1y", "3y", "all", "custom"];
export const PERIOD_LABEL: Record<PeriodPreset, string> = {
  mtd: "本月",
  ytd: "今年",
  "3m": "近 3 個月",
  "6m": "近 6 個月",
  "1y": "近 1 年",
  "3y": "近 3 年",
  all: "全部",
  custom: "自訂",
};

function minusMonths(date: string, m: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - m);
  return d.toISOString().slice(0, 10);
}

/** 期間預設 → 起訖日（all：從很早開始，buildReport 會自動調到第一筆交易／資料開始） */
export function periodRange(preset: PeriodPreset, today: string, custom?: { start: string; end: string }): { start: string; end: string } {
  switch (preset) {
    case "mtd":
      return { start: `${today.slice(0, 7)}-01`, end: today };
    case "ytd":
      return { start: `${today.slice(0, 4)}-01-01`, end: today };
    case "3m":
      return { start: minusMonths(today, 3), end: today };
    case "6m":
      return { start: minusMonths(today, 6), end: today };
    case "1y":
      return { start: minusMonths(today, 12), end: today };
    case "3y":
      return { start: minusMonths(today, 36), end: today };
    case "all":
      return { start: "1900-01-01", end: today };
    default:
      return custom && custom.start && custom.end && custom.start <= custom.end ? custom : { start: minusMonths(today, 12), end: today };
  }
}

// ---------------------------------------------------------------------------
// 結論（白話）與下載用的文字報告
// ---------------------------------------------------------------------------

export interface Verdict {
  tone: "good" | "bad" | "neutral";
  text: string;
}

const pct = (v: number, d = 2) => `${v > 0 ? "+" : ""}${(v * 100).toFixed(d)}%`;
const usd = (v: number) => `${v < 0 ? "−" : v > 0 ? "+" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/** 把數字變成 3～5 句白話結論（文字都經過 t()） */
export function reportVerdicts(r: PerfReport): Verdict[] {
  const out: Verdict[] = [];
  out.push(
    r.profitUsd >= 0
      ? { tone: "good", text: t("這段期間賺了 {0}（時間加權報酬 {1}）。", [usd(r.profitUsd), pct(r.twr)]) }
      : { tone: "bad", text: t("這段期間賠了 {0}（時間加權報酬 {1}）。", [usd(r.profitUsd), pct(r.twr)]) },
  );
  const diff = r.twr - r.bench.ret;
  const same = r.benchSameMoney.profitUsd;
  out.push({
    tone: diff >= 0 ? "good" : "bad",
    text:
      diff >= 0
        ? t("比同期 {0}（{1}）多 {2} 個百分點；同樣的錢在同樣的時間買 {0}，會賺 {3}。", [r.bench.symbol, pct(r.bench.ret), (diff * 100).toFixed(2), usd(same)])
        : t("比同期 {0}（{1}）少 {2} 個百分點；同樣的錢在同樣的時間買 {0}，會賺 {3}。", [r.bench.symbol, pct(r.bench.ret), (-diff * 100).toFixed(2), usd(same)]),
  });
  if (r.alpha) {
    const sig = Math.abs(r.alpha.tStat) >= 2;
    out.push({
      tone: !sig ? "neutral" : r.alpha.alpha > 0 ? "good" : "bad",
      text: sig
        ? t("alpha 每年 {0}（t = {1}）：扣掉承擔市場風險應得的報酬後，統計上確實{2}。", [pct(r.alpha.alpha), r.alpha.tStat.toFixed(1), r.alpha.alpha > 0 ? t("多賺") : t("少賺")])
        : t("alpha 每年 {0}（t = {1}）：和 0 分不太出來，多賺或少賺可能只是運氣。", [pct(r.alpha.alpha), r.alpha.tStat.toFixed(1)]),
    });
    out.push({
      tone: "neutral",
      text: t("β = {0}：{1} 漲跌 1%，你的帳戶平均漲跌 {0}%（{2}）。", [
        r.alpha.beta.toFixed(2),
        r.bench.symbol,
        r.alpha.beta > 1.1 ? t("比大盤更敏感") : r.alpha.beta < 0.9 ? t("比大盤穩") : t("和大盤差不多"),
      ]),
    });
  } else {
    out.push({ tone: "neutral", text: t("期間少於 8 週，樣本太少，不計算 alpha 與 β。") });
  }
  if (r.saleStats.count > 0) {
    out.push({
      tone: r.realizedUsd >= 0 ? "good" : "bad",
      text: t("期間賣出 {0} 筆，已實現損益 {1}，其中 {2} 筆賺錢（勝率 {3}%）。", [
        r.saleStats.count,
        usd(r.realizedUsd),
        r.saleStats.wins,
        Math.round((r.saleStats.wins / r.saleStats.count) * 100),
      ]),
    });
  }
  return out;
}

/** 下載用的 Markdown 報告（只在瀏覽器產生；檔名在 .gitignore） */
export function reportMarkdown(r: PerfReport, meta: { generated: string; sample: boolean }): string {
  const L: string[] = [];
  const row = (a: string, b: string, c = "") => L.push(`| ${a} | ${b} |${c ? ` ${c} |` : ""}`);
  L.push(`# ${t("投資績效報告")}`, "");
  L.push(`- ${t("期間")}：${r.start} ～ ${r.end}（${t("{0} 天", [r.days])}）`);
  L.push(`- ${t("產生時間")}：${meta.generated}`);
  L.push(`- ${t("金額單位")}：USD（${t("台股依當天匯率換算")}）`);
  if (meta.sample) L.push(`- ⚠️ ${t("範例資料，不是真實交易")}`);
  if (r.approx) L.push(`- ⚠️ ${t("持股模式：假設期間內股數不變（期間有買賣請改用交易紀錄模式）")}`);
  L.push("", `## ${t("結論")}`, "");
  for (const v of reportVerdicts(r)) L.push(`- ${v.text}`);
  L.push("", `## ${t("報酬")}`, "", `| ${t("項目")} | ${t("我的帳戶")} | ${r.bench.symbol} |`, "|---|---|---|");
  row(t("時間加權報酬"), pct(r.twr), pct(r.bench.ret));
  row(t("年化報酬"), r.twrAnnual === null ? "—" : pct(r.twrAnnual), r.bench.annual === null ? "—" : pct(r.bench.annual));
  row(t("年化波動"), r.vol === null ? "—" : pct(r.vol, 1), r.bench.vol === null ? "—" : pct(r.bench.vol, 1));
  row(t("最大回撤"), pct(r.maxDrawdown, 1), pct(r.bench.maxDrawdown, 1));
  row(t("夏普值"), r.sharpe === null ? "—" : r.sharpe.toFixed(2), r.bench.sharpe === null ? "—" : r.bench.sharpe.toFixed(2));
  L.push("", `- ${t("資金加權年化報酬（XIRR）")}：${r.mwr === null ? "—" : pct(r.mwr)}`);
  if (r.alpha) L.push(`- β：${r.alpha.beta.toFixed(2)}、alpha：${pct(r.alpha.alpha)}／${t("年")}（t = ${r.alpha.tStat.toFixed(2)}，${t("{0} 週", [r.alpha.weeks])}）`);
  L.push("", `## ${t("錢的變化")}`, "", `| ${t("項目")} | USD |`, "|---|---|");
  row(t("期初市值"), usd(r.startValueUsd).replace("+", ""));
  row(t("買進投入"), usd(r.buysUsd));
  row(t("賣出拿回"), usd(-r.sellsUsd));
  row(t("領到股利"), usd(r.dividendsUsd));
  row(t("期末市值"), usd(r.endValueUsd).replace("+", ""));
  row(`**${t("賺賠")}**`, `**${usd(r.profitUsd)}**`);
  row(t("　已實現"), usd(r.realizedUsd));
  row(t("　股利"), usd(r.dividendsUsd));
  row(t("　未實現變化"), usd(r.unrealizedChangeUsd));
  L.push("", `## ${t("每檔貢獻")}`, "", `| ${t("代號")} | ${t("賺賠")} | ${t("期末市值")} |`, "|---|---|---|");
  for (const c of r.contributions) row(c.symbol, usd(c.profitUsd), usd(c.endValueUsd).replace("+", ""));
  if (r.sales.length) {
    L.push("", `## ${t("期間賣出")}`, "", `| ${t("日期")} | ${t("代號")} | ${t("已實現損益")} |`, "|---|---|---|");
    for (const s of r.sales) row(s.date, s.symbol, usd(s.pnlUsd));
  }
  if (r.missing.length) L.push("", `⚠️ ${t("沒有價格資料、沒算進來：{0}", [r.missing.join(", ")])}`);
  L.push("", `## ${t("算法說明")}`, "");
  L.push(`- ${t("時間加權報酬：每天（今天市值 − 今天投入）÷ 昨天市值 − 1 再連乘，排除進出金額的影響，可以和大盤公平比較。")}`);
  L.push(`- ${t("alpha 與 β：週報酬對基準做迴歸（扣掉無風險利率）；|t| ≥ 2 才算統計上有差。")}`);
  L.push(`- ${t("已實現損益用移動平均成本，和投資組合頁一致；券商用先進先出時數字會不同。")}`);
  L.push("", `> ${t("本網站僅供學習參考，非投資建議")}`, "");
  return L.join("\n");
}

/** 下載檔名（.gitignore 有 performance-report-*） */
export function reportFileName(r: PerfReport): string {
  return `performance-report-${r.start}_${r.end}.md`;
}
