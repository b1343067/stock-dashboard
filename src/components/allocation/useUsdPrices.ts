// 讀多檔股票的日線並換成美元（資產配置、再平衡共用）
// 每檔一個檔案（data.ts 有快取，切換分頁不會重抓）；台股用歷史匯率換成美元；讀不到的列在 failed。

import { useEffect, useState } from "react";
import { convertToUsd } from "../../lib/analytics";
import { loadFxHistory, loadTicker } from "../../lib/data";
import { liquidityStats } from "../../lib/rebalance";
import type { PriceSeries } from "../../lib/robo";
import type { Fundamentals } from "../../lib/types";

export interface UsdPrices {
  key: string;
  series: PriceSeries[];
  info: Record<string, (Pick<Fundamentals, "marketCap" | "quoteType"> & { currency: string }) | null>;
  failed: string[];
  /** 市場衝擊模型用：近 20 天的日報酬標準差、日均成交金額（美元）；資料不夠就沒有 */
  stats: Record<string, { dailyVol?: number; advUsd?: number }>;
}


export function useUsdPrices(tickers: string[], usdTwd: number | undefined): UsdPrices | null {
  const key = tickers.join(",");
  const [loaded, setLoaded] = useState<UsdPrices | null>(null);
  useEffect(() => {
    let cancelled = false;
    const list = key ? key.split(",") : [];
    void (async () => {
      const fxAll = list.some((s) => /\.TWO?$/.test(s)) ? await loadFxHistory() : null;
      const fxHist = fxAll?.USDTWD ?? null;
      const res = await Promise.all(list.map((s) => loadTicker(s).then((d) => d, () => null)));
      const series: PriceSeries[] = [];
      const info: UsdPrices["info"] = {};
      const failed: string[] = [];
      const stats: UsdPrices["stats"] = {};
      res.forEach((d, i) => {
        const sym = list[i];
        if (!d) return void failed.push(sym);
        const usd = convertToUsd({ time: d.daily.time, close: d.daily.close as number[] }, d.currency, fxHist, usdTwd);
        if (!usd) return void failed.push(sym);
        series.push({ symbol: sym, time: usd.series.time, close: usd.series.close });
        info[sym] = { marketCap: d.fundamentals?.marketCap ?? null, quoteType: d.fundamentals?.quoteType ?? null, currency: d.currency };
        stats[sym] = liquidityStats(d.daily.close, d.daily.volume as (number | null)[] | undefined, d.currency === "TWD" ? 1 / (usdTwd || 32) : 1);
      });
      if (!cancelled) setLoaded({ key, series, info, failed, stats });
    })();
    return () => {
      cancelled = true;
    };
  }, [key, usdTwd]);
  return loaded && loaded.key === key ? loaded : null;
}
