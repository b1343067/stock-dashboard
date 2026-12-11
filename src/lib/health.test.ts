import { describe, expect, it } from "vitest";
import { dailyTimeline, healthSummary, latestLag, latestVerdict, sanitizeRuns, SOURCE_LABEL, STEP_LABEL, taipeiDate, tickerIssues, type StatusFile } from "./health";
import { EN } from "./i18n-en";

const steps = { fetch: "success", ml: "success", signalStats: "success", news: "success", notify: "success" };
const run = (at: string, result: string, extra: Record<string, unknown> = {}) => ({
  at, source: "cron", result, total: 3, ok: result === "ok" ? 3 : 2, failed: result === "ok" ? [] : ["AAA"],
  incomplete: [], repaired: ["VOO"], steps, latest: { USD: "2026-12-10" }, durationSec: 300, ...extra,
});

describe("sanitizeRuns", () => {
  it("跳過壞掉的紀錄、補預設值、新的排前面", () => {
    const runs = sanitizeRuns({
      runs: [
        run("2026-12-09T22:20:00Z", "ok"),
        null,
        { at: "不是日期" },
        run("2026-12-10T22:20:00Z", "奇怪", { steps: { fetch: "壞", ml: "failure" }, runUrl: "https://evil.example/x", latest: { USD: "x" } }),
      ],
    });
    expect(runs).toHaveLength(2);
    expect(runs[0].at).toBe("2026-12-10T22:20:00Z");
    expect(runs[0].result).toBe("failed"); // 不認得的結果當成失敗（寧可保守）
    expect(runs[0].steps.fetch).toBe("skipped");
    expect(runs[0].steps.ml).toBe("failure");
    expect(runs[0].runUrl).toBeUndefined(); // 只接受 GitHub Actions 網址
    expect(runs[0].latest).toEqual({});
  });
  it("接受 GitHub Actions 的執行記錄網址", () => {
    const [r] = sanitizeRuns({ runs: [run("2026-12-10T22:20:00Z", "ok", { runUrl: "https://github.com/o/r/actions/runs/123" })] });
    expect(r.runUrl).toBe("https://github.com/o/r/actions/runs/123");
  });
  it("整個檔案格式不對 → 空陣列", () => {
    expect(sanitizeRuns(null)).toEqual([]);
    expect(sanitizeRuns({ runs: "x" })).toEqual([]);
  });
});

describe("dailyTimeline", () => {
  it("用台灣日期分組；一天有一次成功就算成功；沒有執行的日子是 none", () => {
    expect(taipeiDate("2026-12-10T22:20:00Z")).toBe("2026-12-11"); // UTC 22:20 = 台灣隔天 06:20
    const runs = sanitizeRuns({
      runs: [
        run("2026-12-10T22:20:00Z", "partial"),
        run("2026-12-10T23:50:00Z", "ok"), // 備援排程補成功 → 這天算成功
        run("2026-12-08T22:20:00Z", "failed"),
      ],
    });
    const tl = dailyTimeline(runs, "2026-12-11", 4);
    expect(tl.map((d) => d.date)).toEqual(["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]);
    expect(tl.map((d) => d.state)).toEqual(["none", "failed", "none", "ok"]);
    expect(tl[3].runs).toBe(2);
  });
});

describe("healthSummary", () => {
  const runs = sanitizeRuns({
    runs: [
      run("2026-12-10T22:20:00Z", "ok"),
      run("2026-12-09T22:20:00Z", "ok"),
      run("2026-12-08T22:20:00Z", "partial", { steps: { ...steps, notify: "failure" } }),
      run("2026-12-06T22:20:00Z", "failed", { failed: [], durationSec: 100 }),
    ],
  });
  const s = healthSummary(runs, "2026-12-11", 30);
  it("次數、連續成功、最後成功時間", () => {
    expect([s.runs, s.okRuns, s.partialRuns, s.failedRuns]).toEqual([4, 2, 1, 1]);
    expect(s.okStreak).toBe(2);
    expect(s.lastOkAt).toBe("2026-12-10T22:20:00Z");
    expect(s.avgDurationSec).toBe(250);
  });
  it("有執行的日子裡的成功率；紀錄開始後沒執行的天數", () => {
    expect(s.daySuccessRate).toBeCloseTo(2 / 4); // 12/7 failed、12/9 partial、12/10 ok、12/11 ok
    expect(s.missingDays).toBe(1); // 12/8 沒有執行（紀錄開始前的日子不算）
  });
  it("最常失敗、最常修正、步驟失敗", () => {
    expect(s.topFailed).toEqual([{ symbol: "AAA", count: 1 }]);
    expect(s.topRepaired[0]).toEqual({ symbol: "VOO", count: 4 });
    expect(s.stepFailures).toEqual([{ step: "notify", count: 1 }]);
  });
  it("沒有紀錄", () => {
    const e = healthSummary([], "2026-12-11");
    expect(e.daySuccessRate).toBeNull();
    expect(e.missingDays).toBe(0);
    expect(e.lastOkAt).toBeNull();
  });
});

describe("tickerIssues", () => {
  it("失敗 → 最新一天空白 → 自動修正，正常的不列", () => {
    const status: StatusFile = {
      generatedAt: "2026-12-10T22:30:00Z",
      summary: { total: 4, ok: 3, failed: ["BBB"] },
      tickers: {
        VOO: { result: "ok", repaired: ["修正 1 筆高低價"] },
        QQQ: { result: "ok", repaired: [] },
        AAA: { result: "ok", incompleteLatest: true },
        BBB: { result: "download", reason: "下載失敗（已重試 3 次）" },
      },
    };
    expect(tickerIssues(status)).toEqual([
      { symbol: "BBB", kind: "failed", detail: ["下載失敗（已重試 3 次）"] },
      { symbol: "AAA", kind: "incomplete", detail: [] },
      { symbol: "VOO", kind: "repaired", detail: ["修正 1 筆高低價"] },
    ]);
    expect(tickerIssues(null)).toEqual([]);
  });
});

describe("latestLag／latestVerdict", () => {
  it("各幣別落後幾個平日", () => {
    expect(latestLag({ USD: "2026-12-10", TWD: "2026-12-04" }, "2026-12-11")).toEqual([
      { currency: "TWD", date: "2026-12-04", missed: 4 },
      { currency: "USD", date: "2026-12-10", missed: 0 },
    ]);
  });
  it("最新一次的結論", () => {
    expect(latestVerdict([]).level).toBe("none");
    expect(latestVerdict(sanitizeRuns({ runs: [run("2026-12-10T22:20:00Z", "partial")] })).level).toBe("warn");
  });
});

describe("翻譯", () => {
  it("步驟與觸發來源的名稱都有英文（放在常數裡，i18n.test 掃不到）", () => {
    const all = [...Object.values(STEP_LABEL), ...Object.values(SOURCE_LABEL), "成功", "部分失敗", "失敗", "沒有執行", "略過", "取消", "美股", "台股"];
    expect(all.filter((s) => !EN[s])).toEqual([]);
  });
});
