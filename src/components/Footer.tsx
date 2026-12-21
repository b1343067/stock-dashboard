// 頁尾免責聲明（每一頁最下方都要顯示）
// 英文模式也保留中文的「本網站僅供學習參考，非投資建議」（專案規則：每頁都要有這句中文聲明）

import { getLang, t } from "../lib/i18n";
import { dcaHref, HEALTH_HREF } from "../lib/route";
import { startTour } from "../lib/tour";

export default function Footer() {
  return (
    <footer className="footer">
      <p>
        <b>{t("免責聲明：本網站僅供學習參考，非投資建議。")}</b>
      </p>
      {getLang() === "en" && <p className="muted small">本網站僅供學習參考，非投資建議。</p>}
      <p className="muted small">
        {t("資料來源：Yahoo Finance（透過 yfinance，每日自動更新，可能有延遲或錯誤）。圖表：TradingView Lightweight Charts™。")}
      </p>
      {/* 每一頁都看得到：資料健康（留痕）讓人隨時查資料有沒有正常更新 */}
      <p className="small footer-links">
        <a href={HEALTH_HREF}>{t("資料健康")}</a>
        <a href={dcaHref()}>{t("定期定額回測")}</a>
        {/* 上台 demo 用：網站自己一步一步介紹功能 */}
        <button type="button" className="linkish" onClick={startTour}>{t("簡報模式")}</button>
      </p>
    </footer>
  );
}
