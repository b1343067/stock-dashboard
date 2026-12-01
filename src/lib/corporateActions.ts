// 公司行動：分割、現金股利、下市／併購（純函式，測試在 corporateActions.test.ts）
//
// 為什麼要處理？「一個價格欄位不等於一種報酬」：
//   - 網站的價格是 Yahoo 的「還原價格」（分割與股利都已調整），算出來的是「總報酬」（股利再投入）
//   - 持股的損益、交易日誌的每筆報酬是「價格報酬」（股利另外記），兩種口徑不能直接比較
//   - 股票分割會讓使用者輸入的持股股數、成本過時（例如 1 拆 10：股數 ×10、成本 ÷10，總市值不變）
//   - 被併購或下市的股票會停止更新：不能直接刪掉，要保留最後的價值，讓使用者自己記錄結果

import type { Holding } from "./portfolio";
import type { Transaction } from "./transactions";
import type { CorporateEvents, TickerSummary } from "./types";

/**
 * 從還原價格（含息）推回「只含分割調整、不含股息」的價格（價格報酬用）。
 * Yahoo 的股利調整：除息日 e 之前的每一天都乘上 (1 − D ÷ 除息前一天的收盤價)。
 * 最新一天的還原價格 = 實際價格，所以從最後一天往前推：
 *   除息日的前一天：實際價格 = 還原價格 ÷ (之後所有因子的乘積) + D … 再把這次的因子乘進去
 */
export function priceOnlyCloses(time: string[], adj: (number | null)[], dividends: CorporateEvents["dividends"]): (number | null)[] {
  const divByDate = new Map<string, number>();
  for (const d of dividends) divByDate.set(d.date, (divByDate.get(d.date) ?? 0) + d.amount);
  const out: (number | null)[] = new Array(adj.length).fill(null);
  let M = 1; // 這一天之後所有股利因子的乘積
  for (let t = adj.length - 1; t >= 0; t--) {
    const a = adj[t];
    if (a === null || !(a > 0)) continue;
    let raw = a / M;
    const nextDate = time[t + 1];
    const D = nextDate ? divByDate.get(nextDate) : undefined;
    if (D && D > 0) {
      // 隔天是除息日：還原價格 = M × (實際價格 − D) → 實際價格 = 還原價格 ÷ M + D
      raw = a / M + D;
      M *= 1 - D / raw;
    }
    out[t] = raw;
  }
  return out;
}

/** 需要使用者確認的分割：持有的股票、在 days 天內發生、還沒處理過的 */
export function splitsToReview(
  held: string[],
  splitsBySymbol: Record<string, CorporateEvents["splits"]>,
  handled: Record<string, string>,
  today: string,
  days = 180,
): { symbol: string; date: string; ratio: number }[] {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  const out: { symbol: string; date: string; ratio: number }[] = [];
  for (const sym of new Set(held))
    for (const s of splitsBySymbol[sym] ?? [])
      if (s.date >= from && s.date <= today && (!handled[sym] || handled[sym] < s.date)) out.push({ symbol: sym, date: s.date, ratio: s.ratio });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** 套用分割：股數 × ratio、成本 ÷ ratio（總成本不變）；只改這一檔 */
export function applySplit(holdings: Holding[], symbol: string, ratio: number): Holding[] {
  return holdings.map((h) => (h.symbol === symbol ? { ...h, shares: Math.round(h.shares * ratio * 1e6) / 1e6, cost: Math.round((h.cost / ratio) * 1e6) / 1e6 } : h));
}

/**
 * 交易紀錄依分割調整（只算、不改存的資料）：分割日之前的買賣，股數 × ratio、價格 ÷ ratio，
 * 這樣和分割後的價格放在一起計算才對。回傳調整後的紀錄與調整了幾筆。
 */
export function adjustForSplits(tx: Transaction[], splitsBySymbol: Record<string, CorporateEvents["splits"]>): { tx: Transaction[]; adjusted: number } {
  let adjusted = 0;
  const out = tx.map((t) => {
    if (t.type === "dividend") return t;
    const factor = (splitsBySymbol[t.symbol] ?? []).filter((s) => s.date > t.date).reduce((f, s) => f * s.ratio, 1);
    if (factor === 1) return t;
    adjusted++;
    return { ...t, shares: Math.round(t.shares * factor * 1e6) / 1e6, price: Math.round((t.price / factor) * 1e6) / 1e6 };
  });
  return { tx: out, adjusted };
}

/**
 * 可能已下市或被併購：最新資料日期比同市場（同幣別）最新的落後超過 days 個平日。
 * 保留最後的價格與日期（不能直接刪掉），提醒使用者確認、自己記錄最後的結果。
 */
export function staleTickers(tickers: Pick<TickerSummary, "symbol" | "currency" | "lastDate" | "lastClose">[], days = 7): { symbol: string; lastDate: string; lastClose: number }[] {
  const latest: Record<string, string> = {};
  for (const t of tickers) if (!latest[t.currency] || t.lastDate > latest[t.currency]) latest[t.currency] = t.lastDate;
  const weekdays = (a: string, b: string) => {
    let n = 0;
    for (let d = new Date(`${a}T00:00:00Z`); d < new Date(`${b}T00:00:00Z`); d = new Date(d.getTime() + 86_400_000)) {
      const w = d.getUTCDay();
      if (w !== 0 && w !== 6) n++;
    }
    return n;
  };
  return tickers.filter((t) => weekdays(t.lastDate, latest[t.currency]) > days).map((t) => ({ symbol: t.symbol, lastDate: t.lastDate, lastClose: t.lastClose }));
}

/** index.json 的 splits 整理成「代號 → 分割清單」（沒有資料 → 空物件） */
export function splitsOf(index: { tickers: Pick<TickerSummary, "symbol" | "splits">[] } | null | undefined): Record<string, CorporateEvents["splits"]> {
  const out: Record<string, CorporateEvents["splits"]> = {};
  for (const t of index?.tickers ?? []) if (t.splits?.length) out[t.symbol] = t.splits;
  return out;
}

/** 已處理過的分割（代號 → 最後處理的分割日期）；localStorage 讀回來的要檢查格式 */
export function sanitizeHandled(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw))
    for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) out[k] = v;
  return out;
}
