// 資產配置：滾動回測「機器人算的準不準？」（計算在 lib/walkForward.ts）
// 預設收起來；展開才下載約 10 年的價格（public/data/long/）並計算，不影響配置頁的載入速度。
// 最上面是「結論與建議」（要用哪一種配置、預期報酬能不能當真、承不承受得了），詳細數字收在下面。

import { useMemo, useState } from "react";
import type { TargetAllocation, TargetSource } from "../../lib/allocationStore";
import { t } from "../../lib/i18n";
import type { View } from "../../lib/robo";
import { GOAL_HREF } from "../../lib/route";
import { walkForward, wfAdvice, wfConclusions, type WfKey } from "../../lib/walkForward";
import LabLineChart from "../lab/LabLineChart";
import { useUsdPrices } from "./useUsdPrices";

// 顏色和權重比較圖一致：市值 s1、MVO s2、BL s3；等權重 s4
const META: Record<WfKey, { name: string; slot: "s1" | "s2" | "s3" | "s4" }> = {
  market: { name: "市值權重", slot: "s1" },
  mvo: { name: "MVO", slot: "s2" },
  bl: { name: "Black–Litterman", slot: "s3" },
  equal: { name: "等權重 1/N", slot: "s4" },
};
const pct = (v: number | null, d = 1) => (v === null ? "—" : `${v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(d)}%`);
const pp = (v: number | null) => (v === null ? "—" : (v * 100).toFixed(1));

interface Props {
  tickers: string[];
  usdTwd: number | undefined;
  caps: Record<string, number>;
  views: View[];
  lambda: number;
  rf: number;
  /** 現在（用全部估計期）算出的四種權重，和 tickers 同順序：建議的那一種可以直接存成目標配置 */
  candidates: Record<WfKey, number[]>;
  /** 現在四種方法各自的預期年化報酬與波動 */
  current: Record<WfKey, { ret: number; vol: number }>;
  savedSource: TargetSource | null;
  profile: string | null;
  onSave: (t: TargetAllocation) => void;
  /** 建議前檢查沒通過：暫停「存成目標配置」 */
  locked?: boolean;
}

export default function WalkForwardCard(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="alloc-details wf" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{t("📉 回測：機器人算的準不準？看完告訴你要怎麼做")}</summary>
      {open && <WalkForwardBody {...props} />}
    </details>
  );
}

function WalkForwardBody({ tickers, usdTwd, caps, views, lambda, rf, candidates, current, savedSource, profile, onSave, locked = false }: Props) {
  const [saved, setSaved] = useState(false);
  const [years, setYears] = useState<3 | 5>(3);
  const prices = useUsdPrices(tickers, usdTwd, true);
  const r = useMemo(
    () => (prices && prices.series.length >= 2 ? walkForward({ series: prices.series, caps, views, lambda, rf, windowDays: years * 252 }) : null),
    [prices, caps, views, lambda, rf, years],
  );
  if (!prices) return <p className="muted empty">{t("載入中…")}</p>;
  return (
    <>
      <p className="muted small">
        {t("每一季（63 個交易日）只用「當天以前」的價格重新估計、照建議的權重買進持有到下一季，換倉扣 0.1% 交易成本；再把每次預測的年化報酬與波動，和之後 12 個月實際發生的比較。")}
      </p>
      <div className="field alloc-years">
        <span>{t("每次估計用最近幾年")}</span>
        <div className="segmented" role="radiogroup" aria-label={t("每次估計用最近幾年")}>
          {([3, 5] as const).map((y) => (
            <button key={y} type="button" role="radio" aria-checked={years === y} className={years === y ? "active" : ""} onClick={() => setYears(y)}>
              {t("近 {0} 年", [y])}
            </button>
          ))}
        </div>
      </div>
      {!r ? (
        <p className="muted">{t("資料不足：估計期之後至少要有一季的資料。")}</p>
      ) : (
        <>
          <Advice
            r={r}
            tickers={tickers}
            candidates={candidates}
            current={current}
            isSaved={saved || savedSource === wfAdvice(r).pick}
            locked={locked}
            onSave={(pick) => {
              const w = candidates[pick];
              onSave({ weights: Object.fromEntries(tickers.map((tk, i) => [tk, w[i]])), source: pick, profile, savedAt: new Date().toISOString().slice(0, 10) });
              setSaved(true);
            }}
          />
          <details className="wf-more">
          <summary>{t("看詳細數字（累積報酬圖、預測 vs 實際）")}</summary>
          <p className="muted small">{t("樣本外期間 {0} ～ {1}，共換倉 {2} 次。", [r.from, r.to, r.rebalances])}</p>
          {prices.shortHistory.length > 0 && <p className="warn-text small">{t("這些資產沒有 10 年資料，所有資產對齊到共同日期，期間會變短：{0}", [prices.shortHistory.join("、")])}</p>}
          <LabLineChart
            label={t("滾動回測累積報酬")}
            format={(v) => `${v.toFixed(1)}%`}
            zeroLine
            lines={r.strategies.map((s) => ({ name: t(META[s.key].name), slot: META[s.key].slot, time: r.time, values: s.cum }))}
          />
          <h4 className="alloc-sub">{t("實際結果（扣交易成本）")}</h4>
          <div className="alloc-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("組合")}</th>
                  <th className="num">{t("年化報酬")}</th>
                  <th className="num">{t("波動")}</th>
                  <th className="num">{t("夏普值")}</th>
                  <th className="num">{t("最大回撤")}</th>
                  <th className="num">{t("每季週轉率")}</th>
                </tr>
              </thead>
              <tbody>
                {r.strategies.map((s) => (
                  <tr key={s.key}>
                    <td>{t(META[s.key].name)}</td>
                    <td className="num">{pct(s.metrics.ann)}</td>
                    <td className="num">{pct(s.metrics.vol)}</td>
                    <td className="num">{s.metrics.sharpe === null ? "—" : s.metrics.sharpe.toFixed(2)}</td>
                    <td className="num">{pct(s.metrics.mdd)}</td>
                    <td className="num">{pct(s.avgTurnover, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h4 className="alloc-sub">{t("機器人的預測 vs 之後 12 個月實際（{0} 次）", [r.strategies[0].forecast.n])}</h4>
          <div className="alloc-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("組合")}</th>
                  <th className="num">{t("預測報酬")}</th>
                  <th className="num">{t("實際報酬")}</th>
                  <th className="num">{t("報酬誤差（百分點）")}</th>
                  <th className="num">{t("相關係數")}</th>
                  <th className="num">{t("預測波動")}</th>
                  <th className="num">{t("實際波動")}</th>
                  <th className="num">{t("波動誤差（百分點）")}</th>
                </tr>
              </thead>
              <tbody>
                {r.strategies.map((s) => (
                  <tr key={s.key}>
                    <td>{t(META[s.key].name)}</td>
                    <td className="num">{pct(s.forecast.predRet)}</td>
                    <td className="num">{pct(s.forecast.realRet)}</td>
                    <td className="num">
                      <b>{pp(s.forecast.retMae)}</b>
                    </td>
                    <td className="num">{s.forecast.retCorr === null ? "—" : s.forecast.retCorr.toFixed(2)}</td>
                    <td className="num">{pct(s.forecast.predVol)}</td>
                    <td className="num">{pct(s.forecast.realVol)}</td>
                    <td className="num">
                      <b>{pp(s.forecast.volMae)}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="alloc-insights">
            {wfConclusions(r).map((c, i) => (
              <li key={i}>{t(c.text, c.params)}</li>
            ))}
          </ul>
          <p className="hint">
            {t("預測和實際都是「平均每一次」：誤差是每次預測和實際差多少的平均（不看正負）。12 個月的預測期每季取一次，前後重疊，相關係數只能當參考。限制：資產是現在挑的（存活者偏誤）、市值權重用現在的市值（前視偏誤）、只有一段歷史。結論：預期報酬只能當作「假設」，不要當成會實現的數字；風險的估計比較可靠。")}
          </p>
          </details>
        </>
      )}
    </>
  );
}

function Advice({ r, tickers, candidates, current, isSaved, onSave, locked }: { r: NonNullable<ReturnType<typeof walkForward>>; tickers: string[]; candidates: Props["candidates"]; current: Props["current"]; isSaved: boolean; onSave: (pick: Exclude<WfKey, "market">) => void; locked: boolean }) {
  const a = wfAdvice(r);
  const name = t(META[a.pick].name);
  const now = current[a.pick];
  // 權重預覽：1% 以上的，大的在前
  const weights = tickers
    .map((tk, i) => [tk, candidates[a.pick][i]] as const)
    .filter(([, w]) => w >= 0.01)
    .sort((x, y) => y[1] - x[1])
    .map(([tk, w]) => `${tk} ${(w * 100).toFixed(0)}%`)
    .join(" · ");
  return (
    <div className="wf-advice">
      <h4 className="alloc-sub">{t("結論與建議")}</h4>
      <ol className="wf-steps">
        <li>
          <b>{t("① 目標配置：建議用 {0}", [name])}</b>
          <p>{t(a.reason.text, a.reason.params)}</p>
          <p className="muted small num">{weights}</p>
          {isSaved ? (
            <p className="wf-done">{t("✓ 你目前的目標配置就是 {0}（再平衡、目標試算都會用它）", [name])}</p>
          ) : (
            <button type="button" className="btn-primary" onClick={() => onSave(a.pick)} disabled={locked} title={locked ? t("建議前檢查沒通過，先暫停") : undefined}>
              {t("用 {0} 存成我的目標配置", [name])}
            </button>
          )}
        </li>
        <li>
          <b>{t("② 預期報酬：只能當參考")}</b>
          <p>
            {a.retErr === null
              ? t("{0} 現在預測年化報酬 {1}；資料不夠長，還無法比對過去的預測誤差。", [name, pct(now.ret)])
              : t("{0} 現在預測年化報酬 {1}，但過去同樣的預測和之後 12 個月實際平均差 {2} 個百分點。做目標試算時別只看中位數，看「75%／90% 機率」需要每月投入多少比較保險。", [name, pct(now.ret), pp(a.retErr)])}
          </p>
          <a href={GOAL_HREF}>{t("去目標試算 →")}</a>
        </li>
        <li>
          <b>{t("③ 風險：可以參考")}</b>
          <p>
            {t("{0} 現在預測年化波動 {1}{2}；回測期間最大曾經跌了 {3}。如果跌這麼多你會想賣掉，請回到上面的風險屬性問卷，選保守一點的答案。", [
              name,
              pct(now.vol),
              a.volErr === null ? "" : t("（過去平均只差 {0} 個百分點）", [pp(a.volErr)]),
              pct(-a.mdd),
            ])}
          </p>
        </li>
      </ol>
    </div>
  );
}
