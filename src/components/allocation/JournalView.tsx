// 交易日誌分析（#/allocation/journal）：把買賣用「先進先出」配成一筆一筆完整的交易（計算在 lib/journal.ts）
// 資料來源：網站的交易紀錄（投資組合頁「交易紀錄」模式），或匯入原本 managemoney. 格式的 CSV。
// 匯入的 CSV 只存在這個瀏覽器（localStorage），不會上傳。

import { useEffect, useMemo, useRef, useState } from "react";
import { KEY_JOURNAL } from "../../lib/allocationStore";
import { loadFxHistory, loadTicker } from "../../lib/data";
import { adjustForSplits, priceOnlyCloses, splitsOf } from "../../lib/corporateActions";
import { fmtPct, pnlClass } from "../../lib/format";
import { t } from "../../lib/i18n";
import { analyzeJournal, asOf, fromTransactions, journalStats, parseJournalCsv, type ClosedTrade } from "../../lib/journal";
import { loadTransactions } from "../../lib/portfolioStore";
import { PORTFOLIO_HREF } from "../../lib/route";
import { readStorage, writeStorage } from "../../lib/storage";
import type { IndexData } from "../../lib/types";

/** 範例 CSV（和原本 managemoney. 的範例相同，是虛構的交易） */
export const SAMPLE_CSV = `date,ticker,action,shares,price,fee
2023-01-05,AAPL,BUY,10,126.00,3
2023-03-10,MSFT,BUY,5,250.00,3
2023-06-20,AAPL,SELL,10,184.00,3
2023-08-01,TSLA,BUY,8,260.00,3
2023-10-25,TSLA,SELL,8,212.00,3
2024-01-15,MSFT,SELL,5,390.00,3
2024-02-01,VOO,BUY,3,440.00,3
`;

type Source = "site" | "csv";

/** lib/journal.ts 的訊息是中文（要和原本 Python 版逐字相同），顯示時拆出參數再翻譯 */
function localizeMsg(m: string): string {
  let x = m.match(/^(\S+) 賣出 (\S+) 超過持有股數 (\S+) 股，已忽略超出部分。$/);
  if (x) return t("{0} 賣出 {1} 超過持有股數 {2} 股，已忽略超出部分。", [x[1], x[2], x[3]]);
  x = m.match(/^無法辨識的交易方向：(.*)$/);
  if (x) return t("無法辨識的交易方向：{0}", [x[1]]);
  x = m.match(/^CSV 缺少欄位：(.*)$/);
  if (x) return t("CSV 缺少欄位：{0}", [x[1]]);
  return t(m);
}
type Series = { time: string[]; close: number[] };

export default function JournalView({ index, redUp }: { index: IndexData | null; redUp: boolean }) {
  const tx = useMemo(loadTransactions, []);
  const [source, setSource] = useState<Source>(tx.length ? "site" : "csv");
  const [csv, setCsv0] = useState<string>(() => {
    const v = readStorage<unknown>(KEY_JOURNAL, "");
    return typeof v === "string" ? v : "";
  });
  const setCsv = (v: string) => {
    setCsv0(v);
    writeStorage(KEY_JOURNAL, v);
  };
  const fileRef = useRef<HTMLInputElement>(null);
  const [voo, setVoo] = useState<Series | null>(null);
  const [fx, setFx] = useState<Series | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadTicker("VOO").then(
      // 口徑一致：每筆交易的報酬是「價格報酬」（不含股利），VOO 也要用不含股利的價格比，
      // 否則 VOO 多算了約 1.3%／年的股利，會讓每筆交易看起來比較差（priceOnlyCloses 把還原價格推回實際價格）
      (d) => !cancelled && setVoo({ time: d.daily.time, close: priceOnlyCloses(d.daily.time, d.daily.close, d.events?.dividends ?? []) as number[] }),
      () => undefined,
    );
    void loadFxHistory().then((f) => !cancelled && setFx(f?.USDTWD ?? null));
    return () => {
      cancelled = true;
    };
  }, []);

  const parsed = useMemo(() => (source === "site" ? { rows: fromTransactions(adjustForSplits(tx, splitsOf(index)).tx), error: null } : csv ? parseJournalCsv(csv) : { rows: [], error: null }), [source, tx, csv, index]);
  const result = useMemo(() => analyzeJournal(parsed.rows), [parsed]);
  const usdTwd = index?.fx?.USDTWD ?? 32;
  const isTw = (s: string) => /\.TWO?$/.test(s);
  // 台股的損益換成美元（用賣出當天的匯率；沒有匯率歷史就用最新匯率）
  const toUsd = (tr: ClosedTrade) => (isTw(tr.ticker) ? tr.pnl / ((fx && asOf(fx, tr.sell)) || usdTwd) : tr.pnl);
  const stats = useMemo(() => journalStats(result.trades, voo, toUsd), [result, voo, fx]); // eslint-disable-line react-hooks/exhaustive-deps
  const cum = useMemo(() => {
    const order = result.trades.map((tr, i) => ({ tr, i })).sort((a, b) => a.tr.sell.localeCompare(b.tr.sell));
    let s = 0;
    return order.map(({ tr }) => ({ date: tr.sell, v: (s += toUsd(tr)) }));
  }, [result, fx]); // eslint-disable-line react-hooks/exhaustive-deps

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 1_000_000) return;
    setCsv(await f.text());
    setSource("csv");
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([SAMPLE_CSV], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "trade_journal_sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  const usd = (v: number) => `${v < 0 ? "−" : ""}US$ ${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

  return (
    <div className="alloc">
      <section className="card" aria-labelledby="jr-src">
        <h2 id="jr-src" className="section-title">{t("📒 交易日誌分析")}</h2>
        <div className="segmented" role="radiogroup" aria-label={t("資料來源")}>
          <button type="button" role="radio" aria-checked={source === "site"} className={source === "site" ? "active" : ""} onClick={() => setSource("site")}>
            {t("網站的交易紀錄（{0} 筆）", [tx.length])}
          </button>
          <button type="button" role="radio" aria-checked={source === "csv"} className={source === "csv" ? "active" : ""} onClick={() => setSource("csv")}>
            {t("匯入 CSV")}
          </button>
        </div>
        {source === "site" && tx.length === 0 && (
          <p className="muted small">
            {t("網站上還沒有交易紀錄。可以在投資組合頁切換成「交易紀錄」模式輸入，或改成匯入 CSV。")} <a href={PORTFOLIO_HREF}>{t("投資組合")}</a>
          </p>
        )}
        {source === "csv" && (
          <div className="jr-csv">
            <div className="form-actions">
              <button type="button" className="btn-ghost" onClick={() => fileRef.current?.click()}>
                {t("選擇 CSV 檔")}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setCsv(SAMPLE_CSV)}>
                {t("用範例試試看")}
              </button>
              <button type="button" className="btn-link" onClick={download}>
                {t("下載範例 CSV")}
              </button>
              {csv && (
                <button type="button" className="btn-link" onClick={() => setCsv("")}>
                  {t("清除")}
                </button>
              )}
              <input ref={fileRef} type="file" accept=".csv,text/csv" hidden aria-label={t("選擇 CSV 檔")} onChange={(e) => void onFile(e.target.files?.[0])} />
            </div>
            <p className="hint">{t("格式：date,ticker,action,shares,price,fee（action 寫 BUY／SELL 或 買／賣；fee 可以省略）。檔案只在您的瀏覽器分析，不會上傳。")}</p>
          </div>
        )}
        {parsed.error && <p className="error small">{localizeMsg(parsed.error)}</p>}
        <p className="hint">{t("用「先進先出」把每次賣出配對到最早買進的那批，算出每一筆完整交易。網站交易紀錄頁的已實現損益用「移動平均成本」，兩者合計會有一點差異。")}</p>
      </section>

      {result.trades.length > 0 ? (
        <>
          <section className="card" aria-labelledby="jr-stats">
            <h2 id="jr-stats" className="section-title">{t("結果")}</h2>
            <div className="goal-kpis jr-kpis">
              {(
                [
                  [t("已實現交易筆數"), String(stats.count)],
                  [t("勝率"), fmtPct(stats.winRate * 100, 1)],
                  [t("平均獲利（賺錢的交易）"), stats.avgWin === null ? "—" : fmtPct(stats.avgWin * 100, 1, true)],
                  [t("平均虧損（賠錢的交易）"), stats.avgLoss === null ? "—" : fmtPct(stats.avgLoss * 100, 1, true)],
                  [t("獲利因子（總獲利 ÷ 總虧損）"), Number.isFinite(stats.profitFactor) ? stats.profitFactor.toFixed(2) : "∞"],
                  [t("平均持有天數"), t("{0} 天", [Math.round(stats.avgDays)])],
                  [t("已實現損益合計"), usd(stats.totalPnl)],
                  [t("跑贏同期 VOO 的比例"), stats.beatVoo === null ? "—" : fmtPct(stats.beatVoo * 100, 1)],
                ] as const
              ).map(([l, v]) => (
                <div key={l} className="goal-kpi">
                  <span className="muted small">{l}</span>
                  <b className="num">{v}</b>
                </div>
              ))}
            </div>
            {cum.length > 1 && <CumChart points={cum} />}
            <h3 className="alloc-sub">{t("每一筆交易")}</h3>
            <div className="alloc-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("股票")}</th>
                    <th>{t("買進")}</th>
                    <th>{t("賣出")}</th>
                    <th className="num">{t("股數")}</th>
                    <th className="num">{t("成本")}</th>
                    <th className="num">{t("賣價")}</th>
                    <th className="num">{t("損益")}</th>
                    <th className="num">{t("報酬")}</th>
                    <th className="num">{t("同期 VOO")}</th>
                    <th className="num">{t("天數")}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.trades.map((tr, i) => (
                    <tr key={i}>
                      <td>{tr.ticker}</td>
                      <td>{tr.buy}</td>
                      <td>{tr.sell}</td>
                      <td className="num">{+tr.shares.toFixed(4)}</td>
                      <td className="num">{tr.cost.toFixed(2)}</td>
                      <td className="num">{tr.px.toFixed(2)}</td>
                      <td className={`num ${pnlClass(tr.pnl, redUp)}`}>{`${tr.pnl >= 0 ? "+" : "−"}${Math.abs(tr.pnl).toLocaleString("en-US", { maximumFractionDigits: 0 })}`}</td>
                      <td className={`num ${pnlClass(tr.ret, redUp)}`}>{fmtPct(tr.ret * 100, 1, true)}</td>
                      <td className="num">{stats.voo[i] === null ? "—" : fmtPct(stats.voo[i]! * 100, 1, true)}</td>
                      <td className="num">{tr.days}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="hint">{t("成本含買進手續費、賣價已扣賣出手續費（原幣）；合計換成美元（台股用賣出當天的匯率）。同期 VOO：買進到賣出期間持有 VOO 的價格報酬（和每筆交易一樣不含股利；舊資料沒有股利紀錄時用還原價格），資料只有近 5 年，更早的交易不比較。")}</p>
            {Object.keys(result.open).length > 0 && (
              <p className="small">
                {t("還沒賣掉：{0}", [
                  Object.entries(result.open)
                    .map(([k, v]) => t("{0} {1} 股", [k, +v.toFixed(4)]))
                    .join("、"),
                ])}
              </p>
            )}
            {result.warnings.map((w, i) => (
              <p key={i} className="warn-text small">
                {localizeMsg(w)}
              </p>
            ))}
          </section>
        </>
      ) : (
        (parsed.rows.length > 0 || source === "site") && (
          <section className="card">
            <p className="muted">{t("沒有任何已平倉（買進後賣出）的交易可以分析。")}</p>
          </section>
        )
      )}
    </div>
  );
}

/** 累積已實現損益（美元）：一條線，滑鼠移上去看數字 */
function CumChart({ points }: { points: { date: string; v: number }[] }) {
  const W = 720;
  const H = 240;
  const P = { l: 70, r: 16, t: 14, b: 30 };
  const [hover, setHover] = useState<number | null>(null);
  const min = Math.min(0, ...points.map((p) => p.v));
  const max = Math.max(0, ...points.map((p) => p.v));
  const span = max - min || 1;
  const x = (i: number) => P.l + (i / Math.max(points.length - 1, 1)) * (W - P.l - P.r);
  const y = (v: number) => H - P.b - ((v - min) / span) * (H - P.t - P.b);
  const fmt = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
  return (
    <div className="frontier alloc-frontier">
      <h3 className="alloc-sub">{t("累積已實現損益（美元）")}</h3>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="frontier-svg"
        role="img"
        aria-label={t("累積已實現損益")}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.round(((((e.clientX - r.left) / r.width) * W - P.l) / (W - P.l - P.r)) * (points.length - 1));
          setHover(i >= 0 && i < points.length ? i : null);
        }}
        onPointerLeave={() => setHover(null)}
      >
        {[min, 0, max].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
          <g key={v}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="fr-grid" />
            <text x={P.l - 8} y={y(v) + 4} textAnchor="end" className="fr-tick">
              {fmt(v)}
            </text>
          </g>
        ))}
        <text x={P.l} y={H - 8} className="fr-tick">
          {points[0].date}
        </text>
        <text x={W - P.r} y={H - 8} textAnchor="end" className="fr-tick">
          {points[points.length - 1].date}
        </text>
        <path d={points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ")} fill="none" stroke="var(--s1)" strokeWidth={2} />
        {points.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p.v)} r={hover === i ? 5 : 3} fill="var(--s1)" stroke="var(--surface)" strokeWidth={1.5} />
        ))}
      </svg>
      {hover !== null && (
        <p className="fr-hover small num">
          {points[hover].date}：{fmt(points[hover].v)}
        </p>
      )}
    </div>
  );
}
