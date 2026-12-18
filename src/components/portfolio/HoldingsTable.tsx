// 持股明細表。桌機是表格；手機每一列變成一張卡片（見 styles.css 的 .holdings-table）。

import { chartHref } from "../../lib/route";
import { fmtMoney, fmtNum, fmtPct, fmtSignedMoney, pnlClass } from "../../lib/format";
import type { HoldingRow, StopStatus } from "../../lib/portfolio";
import { t } from "../../lib/i18n";

interface Props {
  rows: HoldingRow[];
  redUp: boolean;
  alertPct: number;
  onEdit: (id: string) => void;
  /** 交易紀錄模式下持股由交易計算，不能直接刪除 → 不傳 */
  onDelete?: (id: string) => void;
  /** 賣出（持股模式扣股數並記已實現損益；交易紀錄模式新增賣出交易） */
  onSell?: (id: string) => void;
}

const STATUS_LABEL: Record<StopStatus, string> = {
  none: "",
  normal: "",
  "tp-near": "接近停利",
  "tp-hit": "已達停利",
  "sl-near": "接近停損",
  "sl-hit": "已觸及停損",
};

export default function HoldingsTable({ rows, redUp, alertPct, onEdit, onDelete, onSell }: Props) {
  if (rows.length === 0) {
    return <p className="muted empty">{t("還沒有持股。按「＋ 新增持股」開始，或匯入之前匯出的檔案。")}</p>;
  }

  // 停利 = 獲利方向的顏色；停損 = 虧損方向的顏色（跟著紅漲綠跌設定）
  const upCls = redUp ? "red" : "green";
  const downCls = redUp ? "green" : "red";
  const rowTone = (s: StopStatus) =>
    s === "tp-near" || s === "tp-hit" ? `alert-${upCls}` : s === "sl-near" || s === "sl-hit" ? `alert-${downCls}` : "";

  return (
    <div className="table-scroll">
      <table className="holdings-table">
        <thead>
          <tr>
            <th>{t("股票")}</th>
            <th className="num">{t("股數")}</th>
            <th className="num">{t("成本")}</th>
            <th className="num">{t("現價")}</th>
            <th className="num">{t("市值")}</th>
            <th className="num">{t("未實現損益")}</th>
            <th className="num">{t("比重")}</th>
            <th>{t("停利／停損")}</th>
            <th aria-label={t("操作")} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const h = r.holding;
            const c = r.currency;
            const label = STATUS_LABEL[r.status] ? t(STATUS_LABEL[r.status]) : "";
            const hit = r.status === "tp-hit" || r.status === "sl-hit";
            return (
              <tr key={h.id} className={rowTone(r.status)}>
                <td data-label={t("股票")} className="cell-stock">
                  <a href={chartHref(h.symbol)} className="stock-link">
                    {h.symbol}
                  </a>
                  <span className={`type-tag ${h.type}`}>{h.type === "core" ? t("核心") : t("短線")}</span>
                  <small className="muted stock-name">{r.quote?.name ?? t("無報價")}</small>
                </td>
                {/* 手機卡片用：股數、成本、現價合成一行小字（下面三格在手機隱藏），卡片才不會太長 */}
                <td className="cell-mini muted small">
                  {t("{0} 股 · 成本 {1} · 現價 {2}", [fmtNum(h.shares, 4), fmtMoney(h.cost, c, 2), r.quote ? fmtMoney(r.quote.price, c, 2) : "—"])}
                </td>
                <td data-label={t("股數")} className="num cell-minor">
                  {fmtNum(h.shares, 4)}
                </td>
                <td data-label={t("成本")} className="num cell-minor">
                  {fmtMoney(h.cost, c, 2)}
                </td>
                <td data-label={t("現價")} className="num cell-minor">
                  {r.quote ? fmtMoney(r.quote.price, c, 2) : "—"}
                </td>
                <td data-label={t("市值")} className="num">
                  {fmtMoney(r.marketValue, c)}
                </td>
                <td data-label={t("未實現損益")} className={`num ${pnlClass(r.pnl, redUp)}`}>
                  {fmtSignedMoney(r.pnl, c)}
                  <small> {fmtPct(r.returnPct, 2, true)}</small>
                </td>
                <td data-label={t("比重")} className="num cell-weight">
                  {fmtPct(r.weightPct, 1)}
                </td>
                <td data-label={t("停利／停損")} className={`cell-stop${h.type === "short" ? "" : " cell-stop-none"}`}>
                  {h.type === "short" ? (
                    <>
                      <span className="stop-line">
                        <span className="muted">{t("停利")}</span> {fmtMoney(r.tpPrice, c, 2)}{" "}
                        <small className="muted">
                          +{r.tpPctUsed}%{r.toTpPct !== null && r.toTpPct > 0 ? t(" · 差 {0}%", [r.toTpPct.toFixed(1)]) : ""}
                        </small>
                      </span>
                      <span className="stop-line">
                        <span className="muted">{t("停損")}</span> {fmtMoney(r.slPrice, c, 2)}{" "}
                        <small className="muted">
                          −{r.slPctUsed}%{r.toSlPct !== null && r.toSlPct > 0 ? t(" · 差 {0}%", [r.toSlPct.toFixed(1)]) : ""}
                        </small>
                      </span>
                      {label && (
                        <span className={`stop-badge${hit ? " hit" : ""}`} title={t("距離 {0}% 以內會提醒", [alertPct])}>
                          {hit ? "●" : "▲"} {label}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td className="cell-actions">
                  {onSell && h.shares > 0 && (
                    <button type="button" className="btn-ghost btn-sm" onClick={() => onSell(h.id)}>
                      {t("賣出")}
                    </button>
                  )}
                  <button type="button" className="btn-ghost btn-sm" onClick={() => onEdit(h.id)}>
                    {t("編輯")}
                  </button>
                  {onDelete && (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={t("刪除 {0}", [h.symbol])}
                      title={t("刪除")}
                      onClick={() => window.confirm(t("確定刪除 {0}？", [h.symbol])) && onDelete(h.id)}
                    >
                      ×
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
