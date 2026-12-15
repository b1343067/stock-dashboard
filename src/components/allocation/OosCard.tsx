// 資產配置：樣本外驗證（計算在 lib/outOfSample.ts）
// 預設收起來，展開才計算（要重新估計一次 BL 與 MVO）。
// 重點是「樣本內 → 樣本外」掉了多少：MVO 通常在樣本內最好看、樣本外掉最多（過度配適歷史）。

import Note from "../Note";
import { useMemo, useState } from "react";
import { t } from "../../lib/i18n";
import { oosVerdict, outOfSample, type OosRow } from "../../lib/outOfSample";
import type { PriceSeries, View } from "../../lib/robo";
import LabLineChart from "../lab/LabLineChart";
import OosDumbbell, { OOS_META } from "./OosDumbbell";

const NAME = Object.fromEntries(Object.entries(OOS_META).map(([k, v]) => [k, v.name])) as Record<OosRow["key"], string>;
const pct = (v: number, d = 1) => `${v >= 0 ? "" : "−"}${Math.abs(v * 100).toFixed(d)}%`;

interface Props {
  series: PriceSeries[];
  caps: Record<string, number>;
  views: View[];
  lambda: number;
  rf: number;
  days: number;
}

export default function OosCard(props: Props) {
  const [open, setOpen] = useState(false);
  const { series, caps, views, lambda, rf, days } = props;
  // 每個值分開當依賴（props 物件每次重畫都是新的）
  const r = useMemo(() => (open ? outOfSample({ series, caps, views, lambda, rf, days }) : null), [open, series, caps, views, lambda, rf, days]);
  // 使用者：「那他沒說用哪個好」→ 表格上面先給一句結論（規則和滾動回測相同）
  const v = useMemo(() => (r ? oosVerdict(r) : null), [r]);
  return (
    <details className="alloc-details" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{t("樣本外驗證：用前 60% 的日子算權重，後 40% 實際表現如何？")}</summary>
      {open && !r && <p className="muted">{t("資料不足（訓練期至少 120 天、測試期至少 60 天），無法驗證。")}</p>}
      {r && v && (
        <>
          <div className="wf-advice">
            <h4 className="alloc-sub">{t("結論：用{0}", [t(NAME[v.pick])])}</h4>
            <p>{t(v.text, v.params)}</p>
            {v.drop && <p>{t("{0} 在訓練期看起來年化 {1}，到沒看過的期間只剩 {2}：這就是「事後看很好、實際不一定」。", [t(NAME[v.drop.key]), pct(v.drop.from), pct(v.drop.to)])}</p>}
            <p className="muted small">{t("這裡只測了一段期間；要決定目標配置，以「滾動回測」（測了很多段）的建議為準。")}</p>
          </div>
          {/* 老師：多用圖。先看「練習 → 考試」掉多少，再看考試期間 100 元怎麼變 */}
          <h4 className="alloc-sub">{t("練習 vs 考試：年化報酬掉了多少？")}</h4>
          <OosDumbbell rows={r.rows} />
          <h4 className="alloc-sub">{t("考試期間：放進去的錢漲跌多少？")}</h4>
          <p className="muted small mini-howto">{t("怎麼看：假設 {0} 照各方法的配置放進去，之後不再調整。線越高＝賺越多，最右邊就是到現在的結果；手指或滑鼠移上去看每一天。", [r.testFrom])}</p>
          <LabLineChart
            label={t("樣本外累積報酬")}
            format={(v) => `${v.toFixed(1)}%`}
            zeroLine
            lines={r.rows.map((row) => ({ name: t(OOS_META[row.key].name), slot: OOS_META[row.key].slot, time: r.testTime, values: row.testCum }))}
          />
          <p className="muted small">{t("訓練期 {0} ～ {1}；測試期 {2} ～ {3}（測試期第一天收盤買進、之後不再平衡）", [r.trainFrom, r.trainTo, r.testFrom, r.testTo])}</p>
          <details className="wf-more">
          <summary>{t("看詳細數字")}</summary>
          <div className="alloc-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("組合")}</th>
                  <th className="num">{t("樣本內年化")}</th>
                  <th className="num">{t("樣本外年化")}</th>
                  <th className="num">{t("樣本外波動")}</th>
                  <th className="num">{t("樣本外夏普")}</th>
                  <th className="num">{t("樣本外最大回撤")}</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((row) => (
                  <tr key={row.key}>
                    <td>{t(NAME[row.key])}</td>
                    <td className="num">{pct(row.inSample.ann)}</td>
                    <td className="num">
                      <b>{pct(row.outSample.ann)}</b>
                    </td>
                    <td className="num">{pct(row.outSample.vol)}</td>
                    <td className="num">{row.outSample.sharpe === null ? "—" : row.outSample.sharpe.toFixed(2)}</td>
                    <td className="num">{pct(row.outSample.mdd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </details>
          <Note>
            {t("樣本內＝訓練期自己的表現（事後看一定好看）；樣本外＝沒看過的期間。MVO 直接相信歷史平均報酬，通常樣本內最好、樣本外掉最多；等權重 1/N 不用估計任何東西，是很難打敗的基準。只有一段測試期，結果受運氣影響很大。")}
          </Note>
        </>
      )}
    </details>
  );
}
