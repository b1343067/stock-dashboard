// 蒙地卡羅目標試算（從 managemoney. 的 monte_carlo_goal 搬過來；測試在 goal.test.ts，和 Python 結果比對）
//
// 問題：「現在有 A 元、每個月投入 c 元，N 年後存到 T 元的機率是多少？要達到 X% 的機率，每月要投入多少？」
// 做法：每個月的報酬用常態分配隨機抽（對數報酬 ~ N((ln(1+μ) − σ²/2)/12, σ²/12)），模擬 5,000 次。
//   終值 FV = A'·G_M + c'·Σ_k G_M / G_k（G = 累積成長倍數；A'、c' 是扣掉換匯成本與手續費後真正投入的錢）
//   FV 對 c' 是線性的 → 每一次模擬都可以直接反推「剛好達標需要的 c'」，再取百分位數
// 亂數用固定種子：同樣的輸入每次結果一樣（和 Python 的亂數不同，所以比對時看機率與金額是否接近，不是逐字相同）。

export interface GoalInput {
  /** 起始金額、每月投入、目標金額（台幣） */
  initial: number;
  monthly: number;
  target: number;
  years: number;
  /** 預期年報酬（例如 0.07）、年化波動（例如 0.15） */
  mu: number;
  sigma: number;
  /** 每月的手續費（台幣）與換匯成本（0.001 = 0.1%） */
  feePerMonth: number;
  fxCost: number;
  /**
   * 匯率風險（選填）：資產配置的報酬是用美元算的（台股也先換成美元），但目標是台幣。
   * 台幣投資人的報酬 ≈ 美元報酬 + 美元兌台幣的變動。fxMu／fxSigma = 美元兌台幣的年化變動與波動，
   * fxRho = 匯率和組合美元報酬的相關係數。都沒填（或 fxSigma = 0 且 fxMu = 0）→ 和原本 Python 版完全一樣。
   */
  fxMu?: number;
  fxSigma?: number;
  fxRho?: number;
  /** 通膨（年，例如 0.02）：目標金額是「今天的錢」，結果都換成今天的購買力；0 = 不考慮 */
  inflation?: number;
  sims?: number;
  seed?: number;
}

export interface GoalResult {
  /** 達成機率（0～1） */
  prob: number;
  months: number;
  /** 每個月資產的第 10／50／90 百分位（台幣），長度 months + 1 */
  p10: number[];
  p50: number[];
  p90: number[];
  /** 累積投入的本金（台幣） */
  principal: number[];
  /** 要有 50／75／90% 的機率達標，每月需要投入多少（台幣） */
  required: { 50: number; 75: number; 90: number };
}

/** 32 位元的小型亂數產生器（mulberry32）：固定種子 → 固定結果 */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 標準常態亂數（Box–Muller，一次產生兩個） */
export function normals(next: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u = 0;
    while (u === 0) u = next();
    const v = next();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}

/** 和 numpy.percentile 預設一樣的線性內插（sorted 要先排序） */
export function percentile(sorted: ArrayLike<number>, p: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const idx = (p / 100) * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(lo + 1, n - 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function monteCarloGoal(inp: GoalInput): GoalResult {
  const sims = inp.sims ?? 5000;
  const M = Math.max(1, Math.round(inp.years * 12));
  const drift = (Math.log1p(inp.mu) - 0.5 * inp.sigma ** 2) / 12;
  const sd = inp.sigma / Math.sqrt(12);
  const z = normals(rng(inp.seed ?? 7));
  // 匯率：月對數變動 ~ N((ln(1+fxMu) − fxσ²/2)/12, fxσ²/12)，和組合報酬的相關係數 ρ
  const fxSigma = inp.fxSigma ?? 0;
  const fxOn = fxSigma > 0 || (inp.fxMu ?? 0) !== 0;
  const fxDrift = (Math.log1p(inp.fxMu ?? 0) - 0.5 * fxSigma ** 2) / 12;
  const fxSd = fxSigma / Math.sqrt(12);
  const rho = Math.max(-1, Math.min(1, inp.fxRho ?? 0));
  const rho2 = Math.sqrt(1 - rho * rho);
  // 通膨：第 k 個月的金額除以 (1 + 通膨)^(k/12) → 今天的購買力
  const infl = inp.inflation ?? 0;
  const deflator = (k: number) => (1 + infl) ** (k / 12);
  const A = inp.initial > 0 ? Math.max(inp.initial * (1 - inp.fxCost) - inp.feePerMonth, 0) : 0;
  const c = inp.monthly > 0 ? Math.max(inp.monthly * (1 - inp.fxCost) - inp.feePerMonth, 0) : 0;

  const paths = Array.from({ length: M + 1 }, () => new Float64Array(sims));
  const fv = new Float64Array(sims);
  const req = new Float64Array(sims);
  let hit = 0;
  for (let s = 0; s < sims; s++) {
    let logG = 0; // ln G_k
    let sumInv = 0; // Σ_k 1 / G_k（k = 0..M−1，G_0 = 1）
    let V = A;
    paths[0][s] = V;
    for (let k = 0; k < M; k++) {
      sumInv += Math.exp(-logG);
      const z1 = z();
      let r = drift + sd * z1;
      // 只有開啟匯率時才多抽一個亂數（關閉時亂數序列和原本一樣，才能和 Python 版比對）
      if (fxOn) r += fxDrift + fxSd * (rho * z1 + rho2 * z());
      logG += r;
      V = (V + c) * Math.exp(r);
      paths[k + 1][s] = V / deflator(k + 1);
    }
    const GM = Math.exp(logG);
    const g1 = GM * sumInv;
    fv[s] = A * GM + c * g1;
    // 目標是今天的錢 → 名目上要達到 T × (1 + 通膨)^年數
    const nominalTarget = inp.target * deflator(M);
    if (fv[s] >= nominalTarget) hit++;
    // 反推：c' = (T − A·G_M) / g1，再加回手續費、除以 (1 − 換匯成本) 就是要投入的錢
    req[s] = ((nominalTarget - A * GM) / g1 + inp.feePerMonth) / (1 - inp.fxCost);
  }
  const p10: number[] = [];
  const p50: number[] = [];
  const p90: number[] = [];
  for (const col of paths) {
    col.sort();
    p10.push(percentile(col, 10));
    p50.push(percentile(col, 50));
    p90.push(percentile(col, 90));
  }
  req.sort();
  return {
    prob: hit / sims,
    months: M,
    p10,
    p50,
    p90,
    // 本金也換成今天的購買力（每月投入固定金額，越後面的錢越「薄」）
    // （第 j 個月月初投入的錢除以 (1 + 通膨)^(j/12)；沒有通膨時 = 起始 + 每月 × k）
    principal: (() => {
      const out = [inp.initial];
      for (let k = 1; k <= M; k++) out.push(out[k - 1] + inp.monthly / deflator(k - 1));
      return out;
    })(),
    required: { 50: Math.max(percentile(req, 50), 0), 75: Math.max(percentile(req, 75), 0), 90: Math.max(percentile(req, 90), 0) },
  };
}

/**
 * 目標配置的預期報酬與波動（三種假設，畫面上讓使用者選）：
 *   bl：Black–Litterman 後驗（含自己的觀點）＋ 無風險利率；波動用後驗共變異數
 *   equilibrium：市場均衡 Π（不含觀點）＋ 無風險利率
 *   historical：歷史平均報酬（近幾年的實際表現，通常最樂觀或最悲觀）
 */
export function assumptions(
  w: number[],
  est: { annRet: number[]; annCov: number[][]; pi: number[]; muBl: number[]; covBl: number[][] },
  rf: number,
): Record<"bl" | "equilibrium" | "historical", { mu: number; sigma: number }> {
  const dot = (a: number[]) => a.reduce((s, x, i) => s + x * w[i], 0);
  const vol = (m: number[][]) => Math.sqrt(Math.max(w.reduce((s, wi, i) => s + wi * m[i].reduce((t, x, j) => t + x * w[j], 0), 0), 0));
  return {
    bl: { mu: dot(est.muBl) + rf, sigma: vol(est.covBl) },
    equilibrium: { mu: dot(est.pi) + rf, sigma: vol(est.annCov) },
    historical: { mu: dot(est.annRet), sigma: vol(est.annCov) },
  };
}

/**
 * 從歷史估計匯率參數（日資料）：美元兌台幣的年化變動 μ、波動 σ，以及和組合美元報酬的相關係數 ρ。
 * portfolio = 組合每日美元報酬（和 dates 對齊）；匯率用同一天的收盤，缺的日子略過。資料少於 60 天 → null。
 */
export function fxStats(fx: { time: string[]; close: number[] }, dates: string[], portfolio: number[]): { mu: number; sigma: number; rho: number; n: number } | null {
  const rate = new Map(fx.time.map((t, i) => [t, fx.close[i]]));
  const a: number[] = [];
  const b: number[] = [];
  for (let i = 1; i < dates.length; i++) {
    const x0 = rate.get(dates[i - 1]);
    const x1 = rate.get(dates[i]);
    if (!(x0 && x1 && x0 > 0 && x1 > 0) || !Number.isFinite(portfolio[i - 1])) continue;
    a.push(Math.log(x1 / x0));
    b.push(portfolio[i - 1]);
  }
  const n = a.length;
  if (n < 60) return null;
  const ma = a.reduce((x, y) => x + y, 0) / n;
  const mb = b.reduce((x, y) => x + y, 0) / n;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  for (let i = 0; i < n; i++) {
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
    sab += (a[i] - ma) * (b[i] - mb);
  }
  const sigma = Math.sqrt((saa / (n - 1)) * 252);
  return { mu: Math.expm1(ma * 252), sigma, rho: saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0, n };
}
