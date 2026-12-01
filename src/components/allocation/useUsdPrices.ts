// 讀多檔股票的日線並換成美元（資產配置、再平衡共用）
// 每檔一個檔案（data.ts 有快取，切換分頁不會重抓）；台股用歷史匯率換成美元；讀不到的列在 failed。

import { useEffect, useState } from "react";
import { convertToUsd } from "../../lib/analytics";
import { loadFxHistory, loadTicker } from "../../lib/data";
import type { PriceSeries } from "../../lib/robo";
import type { Fundamentals } from "../../lib/types";

export interface UsdPrices {
  key: string;
  series: PriceSeries[];
  info: Record<string, (Pick<Fundamentals, "marketCap" | "quoteType"> & { currency: string }) | null>;
  failed: string[];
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
      res.forEach((d, i) => {
        const sym = list[i];
        if (!d) return void failed.push(sym);
        const usd = convertToUsd({ time: d.daily.time, close: d.daily.close as number[] }, d.currency, fxHist, usdTwd);
        if (!usd) return void failed.push(sym);
        series.push({ symbol: sym, time: usd.series.time, close: usd.series.close });
        info[sym] = { marketCap: d.fundamentals?.marketCap ?? null, quoteType: d.fundamentals?.quoteType ?? null, currency: d.currency };
      });
      if (!cancelled) setLoaded({ key, series, info, failed });
    })();
    return () => {
      cancelled = true;
    };
  }, [key, usdTwd]);
  return loaded && loaded.key === key ? loaded : null;
}
