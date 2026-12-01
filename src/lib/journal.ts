// 交易日誌分析（從 managemoney. 的 analyze_journal 搬過來；測試在 journal.test.ts，和 Python 結果比對）
//
// 網站的交易紀錄用「移動平均成本」算已實現損益（transactions.ts）；這裡用「先進先出」把每一筆賣出
// 配對到最早買進的那批，變成一筆一筆「買進 → 賣出」的完整交易，才能算勝率、平均持有天數、和同期 VOO 比。
// 兩種方法的總損益會有一點差異（成本計算方式不同），畫面上有說明。
// 資料來源：網站的交易紀錄，或匯入原本 managemoney. 格式的 CSV（date,ticker,action,shares,price,fee）。

import type { Transaction } from "./transactions";

export interface JournalRow {
  date: string;
  ticker: string;
  action: "BUY" | "SELL" | string;
  shares: number;
  price: number;
  fee: number;
}

export interface ClosedTrade {
  ticker: string;
  buy: string;
  sell: string;
  shares: number;
  /** 每股成本（含買進手續費）、每股賣出淨額（扣賣出手續費），原幣 */
  cost: number;
  px: number;
  pnl: number;
  ret: number;
  days: number;
}

export interface JournalResult {
  trades: ClosedTrade[];
  /** 還沒賣掉的股數 */
  open: Record<string, number>;
  warnings: string[];
}

const ACTION: Record<string, string> = { 買: "BUY", 賣: "SELL", 買進: "BUY", 賣出: "SELL", BUY: "BUY", SELL: "SELL" };
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** 先進先出配對（和原本 Python 版相同的規則：同一天的照輸入順序） */
export function analyzeJournal(rows: JournalRow[]): JournalResult {
  const sorted = rows.map((r, i) => ({ ...r, i })).sort((a, b) => a.date.localeCompare(b.date) || a.i - b.i);
  const lots = new Map<string, { shares: number; cost: number; date: string }[]>();
  const trades: ClosedTrade[] = [];
  const warnings: string[] = [];
  for (const r of sorted) {
    if (!(r.shares > 0)) continue;
    const key = r.action.trim();
    const action = ACTION[key.toUpperCase()] ?? ACTION[key] ?? key.toUpperCase();
    if (action === "BUY") {
      const q = lots.get(r.ticker) ?? [];
      q.push({ shares: r.shares, cost: r.price + r.fee / r.shares, date: r.date });
      lots.set(r.ticker, q);
    } else if (action === "SELL") {
      const px = r.price - r.fee / r.shares;
      let remain = r.shares;
      const q = lots.get(r.ticker) ?? [];
      while (remain > 1e-9 && q.length) {
        const lot = q[0];
        const n = Math.min(lot.shares, remain);
        trades.push({ ticker: r.ticker, buy: lot.date, sell: r.date, shares: n, cost: lot.cost, px, pnl: n * (px - lot.cost), ret: px / lot.cost - 1, days: dayDiff(lot.date, r.date) });
        lot.shares -= n;
        remain -= n;
        if (lot.shares <= 1e-9) q.shift();
      }
      if (remain > 1e-9) warnings.push(`${r.date} 賣出 ${r.ticker} 超過持有股數 ${+remain.toFixed(6)} 股，已忽略超出部分。`);
    } else warnings.push(`無法辨識的交易方向：${r.action}`);
  }
  const open: Record<string, number> = {};
  for (const [k, q] of lots) {
    const s = q.reduce((a, l) => a + l.shares, 0);
    if (s > 1e-9) open[k] = s;
  }
  return { trades, open, warnings };
}

/** 網站的交易紀錄 → 日誌格式（股利不算交易，略過） */
export function fromTransactions(tx: Transaction[]): JournalRow[] {
  return tx.filter((t) => t.type === "buy" || t.type === "sell").map((t) => ({ date: t.date, ticker: t.symbol, action: t.type.toUpperCase(), shares: t.shares, price: t.price, fee: t.fee }));
}

/**
 * 解析 CSV（原本 managemoney. 的格式）：欄位名稱不分大小寫、fee 可以省略、買／賣也可以寫中文。
 * 數字看不懂的當 0（和原本一樣），缺必要欄位 → 回傳錯誤。
 */
export function parseJournalCsv(text: string): { rows: JournalRow[]; error: string | null } {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) return { rows: [], error: "檔案是空的" };
  const head = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const need = ["date", "ticker", "action", "shares", "price"];
  const missing = need.filter((k) => !head.includes(k));
  if (missing.length) return { rows: [], error: `CSV 缺少欄位：${missing.join(", ")}` };
  const col = (k: string) => head.indexOf(k);
  const num = (v: string | undefined) => {
    const x = Number((v ?? "").trim());
    return Number.isFinite(x) ? x : 0;
  };
  const rows: JournalRow[] = [];
  for (const line of lines.slice(1).slice(0, 5000)) {
    const c = line.split(",");
    const date = (c[col("date")] ?? "").trim();
    if (!/^\d{4}-\d{1,2}-\d{1,2}$/.test(date)) continue;
    const [y, m, d] = date.split("-");
    rows.push({
      date: `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`,
      ticker: (c[col("ticker")] ?? "").trim().toUpperCase(),
      action: (c[col("action")] ?? "").trim().toUpperCase(),
      shares: num(c[col("shares")]),
      price: num(c[col("price")]),
      fee: col("fee") >= 0 ? num(c[col("fee")]) : 0,
    });
  }
  return { rows, error: rows.length ? null : "沒有看得懂的交易（日期格式要是 YYYY-MM-DD）" };
}

/** 日期當天（或之前最近一天）的收盤價；資料開始之前 → null（和 pandas 的 asof 一樣） */
export function asOf(series: { time: string[]; close: number[] }, date: string): number | null {
  let lo = 0;
  let hi = series.time.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series.time[mid] <= date) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans >= 0 ? series.close[ans] : null;
}

export interface JournalStats {
  count: number;
  winRate: number;
  avgWin: number | null;
  avgLoss: number | null;
  /** 總獲利 ÷ 總虧損（沒有虧損 = Infinity） */
  profitFactor: number;
  avgDays: number;
  totalPnl: number;
  /** 跑贏同期 VOO 的比例（沒有 VOO 資料 = null） */
  beatVoo: number | null;
  /** 每筆同期 VOO 報酬（和 trades 同順序） */
  voo: (number | null)[];
}

/**
 * 統計。toUsd：把每筆損益換成美元（台股用賣出當天的匯率）；沒給就直接加總原幣（原本 Python 版的做法）。
 */
export function journalStats(trades: ClosedTrade[], voo: { time: string[]; close: number[] } | null, toUsd?: (t: ClosedTrade) => number): JournalStats {
  const pnl = (t: ClosedTrade) => (toUsd ? toUsd(t) : t.pnl);
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const lossSum = losses.reduce((a, t) => a + pnl(t), 0);
  const vooRet = trades.map((t) => {
    if (!voo) return null;
    const a = asOf(voo, t.buy);
    const b = asOf(voo, t.sell);
    return a && b ? b / a - 1 : null;
  });
  const cmp = trades.map((t, i) => (vooRet[i] === null ? null : t.ret > vooRet[i]!)).filter((x): x is boolean => x !== null);
  return {
    count: trades.length,
    winRate: trades.length ? wins.length / trades.length : 0,
    avgWin: mean(wins.map((t) => t.ret)),
    avgLoss: mean(losses.map((t) => t.ret)),
    profitFactor: losses.length && lossSum !== 0 ? wins.reduce((a, t) => a + pnl(t), 0) / Math.abs(lossSum) : Infinity,
    avgDays: mean(trades.map((t) => t.days)) ?? 0,
    totalPnl: trades.reduce((a, t) => a + pnl(t), 0),
    beatVoo: cmp.length ? cmp.filter(Boolean).length / cmp.length : null,
    voo: vooRet,
  };
}
