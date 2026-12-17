import { describe, expect, it } from "vitest";
import { boardCount, fundamentalBoard } from "./fundBoard";
import { DEFAULT_FUNDAMENTAL } from "./notify";
import type { ScreenerData, ScreenerTicker } from "./screener";

// 只需要基本面欄位；K 線用不到，用最少的假資料
function tk(symbol: string, extra: Partial<ScreenerTicker> = {}): ScreenerTicker {
  return { symbol, name: symbol, category: "科技", currency: "USD", lastDate: "2026-01-05", lastClose: 100, changePct: 0, ...extra } as ScreenerTicker;
}
const fund = (f: Record<string, unknown>) => ({ pe: null, forwardPe: null, pb: null, dividendYield: null, high52w: null, low52w: null, ...f });

const data: ScreenerData = {
  generatedAt: "",
  bars: 30,
  tickers: [
    tk("HIGH", { fundamentals: fund({ high52w: 111, high52wPrev: 105 }) }),
    tk("LOW", { fundamentals: fund({ low52w: 79, low52wPrev: 85 }) }),
    tk("FLAT", { fundamentals: fund({ high52w: 120, high52wPrev: 120, low52w: 80, low52wPrev: 80 }) }),
    tk("Y5", { fundamentals: fund({ dividendYield: 5.1 }) }),
    tk("Y4", { fundamentals: fund({ dividendYield: 4.2 }) }),
    tk("Y3", { fundamentals: fund({ dividendYield: 3.9 }) }),
    tk("PE12", { fundamentals: fund({ pe: 12, quoteType: "EQUITY" }) }),
    tk("PE9", { fundamentals: fund({ pe: 9, quoteType: "EQUITY" }) }),
    tk("ETFPE", { fundamentals: fund({ pe: 4.5, quoteType: "ETF" }) }),
    tk("NEGPE", { fundamentals: fund({ pe: -3, quoteType: "EQUITY" }) }),
    tk("EXD", { fundamentals: fund({ exDividendDate: "2026-01-09", lastDividendValue: 0.51 }) }),
    tk("EXDFAR", { fundamentals: fund({ exDividendDate: "2026-02-01" }) }),
    tk("EXDPAST", { fundamentals: fund({ exDividendDate: "2026-01-02" }) }),
    tk("PAID", { lastDividend: { date: "2026-01-02", amount: 1.2 }, lastSplit: { date: "2025-06-10", ratio: 10 } }),
    tk("SPLIT", { lastSplit: { date: "2026-01-05", ratio: 4 } }),
  ],
};

describe("今日總覽 💎 基本面", () => {
  it("列出「目前」符合的全部股票（不像 Discord 只列剛越過的）", () => {
    const b = fundamentalBoard(data, DEFAULT_FUNDAMENTAL, "2026-01-06");
    expect(b.newHigh.map((x) => x.symbol)).toEqual(["HIGH"]);
    expect(b.newLow.map((x) => x.symbol)).toEqual(["LOW"]);
    expect(b.highYield.map((x) => x.symbol)).toEqual(["Y5", "Y4"]); // 高到低，3.9% 不到 4%
    expect(b.lowPe.map((x) => x.symbol)).toEqual(["PE9", "PE12"]); // 低到高；ETF、負本益比不算
    expect(b.exDivSoon).toMatchObject([{ date: "2026-01-09", amount: 0.51 }]); // 太遠、已過的不算
    expect(b.dividends.map((x) => x.ticker.symbol)).toEqual(["PAID"]); // 4 天前
    expect(b.splits.map((x) => x.ticker.symbol)).toEqual(["SPLIT"]); // 很久以前的分割不算
    expect(boardCount(b)).toBe(9);
  });

  it("持股排在同一類的最前面", () => {
    const b = fundamentalBoard(data, DEFAULT_FUNDAMENTAL, "2026-01-06", new Set(["Y4", "PE12"]));
    expect(b.highYield.map((x) => x.symbol)).toEqual(["Y4", "Y5"]);
    expect(b.lowPe.map((x) => x.symbol)).toEqual(["PE12", "PE9"]);
  });

  it("設定關掉的項目不顯示", () => {
    const b = fundamentalBoard(data, { new52w: false, yieldAbove: null, peBelow: null, exDividendDays: 0, corporate: false }, "2026-01-06");
    expect(boardCount(b)).toBe(0);
  });
});
