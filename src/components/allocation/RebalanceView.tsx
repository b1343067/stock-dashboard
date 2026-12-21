// 再平衡（#/allocation/rebalance）：用投資組合裡的「核心」持股對照目標配置，算出要買賣什麼
// 計算都在 lib/rebalance.ts（規則與成本控制的說明也在那裡），這裡只負責顯示與存檔。
// 設定、紀錄存在 localStorage（allocation:rebalance、allocation:history），不會送出去。

import Note from "../Note";
import { useMemo, useState } from "react";
import { KEY_REBALANCE, KEY_HISTORY, type TargetAllocation } from "../../lib/allocationStore";
import { fmtPct } from "../../lib/format";
import { t } from "../../lib/i18n";
import { newHoldingId } from "../../lib/portfolio";
import { splitsOf } from "../../lib/corporateActions";
import { KEY_HOLDINGS, KEY_TX, loadHoldings, loadMode, loadStoredHoldings, loadTransactions } from "../../lib/portfolioStore";
import {
  adviseRebalance,
  applyTradesToHoldings,
  bandOf,
  bandRange,
  currentDrift,
  legacyRebalancePlan,
  nextCheckDate,
  planRebalance,
  portfolioStats,
  sanitizeHistory,
  sanitizeRebalanceSettings,
  tradeFee,
  tradesToTransactions,
  weightsOf,
  type RebalanceAsset,
  type RebalanceRecord,
  type RebalanceSettings,
} from "../../lib/rebalance";
import { alignCloses, estimate } from "../../lib/robo";
import { ALLOCATION_HREF } from "../../lib/route";
import { readStorage, writeStorage } from "../../lib/storage";
import { newTxId } from "../../lib/transactions";
import type { IndexData } from "../../lib/types";
import BacktestCard from "./BacktestCard";
import HistoryCard from "./HistoryCard";
import RebalanceSettingsForm, { DEST_LABEL, RULE_LABEL } from "./RebalanceSettingsForm";
import { coreTarget, dropFromTarget } from "../../lib/buckets";
import { loadBucketCashTwd } from "../../lib/bucketStore";
import { useUsdPrices } from "./useUsdPrices";

interface Props {
  index: IndexData | null;
  target: TargetAllocation | null;
  /** 估計期（年）：預期報酬與波動用最近幾年的資料 */
  years: number;
  /** 一鍵把衛星股票從目標拿掉並存起來（使用者覺得回配置頁重新走一遍「很多步驟、看不懂」） */
  onSaveTarget?: (t: TargetAllocation) => void;
}

const usd = (v: number, d = 0) => `US$ ${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const pp = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}`;
const today = () => new Date().toISOString().slice(0, 10);

function usePersisted<T>(key: string, sanitize: (raw: unknown) => T) {
  const [value, setValue] = useState<T>(() => sanitize(readStorage<unknown>(key, null)));
  const set = (v: T) => {
    setValue(v);
    writeStorage(key, v);
  };
  return [value, set] as const;
}

export default function RebalanceView({ index, target: savedTarget, years, onSaveTarget }: Props) {
  // 先把第一版存在再平衡設定裡的避險現金搬走（要在讀再平衡設定之前，否則舊值會被寫回去）
  useState(() => loadBucketCashTwd(index?.fx?.USDTWD ?? 32));
  const [s, setS] = usePersisted<RebalanceSettings>(KEY_REBALANCE, sanitizeRebalanceSettings);
  const [history, setHistory] = usePersisted<RebalanceRecord[]>(KEY_HISTORY, sanitizeHistory);
  const [held, setHeld] = useState(() => loadHoldings(splitsOf(index)));
  const [applyToPortfolio, setApplyToPortfolio] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const usdTwd = index?.fx?.USDTWD && index.fx.USDTWD > 0 ? index.fx.USDTWD : 32;
  const quote = useMemo(() => new Map((index?.tickers ?? []).map((x) => [x.symbol, x])), [index]);
  const priceUsd = (sym: string) => {
    const q = quote.get(sym);
    return q ? (q.currency === "TWD" ? q.lastClose / usdTwd : q.lastClose) : null;
  };

  // 核心持股（同一檔有好幾筆就加起來）；短線不納入
  const core = useMemo(() => {
    const m = new Map<string, number>();
    for (const h of held.holdings) if (h.type === "core") m.set(h.symbol, (m.get(h.symbol) ?? 0) + h.shares);
    return m;
  }, [held]);
  // 再平衡只管核心：目標裡被你標成衛星（短線）的股票拿掉（不然衛星的 NVDA 會被當成 0 股，一直叫你買）
  const ct = useMemo(() => (savedTarget && !held.isSample ? coreTarget(savedTarget.weights, held.holdings) : null), [savedTarget, held]);
  const target = useMemo(
    () => (savedTarget && ct ? (ct.weights ? { ...savedTarget, weights: ct.weights } : null) : savedTarget),
    [savedTarget, ct],
  );
  const dropped = ct?.dropped ?? [];
  const targetSyms = useMemo(() => (target ? Object.keys(target.weights) : []), [target]);
  const noPrice = targetSyms.filter((k) => priceUsd(k) === null);
  const outside = [...core.entries()].filter(([k]) => !targetSyms.includes(k)).map(([k, sh]) => ({ symbol: k, value: sh * (priceUsd(k) ?? 0) }));
  const shortValue = held.holdings.filter((h) => h.type === "short").reduce((a, h) => a + h.shares * (priceUsd(h.symbol) ?? 0), 0);

  // 價格歷史：判斷 ETF（手續費不同）、估計報酬與風險、回測
  const prices = useUsdPrices(targetSyms, index?.fx?.USDTWD, years === 10);
  const assets: RebalanceAsset[] = useMemo(
    () =>
      targetSyms
        .filter((k) => priceUsd(k) !== null)
        .map((k) => ({
          symbol: k,
          currency: quote.get(k)!.currency,
          isEtf: prices?.info[k]?.quoteType === "ETF",
          priceUsd: priceUsd(k)!,
          shares: core.get(k) ?? 0,
          target: target!.weights[k],
          // 市場衝擊模型用的流動性（近 20 天）
          ...(prices?.stats[k] ?? {}),
        })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [targetSyms, quote, core, prices, target, usdTwd],
  );

  const contribUsd = s.contributionCurrency === "TWD" ? s.contribution / usdTwd : s.contribution;
  const newCash = contribUsd + s.cashUsd;
  // 累積的現金已經在帳戶裡：算目前權重時放進分母（現金也是一類資產）
  const plan = useMemo(() => (assets.length ? planRebalance(assets, newCash, s, usdTwd, s.cashUsd) : null), [assets, newCash, s, usdTwd]);
  const drift = currentDrift(Object.fromEntries(assets.map((a) => [a.symbol, a.target])), Object.fromEntries(assets.map((a) => [a.symbol, a.shares * a.priceUsd])), s, s.cashUsd);

  // 預期報酬與風險（近幾年的歷史資料），用來比較再平衡前後
  const est = useMemo(() => {
    if (!prices || assets.length === 0) return null;
    const order = assets.map((a) => prices.series.find((x) => x.symbol === a.symbol));
    if (order.some((x) => !x)) return null;
    const al = alignCloses(order as NonNullable<(typeof order)[number]>[], years * 252);
    if (al.dates.length < 60) return null;
    return { ...estimate(al.closes), ...al };
  }, [prices, assets, years]);
  const rf = typeof index?.riskFree === "number" ? index.riskFree : 0.02;

  const stats = useMemo(() => {
    if (!plan || !est) return null;
    const total = plan.valuesBefore.reduce((a, b) => a + b, 0) + plan.newCash;
    const wb = weightsOf(plan.valuesBefore, plan.newCash);
    const before = portfolioStats(wb, est.annRet, est.annCov, rf, total > 0 ? plan.newCash / total : 0);
    const totalAfter = plan.valuesAfter.reduce((a, b) => a + b, 0) + plan.leftoverCash;
    const after = portfolioStats(plan.after, est.annRet, est.annCov, rf, totalAfter > 0 ? plan.leftoverCash / totalAfter : 0);
    return { before, after, total };
  }, [plan, est, rf]);

  if (!target) {
    return (
      <section className="card">
        {dropped.length > 0 && <p className="warn-text">{t("目標配置裡的資產都是你的衛星持股（{0}），再平衡只管核心。", [dropped.join("、")])}</p>}
        <p>{t("還沒有目標配置。請先到「配置」分頁算出配置並按「儲存為我的目標配置」。")}</p>
        <a className="btn-primary btn-link-as-button" href={ALLOCATION_HREF}>
          {t("去設定目標配置")}
        </a>
      </section>
    );
  }

  const last = history.length ? history[history.length - 1].date : null;
  const next = nextCheckDate(last, s.frequency, today());
  const due = next <= today();
  const maxDev = (w: number[]) => Math.max(0, ...assets.map((_, i) => Math.abs(w[i] - (plan?.targets[i] ?? 0)))) * 100;
  // 建議「新買」的股票（核心裡現在 0 股）：使用者可能根本不想持有，給一鍵拿掉的按鈕
  const newBuys = plan ? [...new Set(plan.trades.filter((x) => x.side === "buy" && !(core.get(x.symbol) ?? 0)).map((x) => x.symbol))] : [];
  const advice = plan && stats ? adviseRebalance({ totalFee: plan.totalCost, totalValue: stats.total, volBefore: stats.before.vol, volAfter: stats.after.vol, tradeCount: plan.trades.length, emergency: drift.emergency }, s) : null;
  // 混合式、日曆式只在檢查日交易（超過緊急門檻例外）；門檻式隨時檢查
  const notDue = s.rule !== "threshold" && !due && !drift.emergency;
  // 原本版本的「方案 A」（依缺口比例分配到每一檔）要交易幾筆、手續費多少：和現在的做法比較
  const legacy = plan
    ? (() => {
        const l = legacyRebalancePlan(Object.fromEntries(assets.map((a, i) => [a.symbol, plan.valuesBefore[i]])), assets.map((a) => a.target), assets.map((a) => a.symbol), plan.newCash);
        const idx = l.buyA.map((v, i) => [v, i] as const).filter(([v]) => v > 0.5);
        return { n: idx.length, fee: idx.reduce((acc, [v, i]) => acc + tradeFee(assets[i], "buy", v, s.fees, usdTwd), 0) };
      })()
    : null;

  const record = () => {
    if (!plan) return;
    const date = today();
    const rec: RebalanceRecord = {
      id: `r${Date.now().toString(36)}`,
      date,
      mode: s.mode,
      trades: plan.trades,
      totalFeeUsd: plan.totalCost,
      totalValueUsd: plan.valuesAfter.reduce((a, b) => a + b, 0) + plan.leftoverCash,
      maxDevBefore: maxDev(plan.before),
      maxDevAfter: maxDev(plan.after),
    };
    setHistory([...history, rec]);
    // 沒用完的錢變成「累積的現金」，下次一起投入
    setS({ ...s, cashUsd: Math.round(plan.leftoverCash * 100) / 100 });
    const currencyOf = (sym: string) => quote.get(sym)?.currency ?? (/\.TWO?$/.test(sym) ? "TWD" : "USD");
    if (applyToPortfolio && !held.isSample) {
      if (loadMode() === "transactions") writeStorage(KEY_TX, [...loadTransactions(), ...tradesToTransactions(plan.trades, date, currencyOf, usdTwd, newTxId)]);
      else writeStorage(KEY_HOLDINGS, applyTradesToHoldings(loadStoredHoldings().holdings, plan.trades, currencyOf, usdTwd, newHoldingId));
      setHeld(loadHoldings(splitsOf(index)));
    }
    setSaved(date);
  };

  return (
    <div className="alloc">
      {dropped.length > 0 && (
        <div className="banner reb-dropped" role="status">
          <span>{t("{0} 是你自己操盤的衛星，再平衡不會叫你買賣它。", [dropped.join("、")])}</span>
          {onSaveTarget && ct?.weights && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => onSaveTarget({ ...savedTarget!, weights: ct.weights!, source: "manual", savedAt: today() })}
            >
              {t("從目標拿掉 {0}", [dropped.join("、")])}
            </button>
          )}
        </div>
      )}
      {drift.emergency && (
        <div className="banner reb-alert" role="alert">
          <b>{t("⚠️ 偏離超過緊急門檻（±{0} 個百分點）", [s.emergencyPct])}</b>
          <span>
            {drift.rows
              .filter((r) => r.status === "emergency")
              .map((r) => `${r.symbol} ${pp(r.dev)}`)
              .join("、")}
          </span>
        </div>
      )}

      <section className="card">
        <div className="reb-status">
          <div>
            <span className="muted small">{t("上次再平衡")}</span>
            <b>{last ?? t("還沒有")}</b>
          </div>
          <div>
            <span className="muted small">{t("下次建議檢查")}</span>
            <b className={due ? "warn-text" : ""}>
              {next}
              {due && ` ${t("（到了）")}`}
            </b>
          </div>
          <div>
            <span className="muted small">{t("核心持股（目標內）")}</span>
            <b className="num">{usd(drift.holdings)}</b>
          </div>
          <div>
            <span className="muted small">{t("可投入的新資金")}</span>
            <b className="num">{usd(newCash)}</b>
          </div>
        </div>
        <Note>
          {t("只計算投資組合裡標記為「核心」的部位；短線部位（{0}）照原本的停損停利規則，不納入。平常只在超過緊急門檻時提醒。", [usd(shortValue)])}
        </Note>
        {held.isSample && <p className="hint">{t("目前是範例持股。")}</p>}
        {outside.length > 0 && (
          <p className="small">
            {t("不在目標配置裡的核心持股（不買不賣）：{0}", [outside.map((o) => `${o.symbol} ${usd(o.value)}`).join("、")])}
          </p>
        )}
        {noPrice.length > 0 && <p className="warn-text small">{t("沒有價格、無法計算：{0}", [noPrice.join("、")])}</p>}
      </section>

      <PolicyCard s={s} />

      <section className="card" aria-labelledby="reb-input">
        <h2 id="reb-input" className="section-title">{t("這次要怎麼做")}</h2>
        <div className="segmented" role="radiogroup" aria-label={t("再平衡方式")}>
          {(["cash", "full"] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={s.mode === m} className={s.mode === m ? "active" : ""} onClick={() => setS({ ...s, mode: m })}>
              {m === "cash" ? t("只用新資金（不賣）") : t("完整再平衡（可以賣）")}
            </button>
          ))}
        </div>
        <div className="form-grid reb-inputs">
          <label className="field">
            <span>{t("這個月投入")}</span>
            <div className="reb-money">
              <input
                className="text-input num"
                type="number"
                inputMode="decimal"
                min="0"
                step="1000"
                value={s.contribution}
                onChange={(e) => setS({ ...s, contribution: Math.max(0, Number(e.target.value) || 0) })}
              />
              <select aria-label={t("幣別")} value={s.contributionCurrency} onChange={(e) => setS({ ...s, contributionCurrency: e.target.value === "USD" ? "USD" : "TWD" })}>
                <option value="TWD">TWD</option>
                <option value="USD">USD</option>
              </select>
            </div>
          </label>
          <label className="field">
            <span>{t("累積的現金（配息、上次沒買完的，美元）")}</span>
            <input className="text-input num" type="number" inputMode="decimal" min="0" step="10" value={s.cashUsd} onChange={(e) => setS({ ...s, cashUsd: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
        </div>
        <RebalanceSettingsForm s={s} symbols={assets.map((a) => a.symbol)} onChange={setS} />
      </section>

      {plan && (
        <>
          <section className="card" aria-labelledby="reb-drift">
            <h2 id="reb-drift" className="section-title">{t("目前權重 vs 目標")}</h2>
            <div className="alloc-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("資產")}</th>
                    <th className="num">{t("市值")}</th>
                    <th className="num">{t("目前")}</th>
                    <th className="num">{t("目標")}</th>
                    <th className="num">{t("偏離（百分點）")}</th>
                    <th className="num">{t("容忍區間")}</th>
                    <th>{t("狀態")}</th>
                  </tr>
                </thead>
                <tbody>
                  {drift.rows.map((r, i) => {
                    const b = s.rule === "calendar" ? { abs: 0, rel: 0 } : bandOf(r.symbol, r.target, s);
                    return (
                      <tr key={r.symbol}>
                        <td>{r.symbol}</td>
                        <td className="num">{usd(plan.valuesBefore[i])}</td>
                        <td className="num">{fmtPct(r.weight * 100, 1)}</td>
                        <td className="num">{fmtPct(r.target * 100, 1)}</td>
                        <td className="num">{pp(r.dev)}</td>
                        <td className="num">{bandRange(r.target, b).map((x) => `${(x * 100).toFixed(1)}%`).join(" ～ ")}</td>
                        <td>
                          <span className={`reb-badge reb-${r.status}`}>{r.status === "ok" ? t("區間內") : r.status === "drift" ? t("偏離") : t("緊急")}</span>
                        </td>
                      </tr>
                    );
                  })}
                  {/* 現金也是一類資產：不可以漏算，Σ 權重 = 100% */}
                  <tr className="reb-cash-row">
                    <td>{t("現金（累積）")}</td>
                    <td className="num">{usd(s.cashUsd)}</td>
                    <td className="num">{fmtPct(drift.cash.weight * 100, 1)}</td>
                    <td className="num">{fmtPct(drift.cash.target * 100, 1)}</td>
                    <td className="num">{pp(drift.cash.dev)}</td>
                    <td className="num">—</td>
                    <td></td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr>
                    <td>{t("合計")}</td>
                    <td className="num">{usd(drift.total)}</td>
                    <td className="num">{fmtPct((drift.rows.reduce((a, r) => a + r.weight, 0) + drift.cash.weight) * 100, 1)}</td>
                    <td className="num">{fmtPct((drift.rows.reduce((a, r) => a + r.target, 0) + drift.cash.target) * 100, 1)}</td>
                    <td colSpan={3}></td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <Note>
              {t("實際權重 = 市值 ÷ 組合總市值（核心持股（目標內）＋累積現金），偏離用「百分點」表示。容忍區間取絕對門檻與相對門檻中比較窄的那個（任一超過就算越線）。")}
              {s.rule === "calendar" && " " + t("日曆式不看容忍區間：到檢查日就調回目標。")}
            </Note>
          </section>

          <section className="card" aria-labelledby="reb-plan">
            <h2 id="reb-plan" className="section-title">{t("建議的交易")}</h2>
            {plan.trades.length === 0 ? (
              <p className="muted">{t("這次不需要交易。")}</p>
            ) : (
              <div className="alloc-scroll">
                <table className="data-table reb-plan">
                  <thead>
                    <tr>
                      <th>{t("資產")}</th>
                      <th>{t("動作")}</th>
                      <th className="num">{t("股數")}</th>
                      <th className="num">{t("價格（美元）")}</th>
                      <th className="num">{t("金額")}</th>
                      <th className="num">{t("手續費")}</th>
                      <th className="num">{t("價差＋衝擊")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.trades.map((tr) => (
                      <tr key={tr.symbol}>
                        <td>{tr.symbol}</td>
                        <td>
                          <span className={`reb-badge reb-${tr.side}`}>{tr.side === "buy" ? t("買進") : t("賣出")}</span>
                        </td>
                        <td className="num">{tr.shares}</td>
                        <td className="num">{tr.priceUsd.toFixed(2)}</td>
                        <td className="num">{usd(tr.amountUsd)}</td>
                        <td className="num">{usd(tr.feeUsd, 2)}</td>
                        <td className="num">{usd((tr.spreadUsd ?? 0) + (tr.impactUsd ?? 0), 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={4}>{t("合計（{0} 筆）", [plan.trades.length])}</td>
                      <td className="num">{usd(plan.trades.reduce((a, x) => a + x.amountUsd, 0))}</td>
                      <td className="num">{usd(plan.totalFee, 2)}</td>
                      <td className="num">{usd(plan.totalCost - plan.totalFee, 2)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
            {plan.trades.length > 0 && (
              <p className="small reb-turnover">
                {t("週轉率：單邊 {0}、雙邊 {1}・全部成本 {2}（{3} bps）", [
                  fmtPct(plan.turnoverOneWay * 100, 2),
                  fmtPct(plan.turnoverTwoWay * 100, 2),
                  usd(plan.totalCost, 2),
                  plan.costBps.toFixed(2),
                ])}
              </p>
            )}
            {onSaveTarget && target && newBuys.length > 0 && (
              <div className="reb-skip-buy">
                <span className="small">{t("不想買？一鍵從目標拿掉：")}</span>
                {newBuys.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    className="btn-ghost"
                    onClick={() => {
                      const w = dropFromTarget(target.weights, [sym]);
                      if (w) onSaveTarget({ ...savedTarget!, weights: w, source: "manual", savedAt: today() });
                    }}
                  >
                    {t("拿掉 {0}", [sym])}
                  </button>
                ))}
              </div>
            )}
            {notDue && plan.trades.some((x) => x.side === "sell") && <p className="warn-text small">{t("還沒到檢查日：{0}只在檢查日（{1}）交易，除非超過緊急門檻。這次可以只投入新資金。", [t(RULE_LABEL[s.rule]), next])}</p>}
            <ul className="reb-notes small">
              <li>{t("剩下的現金：{0}（整股無條件捨去後沒用完的錢，會累積到下次）", [usd(plan.leftoverCash, 2)])}</li>
              {plan.skipped
                .filter((x) => x.reason === "fee")
                .map((x) => (
                  <li key={`f${x.symbol}`}>{t("{0}：只需要 {1}，交易成本超過 {2}%，累積到下次再{3}", [x.symbol, usd(x.amountUsd), s.minTradeFeePct, x.side === "buy" ? t("買") : t("賣")])}</li>
                ))}
              {plan.skipped
                .filter((x) => x.reason === "share")
                .map((x) => (
                  <li key={`s${x.symbol}`}>{t("{0}：金額不到一股", [x.symbol])}</li>
                ))}
              {s.mode === "cash" && plan.stillOut.length > 0 && <li className="warn-text">{t("只用新資金拉不回容忍區間：{0}。可以改用「完整再平衡」。", [plan.stillOut.join("、")])}</li>}
              {s.mode === "full" && plan.noSellNeeded && <li>{t("全部在容忍區間內，不需要賣出，只投入新資金。")}</li>}
              {legacy && legacy.n > plan.trades.length && (
                <li>{t("如果照原本「依缺口比例分到每一檔」的做法，要交易 {0} 筆、手續費約 {1}；現在的做法 {2} 筆、{3}。", [legacy.n, usd(legacy.fee, 2), plan.trades.length, usd(plan.totalFee, 2)])}</li>
              )}
            </ul>
          </section>

          <section className="card" aria-labelledby="reb-cost">
            <h2 id="reb-cost" className="section-title">{t("成本效益")}</h2>
            {!stats ? (
              <p className="muted empty">{t("載入中…")}</p>
            ) : (
              <>
                <div className="alloc-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th></th>
                        <th className="num">{t("預期報酬")}</th>
                        <th className="num">{t("波動")}</th>
                        <th className="num">{t("夏普值")}</th>
                        <th className="num">{t("最大偏離（百分點）")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(
                        [
                          [t("再平衡前（新資金還沒投入）"), stats.before, maxDev(weightsOf(plan.valuesBefore, plan.newCash))],
                          [t("再平衡後"), stats.after, maxDev(plan.after)],
                        ] as const
                      ).map(([name, st, dev]) => (
                        <tr key={name}>
                          <td>{name}</td>
                          <td className="num">{fmtPct(st.ret * 100, 2)}</td>
                          <td className="num">{fmtPct(st.vol * 100, 2)}</td>
                          <td className="num">{st.sharpe === null ? "—" : st.sharpe.toFixed(2)}</td>
                          <td className="num">{dev.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="small">
                  {t("波動變化 {0} 個百分點・全部成本 {1}（佔總資產 {2}）", [
                    pp(stats.after.vol - stats.before.vol),
                    usd(plan.totalCost, 2),
                    fmtPct(stats.total > 0 ? (plan.totalCost / stats.total) * 100 : 0, 3),
                  ])}
                </p>
                {advice && (
                  <div className={`reb-advice reb-advice-${advice}`} role="status">
                    {advice === "go"
                      ? drift.emergency
                        ? t("建議執行：有資產超過緊急門檻。")
                        : t("建議執行：成本在可以接受的範圍內。")
                      : advice === "skip"
                        ? t("建議這次不動：交易成本佔總資產超過 {0}%，但波動只降低不到 {1} 個百分點，可以累積到下次。", [s.costThresholdPct, s.minImprovePct])
                        : t("這次不需要交易。")}
                  </div>
                )}
                <Note>{t("預期報酬與波動用近 {0} 年的歷史資料估計（年化），現金視為無風險；只是模型的估計，不代表未來。", [years])}</Note>
              </>
            )}
            {plan.trades.length > 0 && (
              <div className="reb-record">
                <label className="small">
                  <input type="checkbox" checked={applyToPortfolio} disabled={held.isSample} onChange={(e) => setApplyToPortfolio(e.target.checked)} />{" "}
                  {held.isSample ? t("範例持股不會被修改") : loadMode() === "transactions" ? t("同時寫進交易紀錄") : t("同時更新投資組合的持股股數")}
                </label>
                <button type="button" className="btn-primary" onClick={record}>
                  {t("我已照這個建議下單")}
                </button>
                {saved && <span className="small muted">{t("已記錄（{0}）", [saved])}</span>}
              </div>
            )}
          </section>
        </>
      )}

      <HistoryCard history={history} onChange={setHistory} />

      {est && assets.length > 0 && (
        <BacktestCard
          dates={est.dates}
          closes={est.closes}
          assets={assets}
          initialUsd={drift.total > 0 ? drift.total : 10000}
          monthlyUsd={contribUsd}
          settings={s}
          usdTwd={usdTwd}
        />
      )}
    </div>
  );
}

/**
 * 我的再平衡政策：把所有參數寫成一張「政策文件」（課程：單位、檢查頻率、越線判定、交易目的地都要寫清楚）
 */
function PolicyCard({ s }: { s: RebalanceSettings }) {
  const freq = s.frequency === "quarterly" ? t("每季") : t("每月");
  const rows: [string, string][] = [
    [t("規則"), `${t(RULE_LABEL[s.rule])}${s.rule === "threshold" ? "" : `・${freq}`}`],
    [
      t("越線判定"),
      s.rule === "calendar"
        ? t("不看容忍區間，到檢查日就交易")
        : t("絕對 ±{0} 個百分點、或相對 ±{1}%（目標權重的比例），任一超過就算越線", [s.absPct, s.relPct]),
    ],
    [t("緊急門檻"), t("±{0} 個百分點：不管規則，頁面最上方用紅色提醒", [s.emergencyPct])],
    [t("交易目的地"), t(DEST_LABEL[s.destination], [s.partialPct])],
    [t("新資金"), t("先買最低於目標的資產；新資金拉不回區間時（完整再平衡）才賣超配最多的")],
    [t("現金"), t("目標 {0}%；現金也算進組合總市值", [s.cashTargetPct])],
    [t("成本假設"), t("手續費（美股 ETF 每筆 {0} 美元、個股 {1}%）＋價差與滑價（ETF {2} bps、個股 {3} bps）＋市場衝擊（k = {4}）", [s.fees.usEtfFlat, s.fees.usStockPct, s.spreadBpsEtf, s.spreadBpsStock, s.impactCoef])],
    [t("成本控制"), t("單筆成本超過金額 {0}% 不交易；全部成本超過總資產 {1}% 且波動改善不到 {2} 個百分點 → 這次不動", [s.minTradeFeePct, s.costThresholdPct, s.minImprovePct])],
    [t("口徑"), t("權重分母 = 核心持股（目標內）＋累積現金；週轉率：單邊 =（買＋賣）÷ 2 ÷ 總值、雙邊 =（買＋賣）÷ 總值")],
  ];
  return (
    <section className="card" aria-labelledby="reb-policy">
      <h2 id="reb-policy" className="section-title">{t("我的再平衡政策")}</h2>
      <dl className="reb-policy">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <Note>{t("在下面的「設定」調整；回測可以比較不同規則與目的地的成本和效果。")}</Note>
    </section>
  );
}
