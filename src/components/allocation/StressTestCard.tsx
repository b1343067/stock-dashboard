// 資產配置：壓力測試（計算在 lib/stressTest.ts）
// 預設收起來；展開才讀約 10 年的價格（要重播 2018、2020 的情境）並計算。
// 每個情境 × 每個組合（我的組合、目標配置、建議）的虧損，超過風險屬性能承受的程度會標示 ⚠（不用紅綠，避免和漲跌色混淆）。

import Note from "../Note";
import { useEffect, useMemo, useState } from "react";
import { t } from "../../lib/i18n";
import { LOSS_TOLERANCE, runStress, type AssetInfo } from "../../lib/stressTest";
import { useUsdPrices } from "./useUsdPrices";
import StressBars from "./StressBars";

interface Props {
  /** 組合名稱（中文原文）→ {代號: 權重} */
  portfolios: Record<string, Record<string, number>>;
  info: Record<string, AssetInfo>;
  usdTwd: number | undefined;
  profile: string | null;
  /** 算完後把「建議的組合」每個情境的虧損回報給頁面（建議前檢查、建議單會用到） */
  onResult?: (rows: { name: string; loss: number }[]) => void;
  /** 建議的組合是哪一個（portfolios 的 key） */
  suggestedKey: string;
}

export default function StressTestCard(props: Props & { defaultOpen?: boolean }) {
  // 導覽模式一進到這一步就展開（使用者已經按了「下一步」，不用再點一次）
  const [open, setOpen] = useState(props.defaultOpen ?? false);
  return (
    <details className="alloc-details stress" open={props.defaultOpen || undefined} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{t("🧯 壓力測試：遇到崩盤會虧多少？")}</summary>
      {open && <StressBody {...props} />}
    </details>
  );
}

const pct = (v: number) => `${v < 0 ? "−" : "+"}${Math.abs(v * 100).toFixed(1)}%`;

function StressBody({ portfolios, info, usdTwd, profile, onResult, suggestedKey }: Props) {
  // 因子（VOO、TLT）一定要載入，就算組合裡沒有
  const symbols = useMemo(() => [...new Set(["VOO", "TLT", ...Object.values(portfolios).flatMap((p) => Object.keys(p))])].sort(), [portfolios]);
  const prices = useUsdPrices(symbols, usdTwd, true);
  const res = useMemo(() => (prices ? runStress({ series: prices.series, info, portfolios }) : null), [prices, info, portfolios]);
  const tol = profile ? LOSS_TOLERANCE[profile] : undefined;
  useEffect(() => {
    if (res && onResult) onResult(res.rows.filter((r) => r.result[suggestedKey] !== undefined).map((r) => ({ name: r.scenario.name, loss: -r.result[suggestedKey] })));
  }, [res, onResult, suggestedKey]);

  if (!prices) return <p className="muted empty">{t("載入中…")}</p>;
  if (!res) return <p className="muted">{t("缺少 VOO 或 TLT 的價格，無法做壓力測試。")}</p>;
  const names = Object.keys(portfolios);
  return (
    <>
      <p className="muted small">
        {tol !== undefined
          ? t("你的風險屬性是「{0}」，網站假設最多能承受約 {1} 的虧損（圖上的虛線）；超過的標 ⚠。", [t(profile!), `${Math.round(tol * 100)}%`])
          : t("完成風險屬性問卷後，會標示超出承受度的情境。")}
      </p>
      {/* 老師：多用圖。長條越長虧越多，超過虛線＝超出承受度 */}
      <StressBars rows={res.rows} names={names} tol={tol} />
      <details className="wf-more">
      <summary>{t("看詳細數字（每個情境的說明、拖累最多的股票）")}</summary>
      <div className="alloc-scroll">
        <table className="data-table stress-table">
          <thead>
            <tr>
              <th>{t("情境")}</th>
              {names.map((n) => (
                <th key={n} className="num">
                  {t(n)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {res.rows.map((r) => (
              <tr key={r.scenario.id}>
                <td>
                  <b>{t(r.scenario.name)}</b>
                  <span className="muted small stress-kind">{r.scenario.kind === "historical" ? t("歷史") : t("假設")}</span>
                  <div className="muted small">{t(r.scenario.note)}</div>
                  {r.estimated.length > 0 && <div className="muted small">{t("當時還沒有資料、用 β 代估：{0}", [r.estimated.join("、")])}</div>}
                </td>
                {names.map((n) => {
                  const v = r.result[n];
                  const over = tol !== undefined && v !== undefined && -v > tol;
                  const w = r.worst[n];
                  return (
                    <td key={n} className={`num${over ? " stress-over" : ""}`} title={w ? t("拖累最多：{0}（{1}）", [w.symbol, pct(w.contrib)]) : undefined}>
                      {over && <span aria-label={t("超出承受度")}>⚠ </span>}
                      {v === undefined ? "—" : pct(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </details>
      <Note>
        {t("壓測是證據，不是保證：結果受情境、資料與假設限制。歷史情境用當時的實際價格（買進持有、不再平衡）；假設情境用最近 3 年週報酬估計的股市 β 與長債 β 換算，危機時資產之間的連動常常會變得更高。台幣升值情境是以台幣計算美元資產的價值。")}
      </Note>
    </>
  );
}
