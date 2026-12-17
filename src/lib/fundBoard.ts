// 今日總覽「💎 基本面」卡片的計算（和 Discord 的 💎 基本面用同一份 config/notify.json 門檻）。
// 和 Discord 不同的地方：網頁是「現在的狀態」，不是「剛發生的變化」——
//   Discord 每天只送一次，所以殖利率／本益比只在第一次越過門檻時通知（避免每天重複）；
//   網頁隨時打開都要看得到完整名單，所以列出「目前」符合門檻的全部股票。

import type { FundamentalConfig } from "./notify";
import { addDays } from "./notify";
import type { ScreenerData, ScreenerTicker } from "./screener";

export interface FundBoard {
  /** 最新一根 K 棒創 52 週新高／新低 */
  newHigh: ScreenerTicker[];
  newLow: ScreenerTicker[];
  /** 目前殖利率 ≥ 門檻（高到低） */
  highYield: ScreenerTicker[];
  /** 目前本益比 ≤ 門檻（低到高，ETF 不算） */
  lowPe: ScreenerTicker[];
  /** 今天起 N 天內除息 */
  exDivSoon: { ticker: ScreenerTicker; date: string; amount: number | null }[];
  /** 最近 N 天剛除息／剛分割 */
  dividends: { ticker: ScreenerTicker; date: string; amount: number }[];
  splits: { ticker: ScreenerTicker; date: string; ratio: number }[];
}

/** 這張卡片有沒有任何東西可以顯示 */
export function boardCount(b: FundBoard): number {
  return b.newHigh.length + b.newLow.length + b.highYield.length + b.lowPe.length + b.exDivSoon.length + b.dividends.length + b.splits.length;
}

/**
 * @param today 使用者當地今天 YYYY-MM-DD：「即將除息」「剛除息」都從今天往前後算
 * @param holdings 持股代號：同一類裡持股排最前面
 */
export function fundamentalBoard(data: ScreenerData, cfg: FundamentalConfig, today: string, holdings: Set<string> = new Set()): FundBoard {
  const out: FundBoard = { newHigh: [], newLow: [], highYield: [], lowPe: [], exDivSoon: [], dividends: [], splits: [] };
  const days = Math.max(cfg.exDividendDays, 1);
  const until = addDays(today, days);
  const since = addDays(today, -days);

  for (const tk of data.tickers) {
    const f = tk.fundamentals;
    if (cfg.new52w && f) {
      if (f.high52w != null && f.high52wPrev != null && f.high52w > f.high52wPrev) out.newHigh.push(tk);
      if (f.low52w != null && f.low52wPrev != null && f.low52w < f.low52wPrev) out.newLow.push(tk);
    }
    if (cfg.yieldAbove !== null && f?.dividendYield != null && f.dividendYield >= cfg.yieldAbove) out.highYield.push(tk);
    // ETF 的本益比 Yahoo 給得不可靠（例如 VWO 4.5 倍），和 Discord 一樣跳過
    if (cfg.peBelow !== null && f?.quoteType !== "ETF" && f?.pe != null && f.pe > 0 && f.pe <= cfg.peBelow) out.lowPe.push(tk);
    const ex = f?.exDividendDate;
    if (cfg.exDividendDays > 0 && ex && ex >= today && ex <= until) {
      out.exDivSoon.push({ ticker: tk, date: ex, amount: f?.lastDividendValue ?? null });
    }
    if (cfg.corporate) {
      const d = tk.lastDividend;
      if (d && d.date >= since && d.date <= today) out.dividends.push({ ticker: tk, date: d.date, amount: d.amount });
      const s = tk.lastSplit;
      if (s && s.date >= since && s.date <= today) out.splits.push({ ticker: tk, date: s.date, ratio: s.ratio });
    }
  }

  // 持股排前面，其餘照數值排序
  const mineFirst = (a: ScreenerTicker, b: ScreenerTicker) => Number(holdings.has(b.symbol)) - Number(holdings.has(a.symbol));
  out.newHigh.sort((a, b) => mineFirst(a, b) || a.symbol.localeCompare(b.symbol));
  out.newLow.sort((a, b) => mineFirst(a, b) || a.symbol.localeCompare(b.symbol));
  out.highYield.sort((a, b) => mineFirst(a, b) || (b.fundamentals?.dividendYield ?? 0) - (a.fundamentals?.dividendYield ?? 0));
  out.lowPe.sort((a, b) => mineFirst(a, b) || (a.fundamentals?.pe ?? 0) - (b.fundamentals?.pe ?? 0));
  out.exDivSoon.sort((a, b) => a.date.localeCompare(b.date) || mineFirst(a.ticker, b.ticker));
  out.dividends.sort((a, b) => b.date.localeCompare(a.date) || mineFirst(a.ticker, b.ticker));
  out.splits.sort((a, b) => b.date.localeCompare(a.date));
  return out;
}
