// 讀多檔股票的日線並換成美元（資產配置、再平衡共用）
// 每檔一個檔案（data.ts 有快取，切換分頁不會重抓）；台股用歷史匯率換成美元；讀不到的列在 failed。

import { useEffect, useState } from "react";
import { convertToUsd } from "../../lib/analytics";
import { loadFxHistory, loadLong, loadTicker } from "../../lib/data";
import { liquidityStats } from "../../lib/rebalance";
import type { PriceSeries } from "../../lib/robo";
import type { Fundamentals } from "../../lib/types";

export interface UsdPrices {
  key: string;
  series: PriceSeries[];
  info: Record<string, (Pick<Fundamentals, "marketCap" | "quoteType" | "totalAssets"> & { currency: string }) | null>;
  /** 有幾檔沒有 10 年資料、改用 5 年日線（只有 long = true 時才有意義） */
  shortHistory: string[];
  failed: string[];
  /** 市場衝擊模型用：近 20 天的日報酬標準差、日均成交金額（美元）；資料不夠就沒有 */
  stats: Record<string, { dailyVol?: number; advUsd?: number }>;
}


/** long = true：讀約 10 年的收盤價（public/data/long/），沒有的改用個股檔的 5 年日線 */
export function useUsdPrices(tickers: string[], usdTwd: number | undefined, long = false): UsdPrices | null {
  const key = tickers.join(",") + (long ? "|long" : "");
  const [loaded, setLoaded] = useState<UsdPrices | null>(null);
  useEffect(() => {
    let cancelled = false;
    const list = key.replace("|long", "").split(",").filter(Boolean);
    void (async () => {
      const fxAll = list.some((s) => /\.TWO?$/.test(s)) ? await loadFxHistory() : null;
      const fxHist = fxAll?.USDTWD ?? null;
      const res = await Promise.all(list.map((s) => loadTicker(s).then((d) => d, () => null)));
      const longs = long ? await Promise.all(list.map((s) => loadLong(s))) : [];
      const shortHistory: string[] = [];
      const series: PriceSeries[] = [];
      const info: UsdPrices["info"] = {};
      const failed: string[] = [];
      const stats: UsdPrices["stats"] = {};
      res.forEach((d, i) => {
        const sym = list[i];
        if (!d) return void failed.push(sym);
        const lg = longs[i];
        if (long && !lg) shortHistory.push(sym);
        const src = lg ? { time: lg.time, close: lg.close as number[] } : { time: d.daily.time, close: d.daily.close as number[] };
        const usd = convertToUsd(src, d.currency, fxHist, usdTwd);
        if (!usd) return void failed.push(sym);
        series.push({ symbol: sym, time: usd.series.time, close: usd.series.close });
        info[sym] = { marketCap: d.fundamentals?.marketCap ?? null, quoteType: d.fundamentals?.quoteType ?? null, totalAssets: d.fundamentals?.totalAssets ?? null, currency: d.currency };
        stats[sym] = liquidityStats(d.daily.close, d.daily.volume as (number | null)[] | undefined, d.currency === "TWD" ? 1 / (usdTwd || 32) : 1);
      });
      if (!cancelled) setLoaded({ key, series, info, failed, stats, shortHistory });
    })();
    return () => {
      cancelled = true;
    };
  }, [key, usdTwd]);
  return loaded && loaded.key === key ? loaded : null;
}
