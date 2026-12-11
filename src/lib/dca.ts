// 定期定額回測（#/dca）：「如果 N 年前開始，每個月固定買 X 元，現在會變多少？」
//
// 做法（和台灣券商的定期定額一樣）：
//   ・每個月在指定日（6、16、26 號等）買一次；那天沒開盤就延到下一個交易日。
//   ・按金額買，可以買到零股（小數股數），手續費＝金額 × 費率，最低 minFee 元。
//   ・用 long/<代號>.json 的「還原收盤價」：已經把配息加回去（等於股息自動再投入），也處理了分割。
//   ・投入金額用新台幣；美股先用「買進當天」的匯率換成美元，市值再用「每一天」的匯率換回台幣，
//     所以結果包含匯率漲跌（台幣升值時，美股換回台幣會縮水）。
// 全部是純函式，頁面只負責顯示。

import { fxAt, xirr } from "./transactions";

export interface PriceSeries {
  time: string[];
  close: (number | null)[];
}

export interface DcaSettings {
  /** 每月投入（新台幣） */
  monthly: number;
  /** 每月幾號扣款（1～28） */
  day: number;
  /** 開始月份 YYYY-MM */
  start: string;
  /** 手續費率（%），例如 0.1425 */
  feePct: number;
  /** 每筆最低手續費（新台幣） */
  minFee: number;
}

export const DEFAULT_DCA: DcaSettings = { monthly: 5000, day: 6, start: "", feePct: 0.1425, minFee: 1 };

export interface DcaBuy {
  date: string;
  /** 這次扣款（新台幣，含手續費） */
  amount: number;
  fee: number;
  shares: number;
  /** 成交價（原幣） */
  price: number;
}

export interface DcaPoint {
  time: string;
  /** 累計投入（新台幣，含手續費） */
  invested: number;
  /** 當天市值（新台幣） */
  value: number;
}

export interface DcaResult {
  buys: DcaBuy[];
  /** 每個交易日的累計投入與市值（畫圖、算最慘的時候用） */
  series: DcaPoint[];
  invested: number;
  value: number;
  profit: number;
  /** 總報酬率（%）＝損益 ÷ 投入 */
  totalReturnPct: number;
  /** 年化報酬（%，資金加權 XIRR：考慮每一筆錢實際投入的時間） */
  annualPct: number | null;
  /** 最慘的時候：帳面報酬率最低的那天（%，負數＝帳面虧損） */
  worstPct: number;
  worstDate: string;
  /** 市值從高點最多跌掉多少（%，含每月新投入的錢，所以會比單純持有小） */
  maxDrawdownPct: number;
  totalFees: number;
  shares: number;
  /** 同樣的總金額在第一次扣款日一次買進，現在的市值（比較用） */
  lumpSumValue: number;
  /** 美股：有沒有日子用不到當天匯率（fx.json 沒有那麼久 → 用最早的匯率近似） */
  fxApprox: boolean;
}

/** 有效的價格（去掉 null、≤0） */
function cleanSeries(s: PriceSeries): { time: string[]; close: number[] } {
  const time: string[] = [];
  const close: number[] = [];
  for (let i = 0; i < s.time.length; i++) {
    const c = s.close[i];
    if (typeof c === "number" && Number.isFinite(c) && c > 0) {
      time.push(s.time[i]);
      close.push(c);
    }
  }
  return { time, close };
}

/**
 * 每個月的扣款日：從 start 那個月起，每月的 day 號；當天沒交易就延到下一個交易日，
 * 延到下個月扣款日以後就跳過（不會同一天扣兩次）。回傳交易日的索引。
 */
export function buyIndices(time: string[], start: string, day: number): number[] {
  if (!time.length) return [];
  const d = Math.min(28, Math.max(1, Math.round(day) || 1));
  const out: number[] = [];
  let [y, m] = (/^\d{4}-\d{2}$/.test(start) ? start : time[0].slice(0, 7)).split("-").map(Number);
  let i = 0;
  const last = time[time.length - 1];
  for (;;) {
    const target = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (target > last) break;
    while (i < time.length && time[i] < target) i++;
    if (i >= time.length) break;
    // 下一個月的扣款日
    const ny = m === 12 ? y + 1 : y;
    const nm = m === 12 ? 1 : m + 1;
    const next = `${ny}-${String(nm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (time[i] < next && (out.length === 0 || out[out.length - 1] !== i)) out.push(i);
    y = ny;
    m = nm;
  }
  return out;
}

/** 手續費：金額 × 費率，最低 minFee；費用比金額還大時不買 */
export function dcaFee(amount: number, feePct: number, minFee: number): number {
  return Math.max(minFee, (amount * feePct) / 100);
}

/**
 * 執行回測。
 * currency：資產幣別；USD 會用 fx（USD→TWD 歷史匯率）換算，latestFx 是沒有歷史時的退路。
 */
export function runDca(
  prices: PriceSeries,
  currency: string,
  settings: DcaSettings,
  fx: { time: string[]; close: number[] } | null,
  latestFx?: number,
): DcaResult | null {
  const { time, close } = cleanSeries(prices);
  if (time.length < 2 || !(settings.monthly > 0)) return null;
  const isUsd = currency === "USD";
  let fxApprox = false;
  // 新台幣 → 原幣：台股 = 1；美股 = 1 / 當天匯率
  const rate = (date: string): number => {
    if (!isUsd) return 1;
    if (!fx || !fx.time.length || date < fx.time[0]) fxApprox = true;
    const r = fxAt(fx, date, latestFx);
    return r && r > 0 ? r : NaN;
  };

  const idx = buyIndices(time, settings.start, settings.day);
  if (!idx.length) return null;

  const buys: DcaBuy[] = [];
  const buyAt = new Map<number, DcaBuy>();
  for (const i of idx) {
    const fee = dcaFee(settings.monthly, settings.feePct, settings.minFee);
    const net = settings.monthly - fee;
    if (net <= 0) continue;
    const r = rate(time[i]);
    if (!Number.isFinite(r)) return null;
    const b: DcaBuy = { date: time[i], amount: settings.monthly, fee, shares: net / r / close[i], price: close[i] };
    buys.push(b);
    buyAt.set(i, b);
  }
  if (!buys.length) return null;

  // 一次投入：同樣的總金額在第一次扣款日全部買進（手續費同樣規則算一筆）
  const first = idx[0];
  const total = buys.reduce((a, b) => a + b.amount, 0);
  const lumpShares = (total - dcaFee(total, settings.feePct, settings.minFee)) / rate(time[first]) / close[first];

  const series: DcaPoint[] = [];
  let shares = 0;
  let invested = 0;
  let peak = 0;
  let maxDd = 0;
  let worstPct = 0;
  let worstDate = time[first];
  for (let i = first; i < time.length; i++) {
    const b = buyAt.get(i);
    if (b) {
      shares += b.shares;
      invested += b.amount;
    }
    const value = shares * close[i] * rate(time[i]);
    series.push({ time: time[i], invested, value });
    if (value > peak) peak = value;
    if (peak > 0) maxDd = Math.min(maxDd, value / peak - 1);
    const pct = invested > 0 ? value / invested - 1 : 0;
    if (pct < worstPct) {
      worstPct = pct;
      worstDate = time[i];
    }
  }

  const lastI = time.length - 1;
  const value = series[series.length - 1].value;
  const flows = buys.map((b) => ({ date: b.date, amount: -b.amount }));
  flows.push({ date: time[lastI], amount: value });
  const irr = xirr(flows);
  return {
    buys,
    series,
    invested,
    value,
    profit: value - invested,
    totalReturnPct: (value / invested - 1) * 100,
    annualPct: irr === null ? null : irr * 100,
    worstPct: worstPct * 100,
    worstDate,
    maxDrawdownPct: maxDd * 100,
    totalFees: buys.reduce((a, b) => a + b.fee, 0),
    shares,
    lumpSumValue: lumpShares * close[lastI] * rate(time[lastI]),
    fxApprox,
  };
}

/** 幾檔一起比時，開始月份不能早於「最晚開始有資料」那一檔（否則比較不公平） */
export function commonStart(series: PriceSeries[]): string | null {
  let s: string | null = null;
  for (const p of series) {
    const first = cleanSeries(p).time[0];
    if (!first) return null;
    if (s === null || first > s) s = first;
  }
  return s ? s.slice(0, 7) : null;
}

/** 開始月份往後挪到資料開始之後（那個月的扣款日之前沒有資料 → 從下個月開始） */
export function clampStart(start: string, earliest: string, latest: string): string {
  const s = /^\d{4}-\d{2}$/.test(start) ? start : earliest;
  if (s < earliest) return earliest;
  if (s > latest) return latest;
  return s;
}

/** 預設開始月份：10 年前（資料不夠就從最早有資料的下個月） */
export function defaultStart(earliest: string, latestDate: string): string {
  const y = Number(latestDate.slice(0, 4)) - 10;
  const tenYears = `${y}-${latestDate.slice(5, 7)}`;
  // 最早那個月通常不完整（扣款日可能在資料開始之前），從下個月開始
  const [ey, em] = earliest.split("-").map(Number);
  const next = em === 12 ? `${ey + 1}-01` : `${ey}-${String(em + 1).padStart(2, "0")}`;
  return tenYears > next ? tenYears : next;
}

/** 讀回來的設定檢查範圍（localStorage 可能被改壞） */
export function sanitizeDca(raw: unknown): DcaSettings {
  const o = (raw ?? {}) as Partial<Record<keyof DcaSettings, unknown>>;
  const n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : d);
  return {
    monthly: n(o.monthly, 1, 10_000_000, DEFAULT_DCA.monthly),
    day: Math.round(n(o.day, 1, 28, DEFAULT_DCA.day)),
    start: typeof o.start === "string" && /^\d{4}-\d{2}$/.test(o.start) ? o.start : "",
    feePct: n(o.feePct, 0, 5, DEFAULT_DCA.feePct),
    minFee: n(o.minFee, 0, 1000, DEFAULT_DCA.minFee),
  };
}
