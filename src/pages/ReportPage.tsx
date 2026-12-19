// 📄 績效報告（#/report；入口在投資組合頁）
// 老師：「這段時間報酬多少、alpha 多少、賺不賺，來個報告；或用交易紀錄檢查自己的已實現報酬，產出一個報告」。
// 計算都在 src/lib/perfReport.ts；這裡只負責讀資料、選期間、顯示、列印／下載。
// ⚠️ 交易與持股只在這個瀏覽器（localStorage），報告也只在瀏覽器產生，不會上傳。

import { useEffect, useMemo, useState } from "react";
import Note from "../components/Note";
import LabLineChart from "../components/lab/LabLineChart";
import { adjustForSplits, priceOnlyCloses, splitsOf } from "../lib/corporateActions";
import { loadFxHistory, loadTicker } from "../lib/data";
import { fmtPct, fmtSignedMoney, pnlClass } from "../lib/format";
import { t } from "../lib/i18n";
import {
  buildReport,
  PERIOD_LABEL,
  PERIOD_PRESETS,
  periodRange,
  reportFileName,
  reportMarkdown,
  reportVerdicts,
  type PeriodPreset,
  type PriceHist,
} from "../lib/perfReport";
import { KEY_REALIZED, loadMode, loadStoredHoldings, loadTransactions } from "../lib/portfolioStore";
import { PORTFOLIO_HREF } from "../lib/route";
import { sanitizeRealized } from "../lib/sell";
import { readStorage, useStoredState } from "../lib/storage";
import { sampleTransactions, type Transaction } from "../lib/transactions";
import type { IndexData } from "../lib/types";

interface Props {
  index: IndexData | null;
  indexError: string | null;
  redUp: boolean;
}

interface Settings {
  preset: PeriodPreset;
  start: string;
  end: string;
  bench: string;
}

const BENCHES = ["VOO", "0050.TW"];

/** 卡片用的整數美元（手機上 +US$11,783.00 會被擠成兩行） */
const wholeUsd = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}US$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 讀使用者的交易（交易紀錄模式）或持股（持股模式）；沒有自己的資料 → 範例交易 */
function useSource(index: IndexData | null) {
  return useMemo(() => {
    const mode = loadMode();
    const splits = splitsOf(index);
    if (mode === "transactions") {
      const txs = loadTransactions();
      if (txs.length) return { kind: "tx" as const, txs: adjustForSplits(txs, splits).tx, sample: false, initial: {}, realized: [] };
    } else {
      const { holdings, isSample } = loadStoredHoldings();
      if (!isSample && holdings.length) {
        const initial: Record<string, number> = {};
        for (const h of holdings) initial[h.symbol] = (initial[h.symbol] ?? 0) + h.shares;
        const realized = sanitizeRealized(readStorage<unknown>(KEY_REALIZED, [])).map((r) => ({ date: r.date, symbol: r.symbol, pnl: r.pnl, currency: r.currency }));
        return { kind: "holdings" as const, txs: [] as Transaction[], sample: false, initial, realized };
      }
    }
    return { kind: "tx" as const, txs: adjustForSplits(sampleTransactions(), splits).tx, sample: true, initial: {}, realized: [] };
  }, [index]);
}

export default function ReportPage({ index, indexError, redUp }: Props) {
  const today = localToday();
  const [settings, setSettings] = useStoredState<Settings>("report:settings", { preset: "ytd", start: "", end: "", bench: "VOO" });
  const preset = PERIOD_PRESETS.includes(settings.preset) ? settings.preset : "ytd";
  const bench = BENCHES.includes(settings.bench) ? settings.bench : "VOO";
  const src = useSource(index);

  // 讀每檔的日線（交易紀錄模式用不含息的價格，股利另外記；持股模式用還原價格＝含息）
  const symbols = useMemo(() => [...new Set([...src.txs.map((x) => x.symbol), ...Object.keys(src.initial)])].sort(), [src]);
  const [prices, setPrices] = useState<Record<string, PriceHist> | null>(null);
  const [benchHist, setBenchHist] = useState<(PriceHist & { symbol: string }) | null>(null);
  const [fx, setFx] = useState<{ time: string[]; close: number[] } | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPrices(null);
    Promise.all(
      symbols.map((s) =>
        loadTicker(s)
          .then((d): [string, PriceHist] => [
            s,
            {
              time: d.daily.time,
              close: src.kind === "tx" ? priceOnlyCloses(d.daily.time, d.daily.close, d.events?.dividends ?? []) : d.daily.close,
              currency: d.currency,
            },
          ])
          .catch(() => null), // 讀不到的股票報告會列在「沒算進來」
      ),
    ).then((rows) => {
      if (!cancelled) setPrices(Object.fromEntries(rows.filter((r): r is [string, PriceHist] => r !== null)));
    });
    loadFxHistory()
      .then((h) => {
        if (!cancelled) setFx(h?.USDTWD ?? null);
      })
      .catch(() => undefined); // 沒有匯率歷史 → 用最新匯率
    return () => {
      cancelled = true;
    };
  }, [symbols, src.kind]);

  useEffect(() => {
    let cancelled = false;
    setBenchHist(null);
    setLoadError(false);
    loadTicker(bench)
      .then((d) => {
        if (!cancelled) setBenchHist({ symbol: bench, time: d.daily.time, close: d.daily.close, currency: d.currency });
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [bench]);

  const range = periodRange(preset, today, { start: settings.start, end: settings.end });
  const report = useMemo(() => {
    if (!prices || !benchHist || !index) return null;
    return buildReport({
      txs: src.txs,
      initial: src.initial,
      extraRealized: src.realized,
      prices,
      bench: benchHist,
      fx,
      latestFx: index.fx?.USDTWD ?? 32,
      rf: index.riskFree ?? 0.02,
      start: range.start,
      end: range.end,
    });
  }, [prices, benchHist, fx, index, src, range.start, range.end]);
  const verdicts = useMemo(() => (report ? reportVerdicts(report) : []), [report]);
  const loading = !indexError && !loadError && (!prices || !benchHist || !index);

  const download = () => {
    if (!report) return;
    try {
      const blob = new Blob([reportMarkdown(report, { generated: new Date().toLocaleString(), sample: src.sample })], { type: "text/markdown" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = reportFileName(report);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch {
      // 少數瀏覽器不支援下載，不讓整頁壞掉
    }
  };

  const tile = (label: string, value: string, cls = "", sub?: string) => (
    <div className="report-tile">
      <div className="muted small">{label}</div>
      <div className={`report-tile-value num ${cls}`}>{value}</div>
      {sub && <div className="muted small">{sub}</div>}
    </div>
  );

  return (
    <div className="report">
      <div className="card">
        <div className="screener-head">
          <div>
            <h2>{t("📄 績效報告")}</h2>
            <p className="muted small">{t("選一段期間：賺多少、和大盤比、alpha、已實現損益，一頁看完，可列印或下載。")}</p>
          </div>
          <div className="toolbar report-actions">
            <a className="btn-ghost btn-link-as-button" href={PORTFOLIO_HREF}>{t("← 投資組合")}</a>
            <button type="button" className="btn-ghost" onClick={() => window.print()} disabled={!report}>{t("🖨️ 列印／存成 PDF")}</button>
            <button type="button" className="btn-primary" onClick={download} disabled={!report}>{t("⬇ 下載報告")}</button>
          </div>
        </div>

        {src.sample && <p className="report-warn" role="status">{t("⚠️ 還沒有自己的交易紀錄或持股，下面是範例資料。")}</p>}
        {src.kind === "holdings" && (
          <p className="report-warn" role="status">{t("⚠️ 持股模式：假設這段期間股數不變（期間有買賣的話不準，請改用交易紀錄模式）。")}</p>
        )}

        <div className="report-controls">
          <div className="segmented report-seg" role="group" aria-label={t("期間")}>
            {PERIOD_PRESETS.map((p) => (
              <button key={p} type="button" className={p === preset ? "active" : ""} aria-pressed={p === preset} onClick={() => setSettings({ ...settings, preset: p })}>
                {t(PERIOD_LABEL[p])}
              </button>
            ))}
          </div>
          {preset === "custom" && (
            <div className="report-dates">
              <label>
                {t("開始")}{" "}
                <input type="date" value={settings.start || range.start} max={today} onChange={(e) => setSettings({ ...settings, start: e.target.value, end: settings.end || range.end })} />
              </label>
              <label>
                {t("結束")}{" "}
                <input type="date" value={settings.end || range.end} max={today} onChange={(e) => setSettings({ ...settings, end: e.target.value, start: settings.start || range.start })} />
              </label>
            </div>
          )}
          <label className="small">
            {t("比較基準")}{" "}
            <select value={bench} onChange={(e) => setSettings({ ...settings, bench: e.target.value })}>
              {BENCHES.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
        </div>
      </div>

      {indexError && <p className="error card">{t("無法讀取股票清單：{0}", [indexError])}</p>}
      {loadError && <p className="error card">{t("無法讀取基準 {0} 的價格。", [bench])}</p>}
      {loading && <div className="card"><p className="muted">{t("載入中…")}</p></div>}
      {!loading && !report && !loadError && !indexError && (
        <div className="card"><p className="muted">{t("這段期間沒有可以計算的持股（或還沒有價格資料），請換一段期間。")}</p></div>
      )}

      {report && (
        <>
          <section className="card" aria-labelledby="report-verdict">
            <h2 id="report-verdict" className="section-title">
              {t("結論")} <span className="muted small num">{report.start} ～ {report.end}</span>
            </h2>
            {report.clampedStart && preset !== "all" && (
              <p className="muted small">{t("起始日早於第一筆交易或價格資料，從 {0} 開始算。", [report.start])}</p>
            )}
            <ul className="report-verdicts">
              {verdicts.map((v, i) => (
                <li key={i} className={`report-v-${v.tone}`}>
                  <span aria-hidden="true">{v.tone === "good" ? "▲" : v.tone === "bad" ? "▼" : "•"}</span> {v.text}
                </li>
              ))}
            </ul>
            {report.missing.length > 0 && <p className="warn-text small">{t("沒有價格資料、沒算進來：{0}", [report.missing.join(", ")])}</p>}

            <div className="report-tiles">
              {tile(t("賺賠"), wholeUsd(report.profitUsd), pnlClass(report.profitUsd, redUp))}
              {tile(t("時間加權報酬"), fmtPct(report.twr * 100, 2, true), pnlClass(report.twr, redUp), report.twrAnnual === null ? undefined : t("年化 {0}", [fmtPct(report.twrAnnual * 100, 2, true)]))}
              {tile(t("同期 {0}", [report.bench.symbol]), fmtPct(report.bench.ret * 100, 2, true), pnlClass(report.bench.ret, redUp))}
              {tile("alpha", report.alpha ? fmtPct(report.alpha.alpha * 100, 2, true) : "—", "", report.alpha ? t("每年；t = {0}", [report.alpha.tStat.toFixed(1)]) : t("樣本太少"))}
              {tile("β", report.alpha ? report.alpha.beta.toFixed(2) : "—")}
              {tile(t("已實現損益"), wholeUsd(report.realizedUsd), pnlClass(report.realizedUsd, redUp), t("{0} 筆賣出", [report.saleStats.count]))}
            </div>

            {report.series.time.length > 1 && (
              <LabLineChart
                label={t("累積報酬：我的帳戶 vs {0}", [report.bench.symbol])}
                zeroLine
                format={(v) => `${v.toFixed(2)}%`}
                lines={[
                  { name: t("我的帳戶"), slot: "s1", time: report.series.time, values: report.series.port },
                  { name: report.bench.symbol, slot: "s2", time: report.series.time, values: report.series.bench },
                ]}
              />
            )}
            <Note>
              {t("時間加權報酬：每天（今天市值 − 今天投入）÷ 昨天市值 − 1 再連乘，排除「什麼時候放多少錢」的影響，才能和大盤公平比較（基金公布績效也用這個）。資金加權報酬（XIRR）則包含你自己進出的時機。alpha 與 β 用週報酬對基準做迴歸（扣掉無風險利率）；|t| ≥ 2 才算統計上有差，否則可能只是運氣。已實現損益用移動平均成本，和投資組合頁一致；券商用先進先出時數字會不同。金額都換成美元（台股依當天匯率）。")}
            </Note>
          </section>

          {/* 詳細表格平常收起來（結論、數字卡與圖已經夠看）；列印時 CSS 會全部展開 */}
          <details className="card report-details">
            <summary className="section-title">{t("看詳細數字")}</summary>
            <h3 className="report-h3">{t("錢的變化（USD）")}</h3>
            <div className="table-scroll">
              <table className="data-table">
                <tbody>
                  <tr><td>{t("期初市值")}</td><td className="num">{fmtSignedMoney(report.startValueUsd, "USD").replace("+", "")}</td></tr>
                  <tr><td>{t("買進投入")}</td><td className="num">{fmtSignedMoney(report.buysUsd, "USD")}</td></tr>
                  <tr><td>{t("賣出拿回")}</td><td className="num">{fmtSignedMoney(-report.sellsUsd, "USD")}</td></tr>
                  <tr><td>{t("期末市值")}</td><td className="num">{fmtSignedMoney(report.endValueUsd, "USD").replace("+", "")}</td></tr>
                  <tr><td><b>{t("賺賠")}</b></td><td className={`num ${pnlClass(report.profitUsd, redUp)}`}><b>{fmtSignedMoney(report.profitUsd, "USD")}</b></td></tr>
                  <tr><td>{t("　已實現")}</td><td className="num">{fmtSignedMoney(report.realizedUsd, "USD")}</td></tr>
                  <tr><td>{t("　股利")}</td><td className="num">{fmtSignedMoney(report.dividendsUsd, "USD")}</td></tr>
                  <tr><td>{t("　未實現變化")}</td><td className="num">{fmtSignedMoney(report.unrealizedChangeUsd, "USD")}</td></tr>
                </tbody>
              </table>
            </div>

            <h3 className="report-h3">{t("報酬與風險")}</h3>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr><th>{t("項目")}</th><th className="num">{t("我的帳戶")}</th><th className="num">{report.bench.symbol}</th></tr>
                </thead>
                <tbody>
                  <tr><td>{t("時間加權報酬")}</td><td className="num">{fmtPct(report.twr * 100, 2, true)}</td><td className="num">{fmtPct(report.bench.ret * 100, 2, true)}</td></tr>
                  <tr><td>{t("年化報酬")}</td><td className="num">{report.twrAnnual === null ? "—" : fmtPct(report.twrAnnual * 100, 2, true)}</td><td className="num">{report.bench.annual === null ? "—" : fmtPct(report.bench.annual * 100, 2, true)}</td></tr>
                  <tr><td>{t("資金加權年化報酬（XIRR）")}</td><td className="num">{report.mwr === null ? "—" : fmtPct(report.mwr * 100, 2, true)}</td><td className="num">—</td></tr>
                  <tr><td>{t("年化波動")}</td><td className="num">{report.vol === null ? "—" : fmtPct(report.vol * 100, 1)}</td><td className="num">{report.bench.vol === null ? "—" : fmtPct(report.bench.vol * 100, 1)}</td></tr>
                  <tr><td>{t("最大回撤")}</td><td className="num">{fmtPct(report.maxDrawdown * 100, 1)}</td><td className="num">{fmtPct(report.bench.maxDrawdown * 100, 1)}</td></tr>
                  <tr><td>{t("夏普值")}</td><td className="num">{report.sharpe === null ? "—" : report.sharpe.toFixed(2)}</td><td className="num">{report.bench.sharpe === null ? "—" : report.bench.sharpe.toFixed(2)}</td></tr>
                  <tr><td>{t("賺賠（右邊＝同樣的錢改買 {0}）", [report.bench.symbol])}</td><td className="num">{fmtSignedMoney(report.profitUsd, "USD")}</td><td className="num">{fmtSignedMoney(report.benchSameMoney.profitUsd, "USD")}</td></tr>
                </tbody>
              </table>
            </div>

            <h3 className="report-h3">{t("每檔貢獻")}</h3>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr><th>{t("代號")}</th><th className="num">{t("賺賠")}</th><th className="num">{t("期末市值")}</th></tr>
                </thead>
                <tbody>
                  {report.contributions.map((c) => (
                    <tr key={c.symbol}>
                      <td>{c.symbol}</td>
                      <td className={`num ${pnlClass(c.profitUsd, redUp)}`}>{fmtSignedMoney(c.profitUsd, "USD")}</td>
                      <td className="num">{fmtSignedMoney(c.endValueUsd, "USD").replace("+", "")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {report.sales.length > 0 && (
              <>
                <h3 className="report-h3">{t("期間賣出（已實現）")}</h3>
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr><th>{t("日期")}</th><th>{t("代號")}</th><th className="num">{t("已實現損益")}</th></tr>
                    </thead>
                    <tbody>
                      {report.sales.map((s, i) => (
                        <tr key={`${s.date}-${s.symbol}-${i}`}>
                          <td>{s.date}</td>
                          <td>{s.symbol}</td>
                          <td className={`num ${pnlClass(s.pnlUsd, redUp)}`}>{fmtSignedMoney(s.pnlUsd, "USD")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </details>
        </>
      )}
    </div>
  );
}
