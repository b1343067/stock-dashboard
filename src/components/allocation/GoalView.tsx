// 目標試算（#/allocation/goal）：「N 年後存到 T 元」的達成機率與每月需要投入多少（計算在 lib/goal.ts）
// 起始金額預設用目前的核心持股市值（換成台幣）、每月投入預設用再平衡頁的設定；
// 預期報酬與波動用目標配置算（BL 後驗／市場均衡／歷史平均／自己輸入）。設定只存在 localStorage。

import { splitsOf } from "../../lib/corporateActions";
import { useEffect, useMemo, useState } from "react";
import { loadFxHistory } from "../../lib/data";
import { KEY_GOAL, KEY_REBALANCE, KEY_SETTINGS, KEY_VIEWS, sanitizeGoal, sanitizeSettings, type GoalAssumption, type GoalSettings, type TargetAllocation } from "../../lib/allocationStore";
import { assumptions, fxStats, monteCarloGoal } from "../../lib/goal";
import { t } from "../../lib/i18n";
import { loadHoldings } from "../../lib/portfolioStore";
import { sanitizeRebalanceSettings } from "../../lib/rebalance";
import { alignCloses, capFor, runAllocation, sanitizeViews } from "../../lib/robo";
import { ALLOCATION_HREF } from "../../lib/route";
import { readStorage, writeStorage } from "../../lib/storage";
import type { IndexData } from "../../lib/types";
import GoalChart, { fmtTwdShort } from "./GoalChart";
import { useUsdPrices } from "./useUsdPrices";

interface Props {
  index: IndexData | null;
  target: TargetAllocation | null;
}

const ASSUMPTION_LABEL: Record<GoalAssumption, string> = { bl: "Black–Litterman（含我的觀點）", equilibrium: "市場均衡（不含觀點）", historical: "歷史平均報酬", manual: "自己輸入" };
const twd = (v: number) => `NT$ ${Math.round(v).toLocaleString("en-US")}`;

export default function GoalView({ index, target }: Props) {
  const [g, setG0] = useState<GoalSettings>(() => sanitizeGoal(readStorage<unknown>(KEY_GOAL, null)));
  const setG = (v: GoalSettings) => {
    setG0(v);
    writeStorage(KEY_GOAL, v);
  };
  const usdTwd = index?.fx?.USDTWD && index.fx.USDTWD > 0 ? index.fx.USDTWD : 32;
  const reb = useMemo(() => sanitizeRebalanceSettings(readStorage<unknown>(KEY_REBALANCE, null)), []);
  const allocSettings = useMemo(() => sanitizeSettings(readStorage<unknown>(KEY_SETTINGS, null)), []);

  // 目前的核心持股市值（台幣）：預設的起始金額
  const coreTwd = useMemo(() => {
    const q = new Map((index?.tickers ?? []).map((x) => [x.symbol, x]));
    return loadHoldings(splitsOf(index)).holdings.reduce((a, h) => {
      const x = q.get(h.symbol);
      if (h.type !== "core" || !x) return a;
      return a + h.shares * x.lastClose * (x.currency === "TWD" ? 1 : usdTwd);
    }, 0);
  }, [index, usdTwd]);
  const monthlyDefault = reb.contributionCurrency === "TWD" ? reb.contribution : reb.contribution * usdTwd;
  const initial = g.initial ?? coreTwd;
  const monthly = g.monthly ?? monthlyDefault;
  const fee = g.feePerMonth ?? reb.fees.usEtfFlat * usdTwd;

  // 目標配置的預期報酬與波動（用和配置頁同樣的估計期、觀點、市值）
  const syms = useMemo(() => (target ? Object.keys(target.weights) : []), [target]);
  const prices = useUsdPrices(syms, index?.fx?.USDTWD, allocSettings.years === 10);
  const rf = typeof index?.riskFree === "number" ? index.riskFree : 0.02;
  const est = useMemo(() => {
    if (!prices || !target || prices.series.length !== syms.length) return null;
    const caps = Object.fromEntries(syms.map((s) => [s, capFor(s, prices.info[s] ?? null, allocSettings.caps, usdTwd, allocSettings.capSource).cap]));
    const views = sanitizeViews(readStorage<unknown>(KEY_VIEWS, null) ?? undefined, syms);
    const r = runAllocation({ series: prices.series, caps, views, lambda: 5, rf, days: allocSettings.years * 252 });
    if (!r) return null;
    const w = r.tickers.map((s) => target.weights[s] ?? 0);
    return assumptions(w, { annRet: r.annRet, annCov: r.annCov, pi: r.bl.pi, muBl: r.bl.muBl, covBl: r.bl.covBl }, rf);
  }, [prices, target, syms, allocSettings, usdTwd, rf]);
  // 匯率：配置的報酬是美元計，台幣投資人還要承擔美元兌台幣的變動；用歷史匯率估計波動與相關係數
  const [fxHist, setFxHist] = useState<{ time: string[]; close: number[] } | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    loadFxHistory()
      .then((f) => !cancelled && setFxHist(f?.USDTWD ?? null))
      .catch(() => !cancelled && setFxHist(null));
    return () => {
      cancelled = true;
    };
  }, []);
  const fxEst = useMemo(() => {
    if (!fxHist) return null;
    if (!prices || !target || prices.series.length !== syms.length) {
      // 沒有目標配置（自己輸入假設）：只估計匯率波動，相關係數當作 0
      const n = Math.min(fxHist.time.length, allocSettings.years * 252);
      const dates = fxHist.time.slice(-n);
      return fxStats(fxHist, dates, new Array(dates.length).fill(0));
    }
    const { dates, closes } = alignCloses(prices.series, allocSettings.years * 252);
    const w = prices.series.map((s) => target.weights[s.symbol] ?? 0);
    const port = dates.slice(1).map((_, i) => closes.reduce((a, c, j) => a + w[j] * (c[i + 1] / c[i] - 1), 0));
    return fxStats(fxHist, dates, port);
  }, [fxHist, prices, target, syms, allocSettings.years]);
  const ms = g.assumption === "manual" ? { mu: g.muPct / 100, sigma: g.sigmaPct / 100 } : (est?.[g.assumption] ?? null);

  const res = useMemo(
    () =>
      ms
        ? monteCarloGoal({
            initial,
            monthly,
            target: g.target,
            years: g.years,
            mu: ms.mu,
            sigma: ms.sigma,
            feePerMonth: fee,
            fxCost: g.fxCostPct / 100,
            inflation: g.inflationPct / 100,
            fxMu: g.fxRisk ? g.fxMuPct / 100 : 0,
            fxSigma: g.fxRisk ? (fxEst?.sigma ?? 0) : 0,
            fxRho: g.fxRisk ? (fxEst?.rho ?? 0) : 0,
          })
        : null,
    [ms?.mu, ms?.sigma, initial, monthly, g.target, g.years, fee, g.fxCostPct, g.inflationPct, g.fxRisk, g.fxMuPct, fxEst], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const numInput = (label: string, value: number | null, placeholder: number, onChange: (v: number | null) => void, step = "1000") => (
    <label className="field">
      <span>{label}</span>
      <input
        className="text-input num"
        type="number"
        inputMode="decimal"
        min="0"
        step={step}
        placeholder={String(Math.round(placeholder))}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? null : Math.max(0, Number(e.target.value) || 0))}
      />
    </label>
  );

  return (
    <div className="alloc">
      <section className="card" aria-labelledby="goal-input">
        <h2 id="goal-input" className="section-title">{t("🎯 目標試算")}</h2>
        <div className="form-grid">
          <label className="field">
            <span>{t("目標名稱（選填）")}</span>
            <input className="text-input" maxLength={40} placeholder={t("例如：去澳洲")} value={g.label} onChange={(e) => setG({ ...g, label: e.target.value })} />
          </label>
          {numInput(t("目標金額（台幣）"), g.target, 3000000, (v) => setG({ ...g, target: v && v > 0 ? v : 3000000 }), "100000")}
          <label className="field">
            <span>{t("幾年後")}</span>
            <input className="text-input num" type="number" inputMode="numeric" min="1" max="40" step="1" value={g.years} onChange={(e) => setG({ ...g, years: Math.min(40, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
          </label>
          {numInput(t("起始金額（台幣，空白 = 目前核心持股）"), g.initial, coreTwd, (v) => setG({ ...g, initial: v }), "10000")}
          {numInput(t("每月投入（台幣，空白 = 再平衡頁的設定）"), g.monthly, monthlyDefault, (v) => setG({ ...g, monthly: v }), "1000")}
        </div>
        <label className="field alloc-years">
          <span>{t("預期報酬與波動的假設")}</span>
          <select value={g.assumption} onChange={(e) => setG({ ...g, assumption: e.target.value as GoalAssumption })}>
            {(Object.keys(ASSUMPTION_LABEL) as GoalAssumption[]).map((k) => (
              <option key={k} value={k} disabled={k !== "manual" && !target}>
                {t(ASSUMPTION_LABEL[k])}
                {k !== "manual" && est ? `：${(est[k].mu * 100).toFixed(1)}% ± ${(est[k].sigma * 100).toFixed(1)}%` : ""}
              </option>
            ))}
          </select>
        </label>
        {g.assumption === "manual" && (
          <div className="form-grid reb-inputs">
            {numInput(t("年報酬（%）"), g.muPct, 7, (v) => setG({ ...g, muPct: v ?? 7 }), "0.5")}
            {numInput(t("年化波動（%）"), g.sigmaPct, 15, (v) => setG({ ...g, sigmaPct: v ?? 15 }), "0.5")}
          </div>
        )}
        {!target && g.assumption !== "manual" && (
          <p className="warn-text small">
            {t("還沒有目標配置，無法用配置算預期報酬。")} <a href={ALLOCATION_HREF}>{t("去設定目標配置")}</a> {t("或改成「自己輸入」。")}
          </p>
        )}
        <details className="alloc-details" open>
          <summary>{t("通膨與匯率")}</summary>
          <div className="form-grid reb-inputs">
            {numInput(t("通膨（每年 %，0 = 不考慮）"), g.inflationPct, 2, (v) => setG({ ...g, inflationPct: v ?? 0 }), "0.5")}
            <label className="field">
              <span>{t("美元兌台幣每年變動（%，負 = 台幣升值）")}</span>
              <input
                className="text-input num"
                type="number"
                inputMode="decimal"
                min="-20"
                max="20"
                step="0.5"
                disabled={!g.fxRisk}
                value={g.fxMuPct}
                onChange={(e) => setG({ ...g, fxMuPct: Math.min(20, Math.max(-20, Number(e.target.value) || 0)) })}
              />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={g.fxRisk} onChange={(e) => setG({ ...g, fxRisk: e.target.checked })} />
            <span>{t("計入匯率風險")}</span>
          </label>
          <p className="hint">
            {t("目標金額當作「今天的錢」，圖表與機率都換成今天的購買力（通膨越高，要存的名目金額越多）。")}{" "}
            {g.fxRisk
              ? fxEst
                ? t("匯率：用近 {0} 個交易日的歷史，美元兌台幣年化波動 {1}%、和組合美元報酬的相關係數 {2}（相關為負代表美股跌時台幣常貶值，有部分抵銷效果）。", [fxEst.n, (fxEst.sigma * 100).toFixed(1), fxEst.rho.toFixed(2)])
                : fxHist === undefined
                  ? t("匯率歷史載入中…")
                  : t("沒有匯率歷史資料，暫時不計入匯率波動。")
              : t("未計入匯率：等於假設匯率永遠不變。")}
          </p>
        </details>
        <details className="alloc-details">
          <summary>{t("成本")}</summary>
          <div className="form-grid reb-inputs">
            {numInput(t("每月手續費（台幣）"), g.feePerMonth, reb.fees.usEtfFlat * usdTwd, (v) => setG({ ...g, feePerMonth: v }), "10")}
            {numInput(t("換匯成本（%）"), g.fxCostPct, 0.1, (v) => setG({ ...g, fxCostPct: v ?? 0.1 }), "0.05")}
          </div>
          <p className="hint">{t("每月手續費預設為美股 ETF 一筆手續費換成台幣；每次投入都扣換匯成本。")}</p>
        </details>
      </section>

      <section className="card" aria-labelledby="goal-result">
        <h2 id="goal-result" className="section-title">{g.label ? t("{0}：{1} 年後 {2}", [g.label, g.years, twd(g.target)]) : t("{0} 年後存到 {1}", [g.years, twd(g.target)])}</h2>
        {!ms || !res ? (
          <p className="muted empty">{target || g.assumption === "manual" ? t("載入中…") : t("請先設定目標配置或改成「自己輸入」。")}</p>
        ) : (
          <>
            <div className="goal-kpis">
              <div className="goal-kpi">
                <span className="muted small">{t("達成機率")}</span>
                <b className="goal-prob num">{(res.prob * 100).toFixed(0)}%</b>
              </div>
              <div className="goal-kpi">
                <span className="muted small">{t("中位數終值")}</span>
                <b className="num">{twd(res.p50[res.months])}</b>
              </div>
              <div className="goal-kpi">
                <span className="muted small">{t("累積投入本金")}</span>
                <b className="num">{twd(res.principal[res.months])}</b>
              </div>
            </div>
            {g.inflationPct > 0 && <p className="muted small">{t("以下金額都是今天的購買力（通膨每年 {0}%）；名目上 {1} 年後要存到 {2}。", [g.inflationPct, g.years, twd(g.target * (1 + g.inflationPct / 100) ** g.years)])}</p>}
            <GoalChart p10={res.p10} p50={res.p50} p90={res.p90} principal={res.principal} target={g.target} />
            <h3 className="alloc-sub">{t("每月需要投入多少")}</h3>
            <div className="alloc-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("想要的達成機率")}</th>
                    <th className="num">{t("每月投入（台幣）")}</th>
                    <th className="num">{t("和目前比")}</th>
                  </tr>
                </thead>
                <tbody>
                  {([50, 75, 90] as const).map((p) => (
                    <tr key={p}>
                      <td>{p}%</td>
                      <td className="num">{twd(res.required[p])}</td>
                      <td className="num">{monthly > 0 ? `${res.required[p] >= monthly ? "+" : "−"}${twd(Math.abs(res.required[p] - monthly))}` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="hint">
              {t("起始 {0}、每月 {1}、預期年報酬 {2}、年化波動 {3}；每月報酬用常態分配隨機模擬 5,000 次（固定亂數種子，同樣的輸入結果一樣）。這是根據假設算出的機率，不代表一定會發生。", [
                fmtTwdShort(initial),
                fmtTwdShort(monthly),
                `${(ms.mu * 100).toFixed(1)}%`,
                `${(ms.sigma * 100).toFixed(1)}%`,
              ])}
            </p>
          </>
        )}
      </section>
    </div>
  );
}
