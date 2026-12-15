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
  /** 測試期每天的累積報酬（%，第一天 0）：畫「100 元放進去變多少」的線圖 */
  testCum: number[];
}

export interface OosResult {
  tickers: string[];
  trainFrom: string;
  trainTo: string;
  testFrom: string;
  testTo: string;
  /** testCum 對應的日期（測試期第一天＝買進那天） */
  testTime: string[];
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
  const rows = (Object.keys(weights) as OosRow["key"][]).map((key) => {
    const rets = buyHoldReturns(test, weights[key]);
    let nav = 1;
    const testCum = [0, ...rets.map((r) => ((nav *= 1 + r) - 1) * 100)];
    return {
      key,
      weights: weights[key],
      inSample: perfMetrics(trainDates, buyHoldReturns(train, weights[key]), inp.rf),
      outSample: perfMetrics(testDates, rets, inp.rf),
      testCum,
    };
  });
  return { tickers, trainFrom: dates[0], trainTo: dates[split - 1], testFrom: dates[split - 1], testTo: dates[dates.length - 1], testTime: dates.slice(split - 1), rows };
}

/** 夏普值差距在這以內算「差不多」（和滾動回測 WF_TIE_SHARPE 相同，兩張卡片的結論才一致） */
export const OOS_TIE_SHARPE = 0.1;
/** 樣本內 → 樣本外年化報酬掉超過這麼多，才特別點名「事後看很好、實際掉很多」 */
export const OOS_BIG_DROP = 0.05;

export interface OosVerdict {
  /** 該用哪一種（市值權重用了「現在」的市值，有前視偏誤，不列入建議；和 wfAdvice 一致） */
  pick: "bl" | "mvo" | "equal";
  text: string;
  params: (string | number)[];
  /** 樣本內到樣本外報酬掉最多的方法（掉超過 OOS_BIG_DROP 才有） */
  drop: { key: OosRow["key"]; from: number; to: number } | null;
}

/**
 * 把表格變成一句結論：「這段測試期用哪一個比較好」。
 * 規則和滾動回測的 wfAdvice 相同：BL、MVO、等權重裡樣本外夏普值最高的；
 * 只比等權重高 0.1 以內 → 建議等權重（差距可能只是運氣，等權重不用估計任何東西）。
 */
export function oosVerdict(r: OosResult): OosVerdict {
  const by = Object.fromEntries(r.rows.map((x) => [x.key, x])) as Record<OosRow["key"], OosRow>;
  const sh = (k: OosRow["key"]) => by[k]?.outSample.sharpe ?? -Infinity;
  const NAME = { bl: "Black–Litterman", mvo: "MVO", equal: "等權重 1/N" } as const;
  const best = (["bl", "mvo", "equal"] as const).reduce((a, b) => (sh(b) > sh(a) ? b : a));
  const f = (k: OosRow["key"]) => (Number.isFinite(sh(k)) ? sh(k).toFixed(2) : "—");
  let out: Pick<OosVerdict, "pick" | "text" | "params">;
  if (best === "equal") {
    out = { pick: "equal", text: "這段測試期，等權重 1/N 表現最好（夏普值 {0}）：機器人算的配置沒有贏過「每檔平均分」。", params: [f("equal")] };
  } else if (sh("equal") >= sh(best) - OOS_TIE_SHARPE) {
    out = { pick: "equal", text: "這段測試期 {0} 只比等權重好一點點（夏普值 {1} vs {2}），可能只是運氣，用等權重就好。", params: [NAME[best], f(best), f("equal")] };
  } else {
    out = { pick: best, text: "這段測試期 {0} 表現最好（夏普值 {1}，等權重 {2}），機器人的配置在沒看過的期間也有用。", params: [NAME[best], f(best), f("equal")] };
  }
  // 「事後看很好、實際掉很多」：最能說明為什麼要做樣本外驗證
  let drop: OosVerdict["drop"] = null;
  for (const row of r.rows) {
    const d = row.inSample.ann - row.outSample.ann;
    if (d > OOS_BIG_DROP && (!drop || d > drop.from - drop.to)) drop = { key: row.key, from: row.inSample.ann, to: row.outSample.ann };
  }
  return { ...out, drop };
}
