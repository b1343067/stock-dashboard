// 滾動回測（walk-forward）：「機器人算的準不準？」
//
// 為什麼？資產配置頁顯示的「預期報酬」是模型用過去資料算出來的，從來沒有和之後真正發生的事比對過。
// 這裡模擬「如果過去每一季都照機器人的建議做」：
//   ① 每一季（63 個交易日）的那一天，只用「當天以前」的 windowDays 天價格重新估計 → 算出 BL／MVO／市值／等權重的權重
//   ② 照那個權重買進、持有到下一季（期間不再平衡，權重會自然漂移），換倉時扣交易成本
//   ③ 記錄每一季「機器人當時預測的年化報酬與波動」，和「之後 12 個月實際發生的」比對
// 這樣得到的報酬全部是「樣本外」的（每次決策都沒看到未來），比單次切分的樣本外驗證更完整。
// 限制（畫面上照實寫）：市值權重用的是現在的市值（前視）；資產是現在挑的（存活者偏誤）；
// 12 個月的預測期每季取一次，前後互相重疊，相關係數只能當參考。

import { quadForm } from "./linalg";
import { perfMetrics, type PerfMetrics } from "./outOfSample";
import { alignCloses, blackLitterman, estimate, marketWeights, meanVarianceOpt, type PriceSeries, type View } from "./robo";

export type WfKey = "bl" | "mvo" | "market" | "equal";
export const WF_KEYS: WfKey[] = ["bl", "mvo", "market", "equal"];

export interface WfInput {
  series: PriceSeries[];
  caps: Record<string, number>;
  views: View[];
  lambda: number;
  rf: number;
  /** 每次估計用最近幾天（756 = 3 年） */
  windowDays: number;
  /** 幾個交易日換一次（63 ≈ 一季） */
  stepDays?: number;
  /** 預測比對的期間（252 = 12 個月） */
  horizonDays?: number;
  /** 交易成本（bps，每買賣 1 元的成本；手續費＋價差） */
  costBps?: number;
}

export interface ForecastStats {
  /** 有完整 12 個月可以比對的次數 */
  n: number;
  /** 平均預測／平均實際的年化報酬（小數） */
  predRet: number | null;
  realRet: number | null;
  /** 報酬預測的平均絕對誤差、相關係數（次數 < 3 → null） */
  retMae: number | null;
  retCorr: number | null;
  /** 風險（年化波動）預測的平均預測、平均實際、平均絕對誤差 */
  predVol: number | null;
  realVol: number | null;
  volMae: number | null;
}

export interface WfStrategy {
  key: WfKey;
  /** 樣本外期間的績效（扣掉交易成本後） */
  metrics: PerfMetrics;
  /** 累積報酬（%），和 time 對齊，畫圖用 */
  cum: number[];
  /** 平均每次換倉的雙邊週轉率（Σ|新權重 − 漂移後權重|） */
  avgTurnover: number;
  /** 交易成本合計佔起始資金的比例（近似） */
  costDrag: number;
  forecast: ForecastStats;
}

export interface WfResult {
  tickers: string[];
  /** 第一次決策日、最後一天 */
  from: string;
  to: string;
  rebalances: number;
  windowDays: number;
  time: string[];
  strategies: WfStrategy[];
  /**
   * 資產層級的預測力：每次決策時，「預測的報酬排名」和「之後 12 個月實際報酬排名」的 Spearman 相關係數，取平均。
   * 0 附近 = 排名和亂猜差不多；歷史平均（MVO 用的）和 BL 後驗各一個。
   */
  assetRankCorr: { hist: number | null; bl: number | null; n: number };
}

const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : null);

export function corr(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 3) return null;
  const ma = mean(a)!;
  const mb = mean(b)!;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

/** 排名（同分取平均名次），Spearman 用 */
export function ranks(x: number[]): number[] {
  const idx = x.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0]);
  const r = new Array(x.length).fill(0);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}

const std = (x: number[]) => {
  const m = mean(x);
  if (m === null || x.length < 2) return 0;
  return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1));
};

/** 某一天用過去 windowDays 天估計：四種權重與各自的預測（年化報酬、波動），以及資產層級的預測報酬 */
export function decide(train: number[][], tickers: string[], inp: Pick<WfInput, "caps" | "views" | "lambda" | "rf">) {
  const { annRet, annCov } = estimate(train);
  const wMkt = marketWeights(tickers, inp.caps);
  const bl = blackLitterman(annCov, wMkt, inp.views, tickers, inp.rf);
  const w: Record<WfKey, number[]> = {
    bl: meanVarianceOpt(bl.muBl, bl.covBl, inp.lambda),
    mvo: meanVarianceOpt(
      annRet.map((x) => x - inp.rf),
      annCov,
      inp.lambda,
    ),
    market: wMkt,
    equal: tickers.map(() => 1 / tickers.length),
  };
  const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
  // 每種方法「自己相信的」預期報酬：BL 用後驗、市值用均衡 Π、MVO 與等權重用歷史平均（和配置頁的摘要一致）
  const pred: Record<WfKey, { ret: number; vol: number }> = {
    bl: { ret: dot(w.bl, bl.muBl) + inp.rf, vol: Math.sqrt(Math.max(quadForm(w.bl, bl.covBl), 0)) },
    mvo: { ret: dot(w.mvo, annRet), vol: Math.sqrt(Math.max(quadForm(w.mvo, annCov), 0)) },
    market: { ret: dot(w.market, bl.pi) + inp.rf, vol: Math.sqrt(Math.max(quadForm(w.market, annCov), 0)) },
    equal: { ret: dot(w.equal, annRet), vol: Math.sqrt(Math.max(quadForm(w.equal, annCov), 0)) },
  };
  return { w, pred, assetHist: annRet, assetBl: bl.muBl.map((x) => x + inp.rf) };
}

/** 資料不夠（決策日之後少於 1 季）→ null */
export function walkForward(inp: WfInput): WfResult | null {
  const tickers = inp.series.map((s) => s.symbol);
  const { dates, closes } = alignCloses(inp.series);
  const W = inp.windowDays;
  const S = inp.stepDays ?? 63;
  const H = inp.horizonDays ?? 252;
  const cost = (inp.costBps ?? 10) / 10000;
  const N = dates.length;
  if (tickers.length < 2 || W < 120 || N - W < S) return null;

  const n = tickers.length;
  const rets: Record<WfKey, number[]> = { bl: [], mvo: [], market: [], equal: [] };
  const drifted: Record<WfKey, number[]> = { bl: [], mvo: [], market: [], equal: [] };
  const turnovers: Record<WfKey, number[]> = { bl: [], mvo: [], market: [], equal: [] };
  const costSum: Record<WfKey, number> = { bl: 0, mvo: 0, market: 0, equal: 0 };
  const pairs: Record<WfKey, { pr: number; rr: number; pv: number; rv: number }[]> = { bl: [], mvo: [], market: [], equal: [] };
  const rankHist: number[] = [];
  const rankBl: number[] = [];
  let rebalances = 0;

  for (let t = W - 1; t < N - 1; t += S) {
    rebalances++;
    // ① 只用 t（含）以前的 W 天
    const d = decide(
      closes.map((c) => c.slice(t - W + 1, t + 1)),
      tickers,
      inp,
    );
    const end = Math.min(t + S, N - 1);
    for (const k of WF_KEYS) {
      const w = d.w[k];
      // 換倉成本：和上一季漂移後的權重比（第一次從現金買進）
      const prev = drifted[k].length ? drifted[k] : new Array(n).fill(0);
      const turnover = w.reduce((s, x, i) => s + Math.abs(x - prev[i]), 0);
      turnovers[k].push(turnover);
      const c = cost * turnover;
      costSum[k] += c;
      // ② 買進持有到下一季：每天的組合價值 = Σ wᵢ × 價格ᵢ ÷ 決策日價格ᵢ
      let prevV = 1;
      for (let day = t + 1; day <= end; day++) {
        const v = closes.reduce((s, col, i) => s + (w[i] * col[day]) / col[t], 0);
        let r = v / prevV - 1;
        if (day === t + 1) r = (1 + r) * (1 - c) - 1;
        rets[k].push(r);
        prevV = v;
      }
      const vEnd = closes.reduce((s, col, i) => s + (w[i] * col[end]) / col[t], 0);
      drifted[k] = w.map((x, i) => (x * closes[i][end]) / closes[i][t] / vEnd);
      // ③ 預測比對：之後完整 H 天的實際年化報酬與波動（同一組權重買進持有）
      if (t + H <= N - 1) {
        const path: number[] = [];
        let pv = 1;
        for (let day = t + 1; day <= t + H; day++) {
          const v = closes.reduce((s, col, i) => s + (w[i] * col[day]) / col[t], 0);
          path.push(v / pv - 1);
          pv = v;
        }
        pairs[k].push({ pr: d.pred[k].ret, rr: pv ** (252 / H) - 1, pv: d.pred[k].vol, rv: std(path) * Math.sqrt(252) });
      }
    }
    if (t + H <= N - 1) {
      const realized = closes.map((col) => (col[t + H] / col[t]) ** (252 / H) - 1);
      const rr = ranks(realized);
      const h = corr(ranks(d.assetHist), rr);
      const b = corr(ranks(d.assetBl), rr);
      if (h !== null) rankHist.push(h);
      if (b !== null) rankBl.push(b);
    }
  }

  const time = dates.slice(W, W + rets.equal.length);
  const strategies = WF_KEYS.map((key) => {
    let v = 1;
    const cum = rets[key].map((r) => ((v *= 1 + r) - 1) * 100);
    const p = pairs[key];
    const abs = (f: (x: (typeof p)[number]) => number) => mean(p.map(f));
    return {
      key,
      metrics: perfMetrics(time, rets[key], inp.rf),
      cum,
      avgTurnover: mean(turnovers[key].slice(1)) ?? 0,
      costDrag: costSum[key],
      forecast: {
        n: p.length,
        predRet: abs((x) => x.pr),
        realRet: abs((x) => x.rr),
        retMae: abs((x) => Math.abs(x.pr - x.rr)),
        retCorr: corr(
          p.map((x) => x.pr),
          p.map((x) => x.rr),
        ),
        predVol: abs((x) => x.pv),
        realVol: abs((x) => x.rv),
        volMae: abs((x) => Math.abs(x.pv - x.rv)),
      },
    };
  });
  return {
    tickers,
    from: dates[W - 1],
    to: dates[N - 1],
    rebalances,
    windowDays: W,
    time,
    strategies,
    assetRankCorr: { hist: mean(rankHist), bl: mean(rankBl), n: rankHist.length },
  };
}

/** 白話結論（中文原文＋參數，顯示時 t()），全部由數字產生 */
export function wfConclusions(r: WfResult): { text: string; params: (string | number)[] }[] {
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const pp = (x: number) => (x * 100).toFixed(1);
  const NAME: Record<WfKey, string> = { bl: "Black–Litterman", mvo: "MVO", market: "市值權重", equal: "等權重 1/N" };
  const by = Object.fromEntries(r.strategies.map((s) => [s.key, s])) as Record<WfKey, WfStrategy>;
  const out: { text: string; params: (string | number)[] }[] = [];
  const sharpe = (s: WfStrategy) => s.metrics.sharpe ?? -Infinity;
  const best = [...r.strategies].sort((a, b) => sharpe(b) - sharpe(a))[0];
  const eq = by.equal;
  if (best.key === "equal") out.push({ text: "照機器人每季調整，夏普值沒有一種贏過什麼都不估計的等權重 1/N（{0}）。", params: [eq.metrics.sharpe?.toFixed(2) ?? "—"] });
  else
    out.push({
      text: "夏普值最高的是 {0}（{1}），等權重 1/N 是 {2}；差距 {3}。只有一段歷史，差距不大時可能只是運氣。",
      params: [NAME[best.key], best.metrics.sharpe?.toFixed(2) ?? "—", eq.metrics.sharpe?.toFixed(2) ?? "—", ((best.metrics.sharpe ?? 0) - (eq.metrics.sharpe ?? 0)).toFixed(2)],
    });
  // 市值權重用的是「現在」的市值：現在最大的公司正是過去漲最多的，等於偷看了答案，對它特別有利
  if (best.key === "market") out.push({ text: "注意：市值權重用的是現在（或 2023 年底）的市值，現在最大的公司正是過去漲最多的（例如 NVDA），等於事先知道誰會贏，這個結果被前視偏誤高估了。", params: [] });
  const m = by.mvo.forecast;
  if (m.n >= 3 && m.predRet !== null && m.realRet !== null && m.retMae !== null && m.volMae !== null) {
    out.push({
      text: "MVO 每次預測的年化報酬平均 {0}，之後 12 個月實際平均 {1}；單次預測平均差 {2} 個百分點，預測和實際的相關係數 {3}。",
      params: [pct(m.predRet), pct(m.realRet), pp(m.retMae), m.retCorr === null ? "—" : m.retCorr.toFixed(2)],
    });
    out.push({
      text: m.volMae < m.retMae ? "風險（波動）就準得多：預測平均差 {0} 個百分點，比報酬的 {1} 小很多。機器人「算風險」比「算報酬」可靠。" : "風險（波動）的預測平均差 {0} 個百分點，報酬是 {1} 個百分點。",
      params: [pp(m.volMae), pp(m.retMae)],
    });
  }
  const a = r.assetRankCorr;
  if (a.hist !== null)
    out.push({
      text:
        a.hist < 0.2
          ? "資產層級：「過去報酬高的，下一年還是高」的排名相關係數平均只有 {0}（0 = 和亂猜一樣、1 = 完全猜中）；BL 後驗是 {1}。"
          : "資產層級：「過去報酬高的，下一年還是高」的排名相關係數平均 {0}（0 = 和亂猜一樣、1 = 完全猜中），BL 後驗是 {1}，看起來有延續性；但觀察清單是現在挑的（存活者偏誤），這個數字會偏高，而且排名猜對不代表報酬的數字算得準。",
      params: [a.hist.toFixed(2), a.bl === null ? "—" : a.bl.toFixed(2)],
    });
  return out;
}

/** 夏普值差距在這個範圍內就算「差不多」，選最簡單、不用預測的等權重 */
export const WF_TIE_SHARPE = 0.1;

export interface WfAdvice {
  /** 建議當目標配置的方法（市值權重的回測有前視偏誤，不列入建議） */
  pick: Exclude<WfKey, "market">;
  reason: { text: string; params: (string | number)[] };
  /** 建議方法在回測中的：預測報酬平均誤差、波動平均誤差、最大回撤（小數） */
  retErr: number | null;
  volErr: number | null;
  mdd: number;
}

/**
 * 把回測變成「接下來要怎麼做」：
 *   ① 目標配置用哪一種：BL、MVO、等權重裡樣本外夏普值最高的；等權重只差 0.1 以內 → 選等權重（不用估計、不會被預測誤差拖累）
 *   ② 這個方法的預期報酬過去平均差多少（決定預期報酬能不能當真）
 *   ③ 這個方法過去最大跌多少（決定承不承受得了）
 */
export function wfAdvice(r: WfResult): WfAdvice {
  const by = Object.fromEntries(r.strategies.map((s) => [s.key, s])) as Record<WfKey, WfStrategy>;
  const sh = (k: WfKey) => by[k].metrics.sharpe ?? -Infinity;
  const NAME = { bl: "Black–Litterman", mvo: "MVO", equal: "等權重 1/N" } as const;
  const best = (["bl", "mvo", "equal"] as const).reduce((a, b) => (sh(b) > sh(a) ? b : a));
  let pick: WfAdvice["pick"] = best;
  let reason: WfAdvice["reason"];
  if (best !== "equal" && sh("equal") >= sh(best) - WF_TIE_SHARPE) {
    pick = "equal";
    reason = {
      text: "回測中 {0} 的夏普值（{1}）只比等權重（{2}）高一點點，差距可能只是運氣；等權重不用預測報酬，不會被預測誤差拖累，所以建議用等權重。",
      params: [NAME[best], sh(best).toFixed(2), sh("equal").toFixed(2)],
    };
  } else if (best === "equal") {
    reason = { text: "回測中等權重的夏普值（{0}）比 BL 和 MVO 都好：機器人的預測沒有幫上忙，最簡單的分散反而最好。", params: [sh("equal").toFixed(2)] };
  } else {
    reason = {
      text: "回測中 {0} 的夏普值（{1}）明顯比等權重（{2}）好，而且是每一季只用當時資料算出來的，可以當目標配置的起點。",
      params: [NAME[best], sh(best).toFixed(2), sh("equal").toFixed(2)],
    };
  }
  const s = by[pick];
  return { pick, reason, retErr: s.forecast.retMae, volErr: s.forecast.volMae, mdd: s.metrics.mdd };
}
