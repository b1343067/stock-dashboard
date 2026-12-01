import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EN } from "./i18n-en";
import { DEFAULT_VIEWS, MARKET_CAP } from "./robo";
import { corr, ranks, walkForward, wfAdvice, wfConclusions, type WfInput } from "./walkForward";

const ref = JSON.parse(readFileSync("src/lib/__fixtures__/robo-reference.json", "utf8")) as { tickers: string[]; dates: string[]; closes: Record<string, number[]>; rf: number };
const series = ref.tickers.map((t) => ({ symbol: t, time: ref.dates, close: ref.closes[t] }));
const base: WfInput = { series, caps: MARKET_CAP, views: DEFAULT_VIEWS, lambda: 5, rf: ref.rf, windowDays: 252, stepDays: 63, horizonDays: 126, costBps: 10 };

describe("滾動回測", () => {
  const r = walkForward(base)!;
  it("從第一個完整估計窗之後開始，每季換一次；四種策略都有樣本外報酬", () => {
    expect(r.from).toBe(ref.dates[251]);
    expect(r.time[0]).toBe(ref.dates[252]);
    expect(r.rebalances).toBe(Math.ceil((500 - 1 - 251) / 63));
    for (const s of r.strategies) expect(s.cum).toHaveLength(r.time.length);
  });

  it("沒有偷看：改掉某天之後的價格，那天以前的報酬與預測完全不變", () => {
    const K = 400;
    const tampered = series.map((s) => ({ ...s, close: s.close.map((v, i) => (i >= K ? v * (1 + 0.05 * Math.cos(i)) : v)) }));
    const r2 = walkForward({ ...base, series: tampered })!;
    const upTo = K - 252 - 1; // time[j] = dates[252 + j]，j < K − 252 的日子只用到 K 以前的價格
    r.strategies.forEach((s, i) => expect(r2.strategies[i].cum.slice(0, upTo)).toEqual(s.cum.slice(0, upTo)));
    expect(r2.strategies[0].cum.at(-1)).not.toBe(r.strategies[0].cum.at(-1));
  });

  it("等權重第一天的報酬 = 各資產報酬平均 − 交易成本（第一次買進，週轉率 1）", () => {
    const t = 251;
    const avg = ref.tickers.reduce((s, k) => s + ref.closes[k][t + 1] / ref.closes[k][t], 0) / ref.tickers.length;
    const eq = r.strategies.find((s) => s.key === "equal")!;
    expect(eq.cum[0] / 100).toBeCloseTo(avg * (1 - 0.001) - 1, 12);
  });

  it("交易成本越高，結果越差；MVO 的週轉率高於等權重", () => {
    const r0 = walkForward({ ...base, costBps: 0 })!;
    const r50 = walkForward({ ...base, costBps: 50 })!;
    const last = (x: typeof r, k: string) => x.strategies.find((s) => s.key === k)!.cum.at(-1)!;
    expect(last(r50, "mvo")).toBeLessThan(last(r0, "mvo"));
    const to = (k: string) => r.strategies.find((s) => s.key === k)!.avgTurnover;
    expect(to("mvo")).toBeGreaterThan(to("equal"));
  });

  it("預測比對只算有完整預測期的決策日", () => {
    const n = r.strategies[0].forecast.n;
    let expected = 0;
    for (let t = 251; t < 499; t += 63) if (t + 126 <= 499) expected++;
    expect(n).toBe(expected);
    expect(r.assetRankCorr.n).toBe(expected);
  });

  it("資料太短 → null", () => {
    expect(walkForward({ ...base, windowDays: 480 })).toBeNull();
  });

  it("結論都有英文翻譯", () => {
    for (const c of wfConclusions(r)) expect(EN[c.text], c.text).toBeTruthy();
  });
});

describe("排名與相關", () => {
  it("同分取平均名次；完全相同 → 1、完全相反 → −1", () => {
    expect(ranks([10, 30, 20, 20])).toEqual([0, 3, 1.5, 1.5]);
    expect(corr([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 12);
    expect(corr([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1, 12);
    expect(corr([1, 2], [1, 2])).toBeNull();
  });
});

describe("回測 → 建議", () => {
  const fake = (sharpes: Record<string, number>) =>
    ({
      strategies: (["bl", "mvo", "market", "equal"] as const).map((key) => ({
        key,
        metrics: { sharpe: sharpes[key], mdd: -0.3 },
        forecast: { retMae: 0.2, volMae: 0.04 },
      })),
    }) as unknown as Parameters<typeof wfAdvice>[0];
  it("BL 明顯比等權重好 → 建議 BL", () => {
    expect(wfAdvice(fake({ bl: 1.2, mvo: 0.8, market: 1.5, equal: 0.8 })).pick).toBe("bl");
  });
  it("差不多（0.1 以內）→ 選等權重；市值權重再好也不列入建議（前視偏誤）", () => {
    const a = wfAdvice(fake({ bl: 0.85, mvo: 0.6, market: 2, equal: 0.8 }));
    expect(a.pick).toBe("equal");
    expect(a.reason.params[0]).toBe("Black–Litterman");
  });
  it("等權重本來就最好 → 等權重；回傳誤差與最大回撤", () => {
    const a = wfAdvice(fake({ bl: 0.5, mvo: 0.4, market: 0.6, equal: 0.9 }));
    expect(a).toMatchObject({ pick: "equal", retErr: 0.2, volErr: 0.04, mdd: -0.3 });
  });
  it("建議文字都有英文", () => {
    for (const sh of [{ bl: 1.2, mvo: 0.8, market: 1, equal: 0.8 }, { bl: 0.85, mvo: 0.6, market: 1, equal: 0.8 }, { bl: 0.5, mvo: 0.4, market: 1, equal: 0.9 }])
      expect(EN[wfAdvice(fake(sh)).reason.text]).toBeTruthy();
  });
});
