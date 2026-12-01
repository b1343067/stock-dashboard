// 資產配置計算：和原本 Python 版（managemoney. 的 api/index.py）比對
// 比對基準由 scripts/robo_reference.py 產生（直接載入原本的 Python 程式、用同一段價格資料跑）。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { eigenvaluesSym, inverse, matMul } from "./linalg";
import { alignCloses, allocationInsights, blackLitterman, capFor, runAllocation, efficientFrontier, estimate, marketWeights, meanVarianceOpt, projectSimplex, sanitizeViews, summarize, type View } from "./robo";

interface Ref {
  tickers: string[];
  rf: number;
  marketCap: Record<string, number>;
  dates: string[];
  closes: Record<string, number[]>;
  annRet: number[];
  annCov: number[];
  wMkt: number[];
  mvo: Record<string, number[]>;
  mvoFrontier: number[][];
  bl: Record<string, { views: View[]; pi: number[]; muBl: number[]; covBl: number[]; omega: number[]; wBl: Record<string, number[]>; frontier: number[][] }>;
}
const ref = JSON.parse(readFileSync("src/lib/__fixtures__/robo-reference.json", "utf8")) as Ref;
const closes = ref.tickers.map((t) => ref.closes[t]);
const { annRet, annCov } = estimate(closes);
const wMkt = marketWeights(ref.tickers, ref.marketCap);

/** 兩個數字陣列逐一比較，誤差在 tol 以內 */
function near(a: number[], b: number[], tol: number) {
  expect(a).toHaveLength(b.length);
  a.forEach((x, i) => expect(Math.abs(x - b[i]), `第 ${i} 個：${x} vs ${b[i]}`).toBeLessThan(tol));
}

describe("小工具", () => {
  it("反矩陣、特徵值", () => {
    const m = [
      [4, 1, 0.5],
      [1, 3, 0.2],
      [0.5, 0.2, 2],
    ];
    const id = matMul(m, inverse(m));
    id.forEach((row, i) => row.forEach((x, j) => expect(x).toBeCloseTo(i === j ? 1 : 0, 12)));
    const ev = eigenvaluesSym(m);
    // 特徵值的和 = 對角線的和、乘積 = 行列式
    expect(ev.reduce((a, b) => a + b, 0)).toBeCloseTo(9, 12);
    expect(ev.reduce((a, b) => a * b, 1)).toBeCloseTo(4 * (3 * 2 - 0.04) - 1 * (2 - 0.1) + 0.5 * (0.2 - 1.5), 10);
  });
  it("投影到單純形：非負、總和 1；本來就在上面的點不動", () => {
    const p = projectSimplex([0.5, -0.2, 0.9, 0.1]);
    expect(p.every((x) => x >= 0)).toBe(true);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    near(projectSimplex([0.2, 0.3, 0.5]), [0.2, 0.3, 0.5], 1e-15);
  });
  it("對齊價格：缺的日子沿用前一天，最前面不齊的日子丟掉", () => {
    const r = alignCloses([
      { symbol: "A", time: ["d1", "d2", "d3", "d4"], close: [1, 2, null, 4] },
      { symbol: "B", time: ["d2", "d4"], close: [10, 40] },
    ]);
    expect(r.dates).toEqual(["d2", "d3", "d4"]);
    expect(r.closes).toEqual([
      [2, 2, 4],
      [10, 10, 40],
    ]);
    expect(alignCloses([{ symbol: "A", time: ["a", "b", "c"], close: [1, 2, 3] }], 2).dates).toEqual(["b", "c"]);
  });
});

describe("和 Python 版比對", () => {
  it(`估計：年化報酬與共變異數（${ref.dates[0]} ～ ${ref.dates.at(-1)}，${ref.dates.length} 天）`, () => {
    near(annRet, ref.annRet, 1e-12);
    near(annCov.flat(), ref.annCov, 1e-12);
    near(wMkt, ref.wMkt, 1e-15);
  });

  for (const name of ["default", "none", "absOnly"]) {
    it(`Black–Litterman（觀點：${name}）：Π、後驗報酬、後驗共變異數一致到 1e-9，Ω 到小數 6 位`, () => {
      const r = ref.bl[name];
      const bl = blackLitterman(annCov, wMkt, r.views, ref.tickers, ref.rf);
      near(bl.pi, r.pi, 1e-12);
      near(bl.muBl, r.muBl, 1e-9);
      near(bl.covBl.flat(), r.covBl, 1e-9);
      // 原本的 Python 只輸出四捨五入到小數 6 位的 Ω（表格用的字串），所以容許 5e-7
      near(
        bl.used.map((u) => u.omega),
        r.omega,
        5e-7,
      );
    });
    it(`BL 最適權重（觀點：${name}，λ = 2／5／10）誤差 < 0.01 個百分點；效率前緣一致`, () => {
      const r = ref.bl[name];
      const bl = blackLitterman(annCov, wMkt, r.views, ref.tickers, ref.rf);
      for (const lam of ["2.0", "5.0", "10.0"]) near(meanVarianceOpt(bl.muBl, bl.covBl, Number(lam)), r.wBl[lam], 1e-4);
      near(efficientFrontier(bl.muBl, bl.covBl).flat(), r.frontier.flat(), 1e-6);
    });
  }

  it("MVO（歷史報酬）權重與效率前緣", () => {
    const mu = annRet.map((x) => x - ref.rf);
    for (const lam of ["2.0", "5.0", "10.0"]) near(meanVarianceOpt(mu, annCov, Number(lam)), ref.mvo[lam], 1e-4);
    near(efficientFrontier(mu, annCov).flat(), ref.mvoFrontier.flat(), 1e-6);
  });
});

describe("其他", () => {
  it("越保守（λ 越大）組合波動越小", () => {
    const mu = annRet.map((x) => x - ref.rf);
    const vol = (lam: number) => summarize(meanVarianceOpt(mu, annCov, lam), mu, annCov, wMkt, ref.tickers, ref.rf).vol;
    expect(vol(10)).toBeLessThanOrEqual(vol(5) + 1e-9);
    expect(vol(5)).toBeLessThanOrEqual(vol(2) + 1e-9);
  });
  it("組合摘要：有效資產數、與市值權重的偏離", () => {
    const s = summarize(wMkt, annRet, annCov, wMkt, ref.tickers, 0);
    expect(s.deviation).toBe(0);
    expect(s.effective).toBeCloseTo(1 / wMkt.reduce((a, b) => a + b * b, 0), 12);
    expect(s.maxTicker).toBe("NVDA");
  });
  it("觀點檢查：最多 3 個、不認得的資產換成預設、信心限制在 1～100", () => {
    const v = sanitizeViews(
      [
        { on: true, type: "abs", a: "ZZZ", b: "VOO", q: 10, c: 500 },
        { on: true, type: "rel", a: "QQQ", b: "TLT", q: "x", c: 0 },
        {},
        { on: true },
      ],
      ref.tickers,
    );
    expect(v).toHaveLength(3);
    expect(v[0].a).toBe("QQQ");
    expect(v[0].c).toBe(100);
    expect(v[1].q).toBe(20);
    expect(v[1].c).toBe(1);
    expect(sanitizeViews("壞掉", ref.tickers)).toHaveLength(3);
  });
  it("沒有觀點 → 後驗 = 先驗", () => {
    const bl = blackLitterman(annCov, wMkt, [], ref.tickers, ref.rf);
    expect(bl.muBl).toEqual(bl.pi);
  });
});

describe("runAllocation（整個流程）", () => {
  const series = ref.tickers.map((t) => ({ symbol: t, time: ref.dates, close: ref.closes[t] }));
  it("和逐步計算的結果一樣，並且產生白話重點", () => {
    const r = runAllocation({ series, caps: ref.marketCap, views: ref.bl.default.views, lambda: 5, rf: ref.rf, days: 1260 })!;
    expect(r.nDays).toBe(ref.dates.length);
    near(r.wBl, ref.bl.default.wBl["5.0"], 1e-4);
    near(r.wMvo, ref.mvo["5.0"], 1e-4);
    expect(r.summary.bl.ret).toBeCloseTo(r.wBl.reduce((s, w, i) => s + w * r.bl.muBl[i], 0) + ref.rf, 12);
    const ins = allocationInsights(r);
    expect(ins).toHaveLength(3);
    expect(ins[2].text).toContain("觀點對後驗報酬影響最大");
  });
  it("資料太少 → null", () => {
    expect(runAllocation({ series: series.map((s) => ({ ...s, time: s.time.slice(0, 30), close: s.close.slice(0, 30) })), caps: {}, views: [], lambda: 5, rf: 0, days: 1260 })).toBeNull();
  });
});

describe("capFor（市值權重用的市值）", () => {
  it("原本 10 檔用常數；使用者填的優先於基本面；台股換美元；ETF 沒填就是缺", () => {
    expect(capFor("VOO", null, { VOO: 1 })).toEqual({ cap: 370, source: "default" });
    expect(capFor("AAPL", { marketCap: 3e12, quoteType: "EQUITY" }, {})).toEqual({ cap: 3000, source: "marketCap" });
    expect(capFor("AAPL", { marketCap: 3e12, quoteType: "EQUITY" }, { AAPL: 10 })).toEqual({ cap: 10, source: "user" });
    expect(capFor("2330.TW", { marketCap: 32e12, quoteType: "EQUITY", currency: "TWD" }, {}, 32).cap).toBeCloseTo(1000, 9);
    expect(capFor("SMH", { marketCap: null, quoteType: "ETF" }, {})).toEqual({ cap: 50, source: "missing" });
  });
  it("最新市值：個股用市值、ETF 用資產規模；原本 10 檔抓不到才用 2023 常數", () => {
    expect(capFor("NVDA", { marketCap: 4e12, quoteType: "EQUITY" }, {}, 32, "latest")).toEqual({ cap: 4000, source: "marketCap" });
    expect(capFor("VOO", { marketCap: null, quoteType: "ETF", totalAssets: 1.7e12 }, {}, 32, "latest")).toEqual({ cap: 1700, source: "totalAssets" });
    expect(capFor("VOO", null, {}, 32, "latest")).toEqual({ cap: 370, source: "default" });
    expect(capFor("0050.TW", { quoteType: "ETF", totalAssets: 3.2e12, currency: "TWD" }, {}, 32, "latest").cap).toBeCloseTo(100, 9);
    expect(capFor("SMH", { quoteType: "ETF", totalAssets: 3e10 }, { SMH: 5 }, 32, "latest")).toEqual({ cap: 5, source: "user" });
    // 2023（比對用）：ETF 資產規模不用，維持原本行為
    expect(capFor("SMH", { quoteType: "ETF", totalAssets: 3e10 }, {})).toEqual({ cap: 50, source: "missing" });
  });
});

describe("白話重點有英文", () => {
  it("allocationInsights 的每一句都查得到", async () => {
    const { EN } = await import("./i18n-en");
    const series = ref.tickers.map((t) => ({ symbol: t, time: ref.dates, close: ref.closes[t] }));
    const texts = [ref.bl.default.views, []].flatMap((views) => allocationInsights(runAllocation({ series, caps: ref.marketCap, views, lambda: 5, rf: ref.rf, days: 1260 })!).map((x) => x.text));
    expect(texts.filter((s) => !(s in EN))).toEqual([]);
  });
});
