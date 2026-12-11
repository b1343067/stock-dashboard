// 資料健康（#/health）：每次資料更新的紀錄（留痕）。
// 最上面一行一直顯示最新一次的結論；再來是近 30 天每天的狀態、重點數字、
// 最新一次有狀況的股票，詳細的每次紀錄收在 <details> 裡（畫面要簡潔）。
// 計算都在 lib/health.ts，這裡只負責顯示。

import { useEffect, useMemo, useState } from "react";
import Note from "../components/Note";
import { loadRuns, loadStatus } from "../lib/data";
import {
  dailyTimeline,
  healthSummary,
  latestLag,
  latestVerdict,
  SOURCE_LABEL,
  STEP_KEYS,
  STEP_LABEL,
  taipeiDate,
  tickerIssues,
  type DayState,
  type RunRecord,
  type StatusFile,
  type StepOutcome,
} from "../lib/health";
import { getLang, locale, t } from "../lib/i18n";
import { chartHref, MARKET_HREF } from "../lib/route";
import type { IndexData } from "../lib/types";

interface Props {
  index: IndexData | null;
}

/** 台灣時間，例如 12/11 06:20 */
function fmtTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat(locale(), { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function fmtDuration(sec: number | undefined | null): string {
  if (sec === undefined || sec === null) return "—";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return getLang() === "en" ? `${m}m ${s}s` : `${m} 分 ${s} 秒`;
}

// 狀態圖示：顏色之外一定有符號（色盲、列印也看得懂）；不用紅綠，避免和漲跌色混淆
const DAY_ICON: Record<DayState, string> = { ok: "✓", partial: "!", failed: "✕", none: "·" };
const DAY_LABEL: Record<DayState, string> = { ok: "成功", partial: "部分失敗", failed: "失敗", none: "沒有執行" };
const STEP_ICON: Record<StepOutcome, string> = { success: "✓", failure: "✕", skipped: "–", cancelled: "–" };
const STEP_TEXT: Record<StepOutcome, string> = { success: "成功", failure: "失敗", skipped: "略過", cancelled: "取消" };
const CURRENCY_LABEL: Record<string, string> = { USD: "美股", TWD: "台股" };

function RunRow({ run }: { run: RunRecord }) {
  const problems = [...run.failed, ...run.incomplete];
  return (
    <tr>
      <td className="num">{fmtTime(run.at)}</td>
      <td>{t(SOURCE_LABEL[run.source] ?? run.source)}</td>
      <td>
        <span className={`health-badge ${run.result}`}>
          {DAY_ICON[run.result]} {t(DAY_LABEL[run.result])}
        </span>
      </td>
      <td className="num">{run.total ? `${run.ok}/${run.total}` : "—"}</td>
      <td className="health-syms">{problems.length ? problems.join("、") : "—"}</td>
      <td className="health-steps">
        {STEP_KEYS.map((k) => (
          <span key={k} className={`health-step ${run.steps[k]}`} title={`${t(STEP_LABEL[k])}：${t(STEP_TEXT[run.steps[k]])}`} aria-label={`${t(STEP_LABEL[k])}：${t(STEP_TEXT[run.steps[k]])}`}>
            {STEP_ICON[run.steps[k]]}
          </span>
        ))}
      </td>
      <td className="num">{fmtDuration(run.durationSec)}</td>
      <td>{run.runUrl ? <a href={run.runUrl} target="_blank" rel="noreferrer">{t("記錄")}</a> : "—"}</td>
    </tr>
  );
}

export default function HealthPage({ index }: Props) {
  const [runs, setRuns] = useState<RunRecord[] | null>(null);
  const [status, setStatus] = useState<StatusFile | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([loadRuns(), loadStatus()]).then(([r, s]) => {
      if (!alive) return;
      setRuns(r);
      setStatus(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  const today = taipeiDate(new Date().toISOString());
  const timeline = useMemo(() => (runs ? dailyTimeline(runs, today, 30) : []), [runs, today]);
  const summary = useMemo(() => (runs ? healthSummary(runs, today, 30) : null), [runs, today]);
  const issues = useMemo(() => tickerIssues(status), [status]);
  // 失敗原因與修正內容是 Python 寫的中文：英文模式只顯示英文的狀態標籤，不顯示中文原文
  const zh = getLang() !== "en";
  const serious = issues.filter((x) => x.kind !== "repaired");
  const repaired = issues.filter((x) => x.kind === "repaired");
  const verdict = runs ? latestVerdict(runs) : null;

  // 各幣別最新資料日期：優先用最新一次紀錄，還沒有紀錄時用 index.json
  const latest = useMemo(() => {
    if (runs?.[0] && Object.keys(runs[0].latest).length) return runs[0].latest;
    const out: Record<string, string> = {};
    for (const tk of index?.tickers ?? []) if (!out[tk.currency] || tk.lastDate > out[tk.currency]) out[tk.currency] = tk.lastDate;
    return out;
  }, [runs, index]);
  const lags = latestLag(latest, new Date().toISOString().slice(0, 10));

  return (
    <div className="health">
      <div className="market-head">
        <div>
          <a className="back-link" href={MARKET_HREF}>{t("← 市場總覽")}</a>
          <h2>{t("🩺 資料健康")}</h2>
          <p className="muted small">{t("每天自動更新資料的紀錄：什麼時候更新、成功幾檔、哪裡出問題。")}</p>
        </div>
      </div>

      {/* 結論：一直顯示（狀態訊息不收起來） */}
      {runs === null ? (
        <div className="card"><p className="muted">{t("載入中…")}</p></div>
      ) : verdict?.level === "none" ? (
        <p className="health-verdict none" role="status">{t("還沒有更新紀錄：下一次每日更新（台灣早上 6 點多）之後就會開始記錄。")}</p>
      ) : (
        verdict?.run && (
          <p className={`health-verdict ${verdict.level}`} role="status">
            {verdict.level === "ok"
              ? t("✓ 最新一次更新正常：{0}，{1}/{2} 檔成功。", [fmtTime(verdict.run.at), verdict.run.ok, verdict.run.total])
              : verdict.level === "warn"
                ? t("! 最新一次更新部分失敗：{0}，{1}/{2} 檔成功；失敗的股票網站繼續顯示前一天的資料。", [fmtTime(verdict.run.at), verdict.run.ok, verdict.run.total])
                : t("✕ 最新一次更新失敗：{0}。網站繼續顯示前一次的資料，備援排程會再試。", [fmtTime(verdict.run.at)])}
          </p>
        )
      )}

      {summary && runs && runs.length > 0 && (
        <>
          <section className="card" aria-labelledby="health-30d">
            <h3 id="health-30d" className="section-title">{t("近 30 天")}</h3>
            <div className="summary-grid">
              <div className="stat">
                <div className="stat-label">{t("每天至少成功一次")}</div>
                <div className="stat-value">{summary.daySuccessRate === null ? "—" : `${Math.round(summary.daySuccessRate * 100)}%`}</div>
                <div className="stat-note muted">{t("共 {0} 次更新", [summary.runs])}</div>
              </div>
              <div className={`stat ${summary.missingDays ? "stat-warn" : ""}`}>
                <div className="stat-label">{t("沒有執行的天數")}</div>
                <div className="stat-value">{summary.missingDays}</div>
                <div className="stat-note muted">{t("排程漏掉的日子")}</div>
              </div>
              <div className="stat">
                <div className="stat-label">{t("連續成功")}</div>
                <div className="stat-value">{t("{0} 次", [summary.okStreak])}</div>
                <div className="stat-note muted">{summary.lastOkAt ? t("上次成功 {0}", [fmtTime(summary.lastOkAt)]) : "—"}</div>
              </div>
              <div className="stat">
                <div className="stat-label">{t("平均耗時")}</div>
                <div className="stat-value">{fmtDuration(summary.avgDurationSec)}</div>
                <div className="stat-note muted">{t("抓 {0} 檔＋計算", [runs[0].total || "—"])}</div>
              </div>
            </div>

            <ol className="health-timeline" aria-label={t("近 30 天每天的更新結果")}>
              {timeline.map((d) => (
                <li key={d.date} className={`health-day ${d.state}`} title={`${d.date}：${t(DAY_LABEL[d.state])}${d.runs ? t("（{0} 次）", [d.runs]) : ""}`}>
                  <span aria-hidden="true">{DAY_ICON[d.state]}</span>
                  <span className="sr-only">{`${d.date} ${t(DAY_LABEL[d.state])}`}</span>
                </li>
              ))}
            </ol>
            <div className="health-legend muted small">
              {(["ok", "partial", "failed", "none"] as DayState[]).map((s) => (
                <span key={s}>
                  <span className={`health-day mini ${s}`} aria-hidden="true">{DAY_ICON[s]}</span> {t(DAY_LABEL[s])}
                </span>
              ))}
            </div>

            {(summary.topFailed.length > 0 || summary.stepFailures.length > 0) && (
              <ul className="health-facts">
                {summary.topFailed.length > 0 && (
                  <li>
                    {t("常失敗的股票：")}
                    {summary.topFailed.map((x) => t("{0}（{1} 次）", [x.symbol, x.count])).join("、")}
                  </li>
                )}
                {summary.stepFailures.length > 0 && (
                  <li>
                    {t("失敗過的步驟：")}
                    {summary.stepFailures.map((x) => t("{0}（{1} 次）", [t(STEP_LABEL[x.step]), x.count])).join("、")}
                  </li>
                )}
              </ul>
            )}
          </section>
        </>
      )}

      <section className="card" aria-labelledby="health-latest">
        <h3 id="health-latest" className="section-title">{t("最新資料日期")}</h3>
        <div className="health-lags">
          {lags.map((l) => (
            <div key={l.currency} className={`stat ${l.missed >= 3 ? "stat-warn" : ""}`}>
              <div className="stat-label">{t(CURRENCY_LABEL[l.currency] ?? l.currency)}</div>
              <div className="stat-value">{l.date}</div>
              <div className="stat-note muted">{l.missed === 0 ? t("最新") : t("落後 {0} 個平日", [l.missed])}</div>
            </div>
          ))}
          {lags.length === 0 && <p className="muted">{t("讀不到資料日期。")}</p>}
        </div>
      </section>

      <section className="card" aria-labelledby="health-issues">
        <h3 id="health-issues" className="section-title">{t("最新一次：有狀況的股票")}</h3>
        {status === null && runs !== null ? (
          <p className="muted">{t("讀不到這次的逐檔結果（status.json）。")}</p>
        ) : (
          <>
            {/* 失敗、最新一天空白：一直顯示 */}
            {serious.length === 0 ? (
              <p className="muted">{t("沒有失敗的股票。")}</p>
            ) : (
              <ul className="health-issues">
                {serious.map((x) => (
                  <li key={x.symbol}>
                    <a href={chartHref(x.symbol)} className="health-sym">{x.symbol}</a>
                    <span className={`health-badge ${x.kind === "failed" ? "failed" : "partial"}`}>{x.kind === "failed" ? t("✕ 沒更新") : t("! 最新一天空白")}</span>
                    {zh && x.detail.length > 0 && <span className="muted small">{x.detail.join("；")}</span>}
                  </li>
                ))}
              </ul>
            )}
            {/* 自動修正是小問題（多半是高低價），每天都有很多檔 → 收起來 */}
            {repaired.length > 0 && (
              <details className="health-repaired">
                <summary>{t("自動修正的小問題：{0} 檔", [repaired.length])}</summary>
                <ul className="health-issues">
                  {repaired.map((x) => (
                    <li key={x.symbol}>
                      <a href={chartHref(x.symbol)} className="health-sym">{x.symbol}</a>
                      {zh && <span className="muted small">{x.detail.join("；")}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </section>

      {runs && runs.length > 0 && (
        <details className="card health-runs">
          <summary className="section-title">{t("每一次更新的紀錄（{0} 次）", [runs.length])}</summary>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("時間")}</th>
                  <th>{t("觸發")}</th>
                  <th>{t("結果")}</th>
                  <th className="num">{t("成功")}</th>
                  <th>{t("失敗的股票")}</th>
                  <th title={STEP_KEYS.map((k) => t(STEP_LABEL[k])).join(" → ")}>{t("步驟")}</th>
                  <th className="num">{t("耗時")}</th>
                  <th>{t("GitHub")}</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <RunRow key={r.at} run={r} />
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">{t("步驟依序是：{0}。✓ 成功、✕ 失敗、– 略過。", [STEP_KEYS.map((k) => t(STEP_LABEL[k])).join(" → ")])}</p>
        </details>
      )}

      <Note>
        <p>{t("資料每天由 GitHub Actions 自動更新：Vercel 排程在台灣早上 6 點多觸發，GitHub 自己的排程當備援。每次更新後，結果會記在 runs.json（保留最近 90 次），這一頁就是讀它。")}</p>
        <p>{t("單一股票抓失敗時，網站繼續顯示它前一天的資料；全部失敗時不會覆蓋任何資料檔。自動修正是指少量的資料問題（例如最高價比收盤價低、零星空白），比例超過 5% 就不寫檔。")}</p>
        <p>{t("點「記錄」可以打開 GitHub Actions 當次的完整執行記錄，一路追到是哪一步出問題。")}</p>
      </Note>
    </div>
  );
}
