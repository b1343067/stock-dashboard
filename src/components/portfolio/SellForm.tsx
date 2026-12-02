// 賣出表單（持股模式和交易紀錄模式共用）：股數預設全部、成交價預設現價，下面即時顯示這次的已實現損益
// 計算在 lib/sell.ts（持股模式）或 lib/transactions.ts（交易紀錄模式）；這裡只負責輸入與顯示。

import { useEffect, useRef, useState } from "react";
import { fmtMoney, fmtSignedMoney, pnlClass } from "../../lib/format";
import { t } from "../../lib/i18n";
import { sellPreview, type SellInput } from "../../lib/sell";

interface Props {
  symbol: string;
  currency: string;
  /** 目前持有股數、平均成本（每股，原幣） */
  shares: number;
  cost: number;
  /** 預設成交價（最新收盤價） */
  price: number | null;
  today: string;
  redUp: boolean;
  /** 交易紀錄模式：會新增一筆賣出交易 */
  asTransaction: boolean;
  error: string | null;
  onSubmit: (s: SellInput) => void;
  onCancel: () => void;
}

export default function SellForm({ symbol, currency, shares, cost, price, today, redUp, asTransaction, error, onSubmit, onCancel }: Props) {
  const [qty, setQty] = useState(String(shares));
  const [px, setPx] = useState(price ? String(price) : "");
  const [fee, setFee] = useState("0");
  const [date, setDate] = useState(today);
  // 這次賣出的總成本：空白 = 股數 × 平均成本；券商用先進先出時，填對帳單上的「投資成本」
  const [costTotal, setCostTotal] = useState("");
  // 表單出現在持股清單上面：手機上從下面的卡片按「賣出」時要捲到表單，不然看不到
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, []);
  const n = Number(qty);
  const p = Number(px);
  const f = Number(fee) || 0;
  const ct = costTotal.trim() === "" ? null : Number(costTotal);
  const pv = n > 0 && p > 0 ? sellPreview({ shares, cost }, { shares: n, price: p, fee: f, costTotal: asTransaction ? null : ct }) : null;

  return (
    <form
      ref={ref}
      className="holding-form sell-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ shares: n, price: p, fee: f, date, costTotal: asTransaction ? null : ct });
      }}
    >
      <h3 className="section-title">{t("賣出 {0}", [symbol])}</h3>
      <p className="muted small">{t("目前持有 {0} 股，平均成本 {1}。", [String(shares), `${cost.toFixed(2)} ${currency}`])}</p>
      <div className="form-grid">
        <label className="field">
          <span>{t("賣出股數")}</span>
          <input className="text-input" type="number" inputMode="decimal" min="0" step="any" value={qty} onChange={(e) => setQty(e.target.value)} />
          <button type="button" className="btn-link small" onClick={() => setQty(String(shares))}>
            {t("全部賣出")}
          </button>
        </label>
        <label className="field">
          <span>{t("成交價（每股，{0}）", [currency])}</span>
          <input className="text-input" type="number" inputMode="decimal" min="0" step="any" value={px} onChange={(e) => setPx(e.target.value)} />
        </label>
        <label className="field">
          <span>{t("手續費＋交易稅（{0}）", [currency])}</span>
          <input className="text-input" type="number" inputMode="decimal" min="0" step="any" value={fee} onChange={(e) => setFee(e.target.value)} />
        </label>
        {!asTransaction && (
          <label className="field">
            <span>{t("這次賣出的總成本（{0}，選填）", [currency])}</span>
            <input
              className="text-input"
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={costTotal}
              placeholder={n > 0 ? (n * cost).toFixed(2) : ""}
              onChange={(e) => setCostTotal(e.target.value)}
            />
            <small className="muted">{t("空白 = 股數 × 平均成本。券商用「先進先出」算的話，填對帳單上的投資成本，損益就會一樣。")}</small>
          </label>
        )}
        <label className="field">
          <span>{t("日期")}</span>
          <input className="text-input" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      {pv && (
        <div className="sell-preview">
          {/* 和券商「已實現」頁一樣的三個數字，方便對帳 */}
          <div className="sell-preview-grid">
            <span>
              <span className="muted small">{t("帳面收入")}</span>
              <b className="num">{fmtMoney(pv.proceeds, currency, 2)}</b>
            </span>
            <span>
              <span className="muted small">{t("投資成本")}</span>
              <b className="num">{fmtMoney(pv.cost, currency, 2)}</b>
            </span>
            <span>
              <span className="muted small">{t("這次的已實現損益")}</span>
              <b className={`num ${pnlClass(pv.pnl, redUp)}`}>
                {fmtSignedMoney(pv.pnl, currency)}
                {pv.pct !== null && ` (${pv.pct >= 0 ? "+" : ""}${pv.pct.toFixed(2)}%)`}
              </b>
            </span>
          </div>
          {n >= shares - 1e-9 ? <p className="muted small">{t("（全部賣完，這檔會從持股移除）")}</p> : null}
          {ct !== null && n < shares - 1e-9 && ct >= 0 && (
            <p className="muted small">{t("剩下 {0} 股的平均成本會調整為 {1}（總成本不變）。", [String(Math.round((shares - n) * 1e6) / 1e6), ((shares * cost - ct) / (shares - n)).toFixed(2)])}</p>
          )}
        </div>
      )}
      <p className="muted small">{asTransaction ? t("會新增一筆賣出交易，股數與已實現損益由交易紀錄計算。") : t("股數會扣掉，並把這次的損益記到下方「已實現損益」。")}</p>
      {error && (
        <p className="error small" role="alert">
          {t(error)}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="btn-primary">
          {t("確認賣出")}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>
          {t("取消")}
        </button>
      </div>
    </form>
  );
}
