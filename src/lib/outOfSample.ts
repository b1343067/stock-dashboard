// 資產配置的樣本外驗證（四大偏誤之一：前視偏誤）
//
// 為什麼？資產配置頁用「整段歷史」估計報酬與共變異數，再用同一段歷史看結果，等於拿考卷答案出題：
// MVO 尤其會挑出「過去剛好漲最多」的資產，在同一段期間看起來一定很好。
// 這裡改成：前 60% 的日子估計（訓練期）→ 用當時算出的權重，在後 40% 的日子買進持有（測試期），
// 和市值權重、等權重 1/N 比較。和原本 Python 版（managemoney.）的「樣本外績效」做法相同，
// 績效指標 perfMetrics 和原本的 perf_metrics 一致（robo.test.ts 比對）。

import { alignCloses, blackLitterman, estimate, marketWeights, meanVarianceOpt, type PriceSeries, type View } from "./robo";

export interface PerfMetrics {
  /** 累積報酬、年化報酬、年化波動、夏普、Sortino、最大回撤、最差年度（小數） */
  cum: number;
  ann: number;
  vol: number;
  sharpe: number | null;
  sortino: number | null;
  mdd: number;
  worstYear: number;
  worstYearLabel: number;
}

const std = (x: number[]) => {
  if (x.length < 2) return 0;
  const m = x.reduce((a, b) => a + b, 0) / x.length;
  return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1));
};

/** 和原本 Python 的 perf_metrics 一樣（pandas 的 std 除以 n−1；年度報酬第一年用 nav − 1） */
export function perfMetrics(dates: string[], dailyRet: number[], rf: number): PerfMetrics {
  const nav: number[] = [];
  let v = 1;
  for (const r of dailyRet) nav.push((v *= 1 + r));
  const n = dailyRet.length;
  const cum = nav[n - 1] - 1;
  const ann = (1 + cum) ** (252 / n) - 1;
  const vol = std(dailyRet) * Math.sqrt(252);
  const downside = std(dailyRet.filter((r) => r < 0)) * Math.sqrt(252);
  let peak = -Infinity;
  let mdd = 0;
  for (const x of nav) {
    peak = Math.max(peak, x);
    mdd = Math.min(mdd, x / peak - 1);
  }
  // 每年最後一天的 nav → 年度報酬
  const yearEnd = new Map<number, number>();
  dates.forEach((d, i) => yearEnd.set(Number(d.slice(0, 4)), nav[i]));
  const years = [...yearEnd.keys()].sort((a, b) => a - b);
  let worstYear = Infinity;
  let worstYearLabel = years[0];
  years.forEach((y, i) => {
    const r = i === 0 ? yearEnd.get(y)! - 1 : yearEnd.get(y)! / yearEnd.get(years[i - 1])! - 1;
    if (r < worstYear) {
      worstYear = r;
      worstYearLabel = y;
    }
  });
  return { cum, ann, vol, sharpe: vol > 0 ? (ann - rf) / vol : null, sortino: downside > 0 ? (ann - rf) / downside : null, mdd, worstYear, worstYearLabel };
}

/** 固定權重買進持有（不再平衡）的每日報酬：nav = Σ w × 價格 ÷ 第一天價格 */
export function buyHoldReturns(closes: number[][], w: number[]): number[] {
  const n = closes[0]?.length ?? 0;
  const nav = Array.from({ length: n }, (_, t) => closes.reduce((a, c, i) => a + (w[i] * c[t]) / c[0], 0));
  return nav.slice(1).map((x, t) => x / nav[t] - 1);
}

export interface OosRow {
  key: "bl" | "mvo" | "market" | "equal";
  /** 訓練期算出的權重 */
  weights: number[];
  /** 訓練期內（樣本內）的績效：用來和樣本外比，看「事後看起來很好」掉了多少 */
  inSample: PerfMetrics;
  outSample: PerfMetrics;
}

export interface OosResult {
  tickers: string[];
  trainFrom: string;
  trainTo: string;
  testFrom: string;
  testTo: string;
  rows: OosRow[];
}

/** 前 trainFrac 的日子估計、剩下的日子測試；資料不夠（訓練 < 120 天或測試 < 60 天）→ null */
export function outOfSample(inp: { series: PriceSeries[]; caps: Record<string, number>; views: View[]; lambda: number; rf: number; days: number; trainFrac?: number }): OosResult | null {
  const tickers = inp.series.map((s) => s.symbol);
  const { dates, closes } = alignCloses(inp.series, inp.days);
  const split = Math.floor(dates.length * (inp.trainFrac ?? 0.6));
  if (tickers.length < 2 || split < 120 || dates.length - split < 60) return null;
  const train = closes.map((c) => c.slice(0, split));
  // 測試期從訓練期最後一天的收盤買進（split − 1），報酬從隔天開始算，不重疊也不跳過
  const test = closes.map((c) => c.slice(split - 1));
  const { annRet, annCov } = estimate(train);
  const wMkt = marketWeights(tickers, inp.caps);
  const bl = blackLitterman(annCov, wMkt, inp.views, tickers, inp.rf);
  const weights: Record<OosRow["key"], number[]> = {
    bl: meanVarianceOpt(bl.muBl, bl.covBl, inp.lambda),
    mvo: meanVarianceOpt(
      annRet.map((x) => x - inp.rf),
      annCov,
      inp.lambda,
    ),
    market: wMkt,
    equal: tickers.map(() => 1 / tickers.length),
  };
  const trainDates = dates.slice(1, split);
  const testDates = dates.slice(split);
  const rows = (Object.keys(weights) as OosRow["key"][]).map((key) => ({
    key,
    weights: weights[key],
    inSample: perfMetrics(trainDates, buyHoldReturns(train, weights[key]), inp.rf),
    outSample: perfMetrics(testDates, buyHoldReturns(test, weights[key]), inp.rf),
  }));
  return { tickers, trainFrom: dates[0], trainTo: dates[split - 1], testFrom: dates[split - 1], testTo: dates[dates.length - 1], rows };
}
