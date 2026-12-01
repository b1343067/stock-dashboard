// 資產配置的計算（從 managemoney. 的 Python 版搬過來；測試在 robo.test.ts，和原本的 Python 結果比對）
//
// 流程：每日收盤價 → 年化報酬與共變異數（估計期）→
//   ① MVO：直接用歷史平均報酬做均值－變異數最佳化（容易集中在少數資產）
//   ② Black–Litterman：以「市值權重＝市場共識」反推均衡報酬 Π = δΣw_mkt，
//      再加上投資人觀點（P、Q、信心）用貝氏方法調整成後驗報酬 μ_BL，最後一樣做最佳化
// 最佳化都是「只做多、全部投入」：max wᵀμ − (λ/2) wᵀΣw，w ≥ 0、Σw = 1。λ 由風險屬性決定（riskProfile.ts）。
// 所有報酬都是「超額報酬」（扣掉無風險利率），顯示時再加回來。

import { add, inverse, matMul, matVec, maxEigenSym, quadForm, scale, transpose, type Matrix } from "./linalg";

/** 原本的 10 檔資產 */
export const DEFAULT_TICKERS = ["VOO", "QQQ", "BRK-B", "JPM", "NVDA", "PG", "VNQ", "TLT", "VWO", "GLD"];
/** 市值／ETF 資產規模（十億美元，2023 年底約略值，和原本 Python 版相同） */
export const MARKET_CAP: Record<string, number> = { VOO: 370, QQQ: 250, "BRK-B": 780, JPM: 490, NVDA: 1220, PG: 345, VNQ: 33, TLT: 50, VWO: 80, GLD: 57 };
export const MARKET_CAP_DATE = "2023-12";
export const TAU = 0.05;
export const DELTA = 2.5;
/** 最多可以加到幾檔資產（共變異數矩陣太大時估計誤差會很大） */
export const MAX_ASSETS = 15;

// ---------------------------------------------------------------------------
// 估計：年化報酬、共變異數
// ---------------------------------------------------------------------------

export interface PriceSeries {
  symbol: string;
  time: string[];
  close: (number | null)[];
}

/**
 * 把各檔的收盤價對齊到同一組日期（和原本 pandas 的 concat → ffill → dropna 一樣）：
 * 某檔某天沒有價格就沿用前一天；最前面還沒有價格的日子整列丟掉。days = 只留最後幾天。
 */
export function alignCloses(series: PriceSeries[], days?: number): { dates: string[]; closes: number[][] } {
  const all = [...new Set(series.flatMap((s) => s.time))].sort();
  const cols = series.map((s) => {
    const map = new Map<string, number>();
    s.time.forEach((t, i) => {
      const v = s.close[i];
      if (v !== null && Number.isFinite(v) && v > 0) map.set(t, v);
    });
    let last: number | null = null;
    return all.map((d) => {
      const v = map.get(d);
      if (v !== undefined) last = v;
      return last;
    });
  });
  const keep = all.map((_, i) => cols.every((c) => c[i] !== null));
  let dates = all.filter((_, i) => keep[i]);
  let closes = cols.map((c) => c.filter((_, i) => keep[i]) as number[]);
  if (days && dates.length > days) {
    dates = dates.slice(-days);
    closes = closes.map((c) => c.slice(-days));
  }
  return { dates, closes };
}

/** 年化平均報酬（日報酬平均 × 252）與年化共變異數（樣本共變異數 × 252，和 pandas 的 cov 一樣除以 n−1） */
export function estimate(closes: number[][]): { annRet: number[]; annCov: Matrix } {
  const rets = closes.map((c) => c.slice(1).map((v, i) => v / c[i] - 1));
  const n = rets[0]?.length ?? 0;
  const mean = rets.map((r) => r.reduce((a, b) => a + b, 0) / n);
  const annCov = rets.map((ri, i) =>
    rets.map((rj, j) => {
      let s = 0;
      for (let k = 0; k < n; k++) s += (ri[k] - mean[i]) * (rj[k] - mean[j]);
      return (s / (n - 1)) * 252;
    }),
  );
  return { annRet: mean.map((m) => m * 252), annCov };
}

/** 市值權重；沒有市值的資產用 caps 參數補（例如使用者填的 ETF 規模） */
export function marketWeights(tickers: string[], caps: Record<string, number> = MARKET_CAP): number[] {
  const c = tickers.map((t) => (caps[t] > 0 ? caps[t] : 1));
  const s = c.reduce((a, b) => a + b, 0);
  return c.map((x) => x / s);
}

// ---------------------------------------------------------------------------
// Black–Litterman
// ---------------------------------------------------------------------------

export interface View {
  on: boolean;
  /** abs = 「A 的年化報酬為 Q%」；rel = 「A 的年化報酬比 B 高 Q%」 */
  type: "abs" | "rel";
  a: string;
  b: string;
  /** 預期報酬或差距（%） */
  q: number;
  /** 信心水準（1～100 %） */
  c: number;
}

export const DEFAULT_VIEWS: View[] = [
  { on: true, type: "rel", a: "QQQ", b: "TLT", q: 6, c: 60 },
  { on: true, type: "abs", a: "NVDA", b: "VOO", q: 20, c: 40 },
  { on: true, type: "rel", a: "GLD", b: "VWO", q: 3, c: 50 },
];

/** localStorage 讀回來的觀點要檢查：最多 3 個，資產必須在清單裡，數字要合理 */
export function sanitizeViews(raw: unknown, tickers: string[]): View[] {
  if (!Array.isArray(raw)) return DEFAULT_VIEWS.map((v) => ({ ...v }));
  return raw.slice(0, 3).map((x, i) => {
    const d = DEFAULT_VIEWS[i] ?? DEFAULT_VIEWS[0];
    const o = (x ?? {}) as Partial<View>;
    const num = (v: unknown, def: number) => (typeof v === "number" && Number.isFinite(v) ? v : def);
    return {
      on: o.on === true,
      type: o.type === "rel" ? "rel" : "abs",
      a: typeof o.a === "string" && tickers.includes(o.a) ? o.a : tickers.includes(d.a) ? d.a : tickers[0],
      b: typeof o.b === "string" && tickers.includes(o.b) ? o.b : tickers.includes(d.b) ? d.b : tickers[Math.min(1, tickers.length - 1)],
      q: Math.min(Math.max(num(o.q, d.q), -100), 200),
      c: Math.min(Math.max(num(o.c, d.c), 1), 100),
    };
  });
}

export interface BlResult {
  /** 均衡先驗超額報酬 Π */
  pi: number[];
  /** 後驗超額報酬 μ_BL */
  muBl: number[];
  /** 後驗共變異數 Σ_BL = Σ + M */
  covBl: Matrix;
  /** 實際用到的觀點（略過關閉的、A = B 的相對觀點） */
  used: { view: View; omega: number }[];
}

export function blackLitterman(cov: Matrix, wMkt: number[], views: View[], tickers: string[], rf: number, delta = DELTA, tau = TAU): BlResult {
  const n = tickers.length;
  const idx = new Map(tickers.map((t, i) => [t, i]));
  const pi = matVec(cov, wMkt).map((x) => x * delta);
  const P: number[][] = [];
  const Q: number[] = [];
  const conf: number[] = [];
  const kept: View[] = [];
  for (const v of views) {
    if (!v.on || !idx.has(v.a)) continue;
    const row = new Array(n).fill(0);
    if (v.type === "abs") {
      row[idx.get(v.a)!] = 1;
      Q.push(v.q / 100 - rf); // 絕對觀點是「總報酬」，要扣掉無風險利率變成超額報酬
    } else {
      if (v.a === v.b || !idx.has(v.b)) continue;
      row[idx.get(v.a)!] = 1;
      row[idx.get(v.b)!] = -1;
      Q.push(v.q / 100);
    }
    P.push(row);
    conf.push(v.c / 100);
    kept.push(v);
  }
  const tauCov = scale(cov, tau);
  if (P.length === 0) return { pi, muBl: [...pi], covBl: add(cov, tauCov), used: [] };

  // 信心越高 → Ω 越小 → 後驗越貼近觀點
  const omega = P.map((row, k) => {
    const c = Math.min(Math.max(conf[k], 0.01), 0.999);
    return Math.max(((1 - c) / c) * quadForm(row, tauCov), 1e-10);
  });
  const invTauCov = inverse(tauCov);
  const Pt = transpose(P);
  const PtOinv = Pt.map((r) => r.map((x, k) => x / omega[k]));
  const M = inverse(add(invTauCov, matMul(PtOinv, P)));
  const rhs = matVec(invTauCov, pi).map((x, i) => x + PtOinv[i].reduce((s, y, k) => s + y * Q[k], 0));
  return { pi, muBl: matVec(M, rhs), covBl: add(cov, M), used: kept.map((view, k) => ({ view, omega: omega[k] })) };
}

// ---------------------------------------------------------------------------
// 最佳化（投影梯度法，和原本 Python 版同樣的步驟，結果才會一致）
// ---------------------------------------------------------------------------

/** 投影到 { w ≥ 0, Σw = 1 } */
export function projectSimplex(v: number[]): number[] {
  const u = [...v].sort((a, b) => b - a);
  let css = 0;
  let rho = 0;
  let cssRho = 0;
  u.forEach((x, i) => {
    css += x;
    if (x * (i + 1) > css - 1) {
      rho = i;
      cssRho = css;
    }
  });
  const theta = (cssRho - 1) / (rho + 1);
  return v.map((x) => Math.max(x - theta, 0));
}

/** max wᵀμ − (λ/2) wᵀΣw，只做多、全部投入 */
export function meanVarianceOpt(mu: number[], cov: Matrix, lam: number, iters = 4000, w0?: number[]): number[] {
  const n = mu.length;
  let w = w0 ? [...w0] : new Array(n).fill(1 / n);
  const step = 1 / (lam * maxEigenSym(cov) + 1e-12);
  for (let it = 0; it < iters; it++) {
    const g = matVec(cov, w);
    const next = projectSimplex(w.map((x, i) => x + step * (mu[i] - lam * g[i])));
    let diff = 0;
    for (let i = 0; i < n; i++) diff = Math.max(diff, Math.abs(next[i] - w[i]));
    w = next;
    if (diff < 1e-9) break;
  }
  w = w.map((x) => (x < 1e-6 ? 0 : x));
  const s = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / s);
}

/** 效率前緣：λ 從保守（200）到積極（0.2）取 25 點，前一點的解當起點（暖啟動）；回傳 [波動, 超額報酬] 由低波動到高 */
export function efficientFrontier(mu: number[], cov: Matrix, nPoints = 25): [number, number][] {
  const pts: [number, number][] = [];
  let w: number[] | undefined;
  for (let k = 0; k < nPoints; k++) {
    const lam = 10 ** (2.3 + ((-0.7 - 2.3) * k) / (nPoints - 1));
    w = meanVarianceOpt(mu, cov, lam, 2000, w);
    pts.push([Math.sqrt(quadForm(w, cov)), w.reduce((s, x, i) => s + x * mu[i], 0)]);
  }
  return pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

// ---------------------------------------------------------------------------
// 組合摘要（配置差異表）
// ---------------------------------------------------------------------------

export interface PortfolioSummary {
  /** 預期報酬（總報酬，已加回無風險利率）、波動、夏普值 */
  ret: number;
  vol: number;
  sharpe: number | null;
  /** 最大單一權重與資產 */
  maxW: number;
  maxTicker: string;
  /** 權重 > 1% 的資產數、有效資產數 1/HHI */
  held: number;
  effective: number;
  /** 與市值權重的偏離（Σ|w − w_mkt| / 2） */
  deviation: number;
}

export function summarize(w: number[], mu: number[], cov: Matrix, wMkt: number[], tickers: string[], rf: number): PortfolioSummary {
  const ex = w.reduce((s, x, i) => s + x * mu[i], 0);
  const vol = Math.sqrt(Math.max(quadForm(w, cov), 0));
  const maxW = Math.max(...w);
  return {
    ret: ex + rf,
    vol,
    sharpe: vol > 0 ? ex / vol : null,
    maxW,
    maxTicker: tickers[w.indexOf(maxW)],
    held: w.filter((x) => x > 0.01).length,
    effective: 1 / w.reduce((s, x) => s + x * x, 0),
    deviation: w.reduce((s, x, i) => s + Math.abs(x - wMkt[i]), 0) / 2,
  };
}

// ---------------------------------------------------------------------------
// 整個配置流程（頁面呼叫這一個；測試在 robo.test.ts）
// ---------------------------------------------------------------------------

export interface AllocationInput {
  series: PriceSeries[];
  /** 市值（十億美元）：原本 10 檔用 MARKET_CAP，其他資產由頁面補（個股用基本面市值、ETF 由使用者填） */
  caps: Record<string, number>;
  views: View[];
  lambda: number;
  rf: number;
  /** 估計期：最近幾個交易日（3 年 = 756、5 年 = 1260） */
  days: number;
}

export interface AllocationResult {
  tickers: string[];
  from: string;
  to: string;
  nDays: number;
  annRet: number[];
  annCov: Matrix;
  wMkt: number[];
  bl: BlResult;
  wMvo: number[];
  wBl: number[];
  frontierMvo: [number, number][];
  frontierBl: [number, number][];
  summary: { market: PortfolioSummary; mvo: PortfolioSummary; bl: PortfolioSummary };
}

/** 資料不夠（少於 60 個共同交易日）→ null */
export function runAllocation(inp: AllocationInput): AllocationResult | null {
  const tickers = inp.series.map((s) => s.symbol);
  const { dates, closes } = alignCloses(inp.series, inp.days);
  if (tickers.length < 2 || dates.length < 60) return null;
  const { annRet, annCov } = estimate(closes);
  const wMkt = marketWeights(tickers, inp.caps);
  const bl = blackLitterman(annCov, wMkt, inp.views, tickers, inp.rf);
  const muEx = annRet.map((x) => x - inp.rf);
  const wMvo = meanVarianceOpt(muEx, annCov, inp.lambda);
  const wBl = meanVarianceOpt(bl.muBl, bl.covBl, inp.lambda);
  return {
    tickers,
    from: dates[0],
    to: dates[dates.length - 1],
    nDays: dates.length,
    annRet,
    annCov,
    wMkt,
    bl,
    wMvo,
    wBl,
    frontierMvo: efficientFrontier(muEx, annCov),
    frontierBl: efficientFrontier(bl.muBl, bl.covBl),
    summary: {
      market: summarize(wMkt, bl.pi, annCov, wMkt, tickers, inp.rf),
      mvo: summarize(wMvo, muEx, annCov, wMkt, tickers, inp.rf),
      bl: summarize(wBl, bl.muBl, bl.covBl, wMkt, tickers, inp.rf),
    },
  };
}

/** 白話重點（中文原文＋參數，顯示時 t()）：和原本 Python 版的「配置差異摘要」同樣的內容，由數字產生 */
export function allocationInsights(r: AllocationResult): { text: string; params: (string | number)[] }[] {
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const out = [
    {
      text: "MVO 直接使用歷史平均報酬，最大權重集中在 {0}（{1}），有效資產數只有 {2} 檔：MVO 對報酬的估計誤差非常敏感，容易產生極端配置。",
      params: [r.summary.mvo.maxTicker, pct(r.summary.mvo.maxW), r.summary.mvo.effective.toFixed(1)],
    },
    {
      text: "Black–Litterman 以市場均衡為基礎，只在有觀點的資產上偏離：有效資產數 {0} 檔，與市值權重的偏離 {1}（MVO 為 {2}），配置比較分散。",
      params: [r.summary.bl.effective.toFixed(1), pct(r.summary.bl.deviation), pct(r.summary.mvo.deviation)],
    },
  ];
  if (r.bl.used.length > 0) {
    const moved = r.tickers
      .map((t, i) => ({ t, d: r.bl.muBl[i] - r.bl.pi[i] }))
      .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
      .slice(0, 3)
      .map((x) => `${x.t}（${x.d >= 0 ? "+" : ""}${(x.d * 100).toFixed(2)}%）`)
      .join("、");
    out.push({ text: "觀點對後驗報酬影響最大的資產：{0}。信心水準越高，後驗報酬越往觀點移動。", params: [moved] });
  } else {
    out.push({ text: "沒有啟用任何觀點：後驗報酬等於均衡報酬，最適配置會接近市值權重（再依風險屬性調整）。", params: [] });
  }
  return out;
}

/** 市值來源：latest = 最新的市值／ETF 資產規模（預設）；2023 = 原本 10 檔用 2023 年底的常數（和 Python 版一致，比對用） */
export type CapSource = "latest" | "2023";

/**
 * 某檔資產用來算市值權重的「市值」（十億美元）：
 *   capSource = "2023"：原本 10 檔 → 固定常數（2023 年底，和 Python 版一致）
 *   使用者填過 → 用使用者填的
 *   個股 → 基本面資料的最新市值；ETF → 最新資產規模（totalAssets）（台股是台幣，用最新匯率換成美元）
 *   capSource = "latest" 但抓不到最新資料的原本 10 檔 → 退回 2023 常數
 *   都沒有 → 缺（先用 50 計算，畫面提醒使用者填）
 */
export function capFor(
  symbol: string,
  info: { marketCap?: number | null; quoteType?: string | null; currency?: string; totalAssets?: number | null } | null,
  userCaps: Record<string, number>,
  usdTwd?: number,
  capSource: CapSource = "2023",
): { cap: number; source: "default" | "user" | "marketCap" | "totalAssets" | "missing" } {
  if (capSource === "2023" && MARKET_CAP[symbol]) return { cap: MARKET_CAP[symbol], source: "default" };
  if (userCaps[symbol] > 0) return { cap: userCaps[symbol], source: "user" };
  const toUsd = (v: number) => (info?.currency === "TWD" ? (usdTwd && usdTwd > 0 ? v / usdTwd : null) : v);
  const mc = info?.marketCap;
  if (info?.quoteType !== "ETF" && typeof mc === "number" && mc > 0) {
    const usd = toUsd(mc);
    if (usd) return { cap: usd / 1e9, source: "marketCap" };
  }
  const ta = info?.totalAssets;
  if (capSource === "latest" && typeof ta === "number" && ta > 0) {
    const usd = toUsd(ta);
    if (usd) return { cap: usd / 1e9, source: "totalAssets" };
  }
  if (MARKET_CAP[symbol]) return { cap: MARKET_CAP[symbol], source: "default" };
  return { cap: 50, source: "missing" };
}
