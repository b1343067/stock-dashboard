// 持股模式的「賣出」（純函式，測試在 sell.test.ts）
//
// 為什麼？持股模式原本只有「編輯」和「刪除」：賣掉之後只能把持股刪掉，賺的賠的就消失了。
// 這裡讓使用者記錄一次賣出：股數扣掉（全部賣完就移除這檔），同時留下一筆「已實現損益」，
// 損益 = 賣出股數 ×（成交價 − 平均成本）− 手續費（原幣）。
// 交易紀錄模式不用這個：賣出直接新增一筆 sell 交易，由 transactions.ts 計算。
// ⚠️ 紀錄只存在瀏覽器 localStorage（portfolio:realized），不會上傳。

import type { Holding } from "./portfolio";

export interface RealizedTrade {
  id: string;
  /** 賣出日期 YYYY-MM-DD */
  date: string;
  symbol: string;
  currency: string;
  shares: number;
  /** 賣出成交價、賣出時的平均成本（每股，原幣） */
  price: number;
  cost: number;
  /** 手續費＋交易稅（原幣） */
  fee: number;
  /** 已實現損益（原幣，已扣手續費） */
  pnl: number;
}

export interface SellInput {
  shares: number;
  price: number;
  fee: number;
  date: string;
  /**
   * 這次賣出的總成本（選填，原幣）。沒填 = 股數 × 平均成本。
   * 為什麼要能改？券商多半用「先進先出」：賣掉的是最早買的那一批，成本和平均成本不一樣
   * （例如早買的比較便宜 → 券商算出的獲利比平均成本法多）。填對帳單上的「投資成本」，損益就會一致；
   * 剩下股數的平均成本會跟著調整，讓總成本不變。
   */
  costTotal?: number | null;
}

/** 這次賣出的收入、成本、損益與報酬率（原幣），表單預覽和記錄共用 */
export function sellPreview(h: Pick<Holding, "shares" | "cost">, input: Omit<SellInput, "date">): { proceeds: number; cost: number; pnl: number; pct: number | null } {
  const cost = input.costTotal != null && input.costTotal >= 0 ? input.costTotal : input.shares * h.cost;
  const proceeds = input.shares * input.price - input.fee;
  const pnl = proceeds - cost;
  return { proceeds, cost, pnl, pct: cost > 0 ? (pnl / cost) * 100 : null };
}

/** 股數的小數誤差容許（例如 0.1 + 0.2 這種浮點數） */
const EPS = 1e-9;

/**
 * 賣出一部分或全部持股。錯誤訊息是中文原文（顯示時 t()）。
 * 回傳新的持股清單（賣完的那檔移除）和這次的已實現損益紀錄。
 */
export function sellHolding(
  holdings: Holding[],
  id: string,
  input: SellInput,
  currency: string,
  newId: () => string,
): { holdings: Holding[]; record: RealizedTrade } | { error: string } {
  const h = holdings.find((x) => x.id === id);
  if (!h) return { error: "找不到這筆持股" };
  const { shares, price, fee, date } = input;
  if (!(shares > 0)) return { error: "賣出股數要大於 0" };
  if (shares > h.shares + EPS) return { error: "賣出股數不能超過持有的股數" };
  if (!(price > 0)) return { error: "請輸入成交價" };
  if (!(fee >= 0)) return { error: "手續費不能是負的" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "請輸入日期" };
  if (input.costTotal != null && !(input.costTotal >= 0)) return { error: "成本不能是負的" };
  const left = Math.round((h.shares - shares) * 1e6) / 1e6;
  const p = sellPreview(h, input);
  // 剩下的股數：總成本扣掉這次賣出的成本 → 新的平均成本（填了先進先出的成本時，剩下的會比較貴或比較便宜）
  const leftCost = h.shares * h.cost - p.cost;
  if (left > EPS && leftCost < -1e-6) return { error: "這次的成本超過全部持股的成本" };
  const newAvg = left > EPS ? Math.round((Math.max(leftCost, 0) / left) * 1e6) / 1e6 : h.cost;
  const next = left > EPS ? holdings.map((x) => (x.id === id ? { ...x, shares: left, cost: newAvg } : x)) : holdings.filter((x) => x.id !== id);
  return {
    holdings: next,
    record: { id: newId(), date, symbol: h.symbol, currency, shares, price, cost: Math.round((p.cost / shares) * 1e6) / 1e6, fee, pnl: Math.round(p.pnl * 100) / 100 },
  };
}

/** localStorage 讀回來的紀錄要檢查格式（壞掉的略過），最多留 500 筆（新的在前） */
export function sanitizeRealized(raw: unknown): RealizedTrade[] {
  if (!Array.isArray(raw)) return [];
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const out: RealizedTrade[] = [];
  for (const o of raw as Partial<RealizedTrade>[]) {
    if (!o || typeof o !== "object") continue;
    const shares = num(o.shares);
    const price = num(o.price);
    const cost = num(o.cost);
    const fee = num(o.fee) ?? 0;
    if (typeof o.symbol !== "string" || !o.symbol || typeof o.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.date) || !shares || shares <= 0 || !price || cost === null) continue;
    out.push({
      id: typeof o.id === "string" && o.id ? o.id : `r-${out.length}-${o.date}`,
      date: o.date,
      symbol: o.symbol,
      currency: o.currency === "TWD" ? "TWD" : "USD",
      shares,
      price,
      cost,
      fee,
      pnl: num(o.pnl) ?? Math.round((shares * (price - cost) - fee) * 100) / 100,
    });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 500);
}

/** 已實現損益合計（美元；台股用最新匯率換算）、筆數、賺錢的筆數 */
export function realizedSummary(records: RealizedTrade[], usdTwd: number): { totalUsd: number; count: number; wins: number } {
  const rate = usdTwd > 0 ? usdTwd : 32;
  return {
    totalUsd: records.reduce((s, r) => s + (r.currency === "TWD" ? r.pnl / rate : r.pnl), 0),
    count: records.length,
    wins: records.filter((r) => r.pnl > 0).length,
  };
}
