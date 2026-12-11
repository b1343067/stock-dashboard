// 定期定額回測（#/dca/A,B）：「如果 N 年前開始每個月買 X 元，現在會變多少？」最多比較 2 檔。
// 計算在 lib/dca.ts（純函式＋測試），這裡只負責讀資料、選股票、顯示。
// 價格用 long/<代號>.json（約 10 年的還原收盤價，配息已加回去）；美股用 fx.json 的歷史匯率換成台幣。

import { useEffect, useMemo, useState } from "react";
import Note from "../components/Note";
import DcaChart, { type DcaLine } from "../components/dca/DcaChart";
import { clampStart, commonStart, DEFAULT_DCA, defaultStart, runDca, sanitizeDca, type DcaResult, type DcaSettings, type PriceSeries } from "../lib/dca";
import { loadFxHistory, loadLong } from "../lib/data";
import { fmtPct } from "../lib/format";
import { t } from "../lib/i18n";
import { dcaHref, MARKET_HREF } from "../lib/route";
import { readStorage, writeStorage } from "../lib/storage";
import type { IndexData } from "../lib/types";

interface Props {
  index: IndexData | null;
  indexError: string | null;
  symbolsParam: string | null;
}

// 預設比較台灣最常見的定期定額標的（0050）和美股大盤（VOO）
const DEFAULT_SYMBOLS = ["0050.TW", "VOO"];
const COLORS = ["var(--s1)", "var(--s2)"];
const DAYS = [1, 6, 11, 16, 21, 26];

/** 新台幣金額：整數加千分位 */
const twd = (v: number) => `NT$${Math.round(v).toLocaleString("en-US")}`;
/** 表格裡的金額：不加 NT$（表格標題已寫新台幣），手機上兩欄才放得下 */
const num = (v: number) => Math.round(v).toLocaleString("en-US");

interface Loaded {
  prices: Record<string, PriceSeries | null>;
  fx: { time: string[]; close: number[] } | null;
}

export default function DcaPage({ index, indexError, symbolsParam }: Props) {
  const tickers = index?.tickers ?? [];
  // 網址上的代號（只留觀察清單裡有的、最多 2 檔）；沒有就用預設
  const symbols = useMemo(() => {
    const known = new Set(tickers.map((x) => x.symbol));
    const fromUrl = (symbolsParam ?? "").split(",").map((s) => s.trim()).filter((s) => s && (known.size === 0 || known.has(s)));
    const list = [...new Set(fromUrl)].slice(0, 2);
    return list.length ? list : DEFAULT_SYMBOLS.filter((s) => known.size === 0 || known.has(s));
  }, [symbolsParam, tickers]);

  const [settings, setSettingsState] = useState<DcaSettings>(() => sanitizeDca(readStorage("dca:settings", DEFAULT_DCA)));
  const setSettings = (patch: Partial<DcaSettings>) =>
    setSettingsState((s) => {
      const next = sanitizeDca({ ...s, ...patch });
      writeStorage("dca:settings", next);
      return next;
    });

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    let alive = true;
    setLoaded(null);
    Promise.all([Promise.all(symbols.map((s) => loadLong(s))), loadFxHistory().catch(() => null)]).then(([series, fxAll]) => {
      if (!alive) return;
      const prices: Record<string, PriceSeries | null> = {};
      symbols.forEach((s, i) => (prices[s] = series[i]));
      setLoaded({ prices, fx: fxAll?.USDTWD ?? null });
    });
    return () => {
      alive = false;
    };
  }, [symbols]);

  const currencyOf = (s: string) => tickers.find((x) => x.symbol === s)?.currency ?? (/\.TWO?$/.test(s) ? "TWD" : "USD");
  const nameOf = (s: string) => tickers.find((x) => x.symbol === s)?.name ?? s;

  // 開始月份：不能早於「最晚開始有資料」那一檔；沒設定就用 10 年前
  const okSeries = loaded ? symbols.map((s) => loaded.prices[s]).filter((p): p is PriceSeries => !!p) : [];
  const earliest = okSeries.length === symbols.length ? commonStart(okSeries) : null;
  const lastDate = okSeries.length ? okSeries.map((p) => p.time[p.time.length - 1]).sort()[0] : null;
  const start = earliest && lastDate ? clampStart(settings.start || defaultStart(earliest, lastDate), earliest, lastDate.slice(0, 7)) : "";

  const results = useMemo(() => {
    if (!loaded || !start) return null;
    return symbols.map((s) => {
      const p = loaded.prices[s];
      return { symbol: s, result: p ? runDca(p, currencyOf(s), { ...settings, start }, loaded.fx, index?.fx?.USDTWD) : null };
    });
  }, [loaded, start, settings, symbols, index]);

  const pick = (i: number, sym: string) => {
    const next = [...symbols];
    if (sym === "") next.splice(i, 1);
    else next[i] = sym;
    window.location.hash = dcaHref([...new Set(next)]);
  };

  const missing = loaded ? symbols.filter((s) => !loaded.prices[s]) : [];
  const ok = (results ?? []).filter((r): r is { symbol: string; result: DcaResult } => !!r.result);
  const lines: DcaLine[] = ok.map((r, i) => ({ symbol: r.symbol, color: COLORS[symbols.indexOf(r.symbol)] ?? COLORS[i], series: r.result.series }));
  const months = ok[0]?.result.buys.length ?? 0;

  return (
    <div className="dca">
      <div className="market-head">
        <div>
          <a className="back-link" href={MARKET_HREF}>{t("← 市場總覽")}</a>
          <h2>{t("📈 定期定額回測")}</h2>
          <p className="muted small">{t("如果當初每個月固定買，現在會變多少？用過去的真實價格算。")}</p>
        </div>
      </div>

      {indexError && <p className="flash error">{indexError}</p>}

      <section className="card dca-form" aria-label={t("回測設定")}>
        <div className="dca-fields">
          {[0, 1].map((i) => (
            <label key={i} className="field">
              <span>{i === 0 ? t("標的") : t("比較（選填）")}</span>
              <select value={symbols[i] ?? ""} onChange={(e) => pick(i, e.target.value)} aria-label={i === 0 ? t("標的") : t("比較（選填）")}>
                {i === 1 && <option value="">{t("不比較")}</option>}
                {tickers.map((x) => (
                  <option key={x.symbol} value={x.symbol} disabled={symbols.includes(x.symbol) && symbols[i] !== x.symbol}>
                    {x.symbol}　{x.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className="field">
            <span>{t("每月投入（新台幣）")}</span>
            <input
              type="number"
              className="num-input"
              inputMode="numeric"
              min={1}
              step={1000}
              value={settings.monthly}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v > 0) setSettings({ monthly: v });
              }}
            />
          </label>
          <label className="field">
            <span>{t("每月幾號扣款")}</span>
            <select value={settings.day} onChange={(e) => setSettings({ day: Number(e.target.value) })}>
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {t("{0} 號", [d])}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t("從哪個月開始")}</span>
            <input
              type="month"
              className="text-input"
              value={start}
              min={earliest ?? undefined}
              max={lastDate?.slice(0, 7)}
              onChange={(e) => setSettings({ start: e.target.value })}
            />
          </label>
        </div>
        <details className="dca-advanced">
          <summary>{t("手續費設定")}</summary>
          <div className="dca-fields">
            <label className="field">
              <span>{t("手續費率（%）")}</span>
              <input type="number" className="num-input" step={0.01} min={0} max={5} value={settings.feePct} onChange={(e) => setSettings({ feePct: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span>{t("每筆最低手續費（元）")}</span>
              <input type="number" className="num-input" step={1} min={0} value={settings.minFee} onChange={(e) => setSettings({ minFee: Number(e.target.value) })} />
            </label>
          </div>
        </details>
      </section>

      {/* 讀取狀態與警告：一直顯示 */}
      {!loaded && <div className="card"><p className="muted">{t("載入中…")}</p></div>}
      {missing.length > 0 && <p className="flash error">{t("讀不到 {0} 的長期價格資料，無法回測。", [missing.join("、")])}</p>}
      {ok.some((r) => r.result.fxApprox) && <p className="flash">{t("部分日期沒有歷史匯率，美股改用最早的匯率近似。")}</p>}

      {ok.length > 0 && (
        <>
          <p className="dca-verdict" role="status">
            {t("每月 {0}、從 {1} 開始共扣款 {2} 次，總共投入 {3}。", [twd(settings.monthly), start, months, twd(ok[0].result.invested)])}
            {ok.map((r) => (
              <span key={r.symbol} className="dca-verdict-line">
                <b>{r.symbol}</b>
                {t("：現在 {0}（{1}，年化 {2}）", [
                  twd(r.result.value),
                  fmtPct(r.result.totalReturnPct, 1, true),
                  r.result.annualPct === null ? "—" : fmtPct(r.result.annualPct, 1, true),
                ])}
              </span>
            ))}
          </p>

          <section className="card" aria-label={t("市值走勢")}>
            <DcaChart lines={lines} />
          </section>

          <section className="card" aria-labelledby="dca-table">
            <h3 id="dca-table" className="section-title">{t("結果比較（新台幣）")}</h3>
            <div className="table-scroll">
              <table className="data-table dca-table">
                <thead>
                  <tr>
                    <th />
                    {ok.map((r) => (
                      <th key={r.symbol} className="num">
                        <i className="swatch" style={{ background: COLORS[symbols.indexOf(r.symbol)] }} /> {r.symbol}
                        <div className="muted small dca-name">{nameOf(r.symbol)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{t("總共投入")}</td>
                    {ok.map((r) => <td key={r.symbol} className="num">{num(r.result.invested)}</td>)}
                  </tr>
                  <tr>
                    <td>{t("現在市值")}</td>
                    {ok.map((r) => <td key={r.symbol} className="num"><b>{num(r.result.value)}</b></td>)}
                  </tr>
                  <tr>
                    <td>{t("損益")}</td>
                    {ok.map((r) => <td key={r.symbol} className="num">{`${r.result.profit >= 0 ? "+" : "−"}${num(Math.abs(r.result.profit))}`}</td>)}
                  </tr>
                  <tr>
                    <td>{t("總報酬率")}</td>
                    {ok.map((r) => <td key={r.symbol} className="num">{fmtPct(r.result.totalReturnPct, 1, true)}</td>)}
                  </tr>
                  <tr>
                    <td>{t("年化報酬（XIRR）")}</td>
                    {ok.map((r) => <td key={r.symbol} className="num">{r.result.annualPct === null ? "—" : fmtPct(r.result.annualPct, 1, true)}</td>)}
                  </tr>
                  <tr>
                    <td>{t("最慘的時候（帳面）")}</td>
                    {ok.map((r) => (
                      <td key={r.symbol} className="num">
                        {r.result.worstPct < 0 ? fmtPct(r.result.worstPct, 1, true) : t("沒有虧過")}
                        {r.result.worstPct < 0 && <div className="muted small">{r.result.worstDate}</div>}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{t("市值最大跌幅")}</td>
                    {ok.map((r) => <td key={r.symbol} className="num">{fmtPct(r.result.maxDrawdownPct, 1, true)}</td>)}
                  </tr>
                  <tr>
                    <td>{t("如果第一天就全部買")}</td>
                    {ok.map((r) => <td key={r.symbol} className="num">{num(r.result.lumpSumValue)}</td>)}
                  </tr>
                  <tr>
                    <td>{t("手續費合計")}</td>
                    {ok.map((r) => <td key={r.symbol} className="num">{num(r.result.totalFees)}</td>)}
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="muted small">{t("「最慘的時候」＝帳面報酬率最低的那一天：繼續扣款撐過去，才有後面的結果。")}</p>
          </section>
        </>
      )}

      <Note>
        <p>{t("每個月在指定日買一次，那天沒開盤就延到下一個交易日；按金額買（可以買零股），手續費＝金額 × 費率，最低每筆 {0} 元。", [settings.minFee])}</p>
        <p>{t("價格用還原收盤價：配息已經加回去，等於股息自動再投入；股票分割也已調整。實際領股息會被扣稅與匯費，結果會比這裡少一點。")}</p>
        <p>{t("美股：每次扣款用當天匯率換成美元，市值再用每天的匯率換回台幣，所以結果包含匯率漲跌。")}</p>
        <p>{t("年化報酬用 XIRR（資金加權）：每一筆錢投入的時間不同，比單純「總報酬 ÷ 年數」準。")}</p>
        <p>{t("過去的報酬不代表未來；這些標的是現在挑的（多半是這幾年表現好的），回測結果會偏樂觀（存活者偏誤）。")}</p>
      </Note>
    </div>
  );
}
