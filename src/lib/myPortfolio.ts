// 資產配置 ↔ 我的投資組合（純函式，測試在 myPortfolio.test.ts）
//
// 為什麼？資產配置原本只用固定的 10 檔資產算「應該怎麼配」，完全沒有看使用者實際的持股，
// 只會叫人買這個、賣那個。這裡把持股換成權重，讓機器人：
//   ① 可以直接用「我的持股」當資產清單
//   ② 把「我現在的組合」和 BL／MVO／市值權重放在一起比（權重、預期報酬、風險、效率前緣上的位置）
//   ③ 列出差最多的資產，告訴使用者要調整的話從哪裡開始
// ⚠️ 持股只在瀏覽器計算，不會送出。

import type { Holding } from "./portfolio";

export interface HeldWeights {
  /** 代號 → 權重（0～1，總和 1），依市值大到小 */
  weights: Record<string, number>;
  symbols: string[];
  totalUsd: number;
  /** 是否只算核心持股（有核心持股就只算核心：短線部位不屬於長期配置，和再平衡一致） */
  coreOnly: boolean;
  /** 沒有報價、無法計算的持股 */
  missing: string[];
}

/** 持股 → 權重（台股用最新匯率換美元）；沒有可計算的持股 → null */
export function heldWeights(holdings: Holding[], quotes: Record<string, { price: number; currency: string }>, usdTwd: number): HeldWeights | null {
  const core = holdings.filter((h) => h.type === "core" && h.shares > 0);
  const use = core.length > 0 ? core : holdings.filter((h) => h.shares > 0);
  const value: Record<string, number> = {};
  const missing: string[] = [];
  for (const h of use) {
    const q = quotes[h.symbol];
    if (!q || !(q.price > 0)) {
      missing.push(h.symbol);
      continue;
    }
    const usd = h.shares * q.price * (q.currency === "TWD" ? 1 / (usdTwd > 0 ? usdTwd : 32) : 1);
    value[h.symbol] = (value[h.symbol] ?? 0) + usd;
  }
  const totalUsd = Object.values(value).reduce((a, b) => a + b, 0);
  if (!(totalUsd > 0)) return null;
  const symbols = Object.keys(value).sort((a, b) => value[b] - value[a]);
  return { weights: Object.fromEntries(symbols.map((s) => [s, value[s] / totalUsd])), symbols, totalUsd, coreOnly: core.length > 0, missing: [...new Set(missing)] };
}

/**
 * 把我的權重對齊到資產清單：清單外的持股拿掉、剩下的重新調成總和 1。
 * 回傳對齊後的權重與「不在清單裡」的持股佔多少（太多時畫面要提醒：比較的是一部分的組合）。
 */
export function alignToUniverse(h: HeldWeights, tickers: string[]): { w: number[]; outside: string[]; outsideWeight: number } | null {
  const raw = tickers.map((s) => h.weights[s] ?? 0);
  const inside = raw.reduce((a, b) => a + b, 0);
  const outside = h.symbols.filter((s) => !tickers.includes(s));
  if (!(inside > 0)) return null;
  return { w: raw.map((x) => x / inside), outside, outsideWeight: 1 - inside };
}

/** 差最多的資產（|我的 − 建議| 由大到小），只列差 ≥ 1 個百分點的 */
export function biggestGaps(tickers: string[], mine: number[], suggested: number[], n = 3): { symbol: string; mine: number; suggested: number; diff: number }[] {
  return tickers
    .map((symbol, i) => ({ symbol, mine: mine[i], suggested: suggested[i], diff: suggested[i] - mine[i] }))
    .filter((x) => Math.abs(x.diff) >= 0.01)
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
    .slice(0, n);
}
