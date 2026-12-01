// 交易日誌：和原本 Python 版（analyze_journal）比對，加上 CSV、統計、VOO 比較
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeJournal, asOf, fromTransactions, journalStats, parseJournalCsv } from "./journal";

const ref = JSON.parse(readFileSync("src/lib/__fixtures__/robo-reference.json", "utf8")) as {
  journal: { csv: string; trades: { ticker: string; buy: string; sell: string; shares: number; cost: number; px: number; pnl: number; ret: number; days: number }[]; open: Record<string, number>; warnings: string[] };
};

describe("和 Python 版比對（範例交易日誌）", () => {
  it("先進先出配對的每一筆交易、未平倉、警告都一樣", () => {
    const { rows, error } = parseJournalCsv(ref.journal.csv);
    expect(error).toBeNull();
    const r = analyzeJournal(rows);
    expect(r.trades).toHaveLength(ref.journal.trades.length);
    r.trades.forEach((t, i) => {
      const p = ref.journal.trades[i];
      expect([t.ticker, t.buy, t.sell, t.days]).toEqual([p.ticker, p.buy, p.sell, p.days]);
      for (const k of ["shares", "cost", "px", "pnl", "ret"] as const) expect(t[k]).toBeCloseTo(p[k], 9);
    });
    expect(r.open).toEqual(ref.journal.open);
    expect(r.warnings).toEqual(ref.journal.warnings);
  });
});

describe("先進先出", () => {
  it("一次賣出跨兩批買進：拆成兩筆，成本各自計算（含手續費）", () => {
    const r = analyzeJournal([
      { date: "2024-01-01", ticker: "A", action: "BUY", shares: 10, price: 100, fee: 10 },
      { date: "2024-02-01", ticker: "A", action: "BUY", shares: 10, price: 120, fee: 0 },
      { date: "2024-03-01", ticker: "A", action: "SELL", shares: 15, price: 130, fee: 15 },
    ]);
    expect(r.trades.map((t) => [t.shares, t.cost, t.px])).toEqual([
      [10, 101, 129],
      [5, 120, 129],
    ]);
    expect(r.open).toEqual({ A: 5 });
    expect(r.trades[0].days).toBe(60);
  });
  it("賣超過持有 → 警告並忽略超出部分；看不懂的方向 → 警告；中文買賣也可以", () => {
    const r = analyzeJournal([
      { date: "2024-01-01", ticker: "A", action: "買進", shares: 1, price: 10, fee: 0 },
      { date: "2024-01-02", ticker: "A", action: "賣", shares: 3, price: 12, fee: 0 },
      { date: "2024-01-03", ticker: "A", action: "HOLD", shares: 1, price: 12, fee: 0 },
    ]);
    expect(r.trades).toHaveLength(1);
    expect(r.warnings).toEqual(["2024-01-02 賣出 A 超過持有股數 2 股，已忽略超出部分。", "無法辨識的交易方向：HOLD"]);
  });
  it("網站交易紀錄 → 日誌（股利略過）", () => {
    const rows = fromTransactions([
      { id: "1", date: "2024-01-01", symbol: "VOO", type: "buy", shares: 2, price: 400, fee: 3, amount: 0 },
      { id: "2", date: "2024-02-01", symbol: "VOO", type: "dividend", shares: 0, price: 0, fee: 0, amount: 5 },
    ]);
    expect(rows).toEqual([{ date: "2024-01-01", ticker: "VOO", action: "BUY", shares: 2, price: 400, fee: 3 }]);
  });
});

describe("CSV", () => {
  it("欄位不分大小寫、沒有 fee 也可以、日期補零、看不懂的數字當 0", () => {
    const r = parseJournalCsv("﻿Date,Ticker,Action,Shares,Price\n2024-1-5,voo,buy,3,abc\n");
    expect(r.rows).toEqual([{ date: "2024-01-05", ticker: "VOO", action: "BUY", shares: 3, price: 0, fee: 0 }]);
  });
  it("缺欄位、空檔案 → 錯誤", () => {
    expect(parseJournalCsv("date,ticker,shares\n").error).toContain("action");
    expect(parseJournalCsv("").error).toBe("檔案是空的");
  });
});

describe("統計", () => {
  const trades = analyzeJournal([
    { date: "2024-01-01", ticker: "A", action: "BUY", shares: 1, price: 100, fee: 0 },
    { date: "2024-01-01", ticker: "B", action: "BUY", shares: 1, price: 100, fee: 0 },
    { date: "2024-01-11", ticker: "A", action: "SELL", shares: 1, price: 120, fee: 0 },
    { date: "2024-01-21", ticker: "B", action: "SELL", shares: 1, price: 90, fee: 0 },
  ]).trades;
  const voo = { time: ["2024-01-01", "2024-01-10", "2024-01-20"], close: [100, 105, 110] };
  it("勝率、平均獲利／虧損、獲利因子、持有天數、合計、跑贏 VOO", () => {
    const s = journalStats(trades, voo);
    expect(s.count).toBe(2);
    expect(s.winRate).toBe(0.5);
    expect(s.avgWin).toBeCloseTo(0.2, 12);
    expect(s.avgLoss).toBeCloseTo(-0.1, 12);
    expect(s.profitFactor).toBeCloseTo(2, 12);
    expect(s.avgDays).toBe(15);
    expect(s.totalPnl).toBeCloseTo(10, 12);
    // A：+20% vs VOO +5%（1/11 用 1/10 的價格）→ 跑贏；B：−10% vs +10% → 輸
    expect(s.voo[0]).toBeCloseTo(0.05, 12);
    expect(s.beatVoo).toBe(0.5);
  });
  it("沒有虧損 → 獲利因子無限大；沒有 VOO 資料 → null；買進早於資料 → 不比較", () => {
    const s = journalStats(trades.slice(0, 1), null);
    expect(s.profitFactor).toBe(Infinity);
    expect(s.beatVoo).toBeNull();
    expect(asOf(voo, "2023-12-31")).toBeNull();
    expect(asOf(voo, "2024-01-15")).toBe(105);
  });
  it("可以把損益換成美元（台股）", () => {
    const s = journalStats(trades, null, (t) => t.pnl / 32);
    expect(s.totalPnl).toBeCloseTo(10 / 32, 12);
  });
});
