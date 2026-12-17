// 今日總覽「💎 基本面」：創 52 週新高／新低、高殖利率、低本益比、即將除息、剛除息、股票分割。
// 計算在 src/lib/fundBoard.ts；門檻和 Discord 通知共用 config/notify.json 的 fundamental。

import type { ReactNode } from "react";
import Note from "../Note";
import type { FundBoard } from "../../lib/fundBoard";
import { boardCount } from "../../lib/fundBoard";
import { t } from "../../lib/i18n";
import type { FundamentalConfig } from "../../lib/notify";
import { chartHref } from "../../lib/route";
import type { ScreenerTicker } from "../../lib/screener";

interface Props {
  board: FundBoard | null;
  cfg: FundamentalConfig;
  holdings: Set<string>;
  loading: boolean;
}

/** 2026-01-09 → 01/09 */
const md = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;
const money = (v: number, tk: ScreenerTicker) => `${Number(v.toFixed(4))} ${tk.currency === "TWD" ? "TWD" : "USD"}`;

function Chip({ tk, value, holdings }: { tk: ScreenerTicker; value: string; holdings: Set<string> }) {
  const mine = holdings.has(tk.symbol);
  return (
    <li className={mine ? "mine" : ""}>
      {mine && <span className="mine-star" title={t("持股")} aria-label={t("持股")}>★</span>}
      <a className="sig-sym" href={chartHref(tk.symbol)}>{tk.symbol}</a>
      <span className="num muted small">{value}</span>
    </li>
  );
}

function Row({ icon, title, children }: { icon: string; title: string; children: ReactNode }) {
  return (
    <div className="fund-row">
      <h3 className="fund-row-title"><span aria-hidden="true">{icon}</span> {title}</h3>
      <ul className="fund-chips">{children}</ul>
    </div>
  );
}

export default function FundBoardCard({ board, cfg, holdings, loading }: Props) {
  return (
    <section className="card" aria-labelledby="today-fund">
      <h2 id="today-fund" className="section-title">{t("💎 基本面")}</h2>
      {loading || !board ? (
        <p className="muted">{t("載入中…")}</p>
      ) : boardCount(board) === 0 ? (
        <p className="muted small">{t("目前沒有符合的基本面事件")}</p>
      ) : (
        <div className="fund-rows">
          {board.newHigh.length > 0 && (
            <Row icon="🏔️" title={t("創 52 週新高")}>
              {board.newHigh.map((tk) => <Chip key={tk.symbol} tk={tk} value={tk.lastClose.toFixed(2)} holdings={holdings} />)}
            </Row>
          )}
          {board.newLow.length > 0 && (
            <Row icon="🕳️" title={t("創 52 週新低")}>
              {board.newLow.map((tk) => <Chip key={tk.symbol} tk={tk} value={tk.lastClose.toFixed(2)} holdings={holdings} />)}
            </Row>
          )}
          {board.exDivSoon.length > 0 && (
            <Row icon="📅" title={t("即將除息（{0} 天內）", [cfg.exDividendDays])}>
              {board.exDivSoon.map((e) => (
                <Chip key={e.ticker.symbol} tk={e.ticker} holdings={holdings}
                  value={e.amount ? t("{0}，上次每股 {1}", [md(e.date), money(e.amount, e.ticker)]) : md(e.date)} />
              ))}
            </Row>
          )}
          {board.dividends.length > 0 && (
            <Row icon="💵" title={t("剛除息")}>
              {board.dividends.map((e) => (
                <Chip key={e.ticker.symbol} tk={e.ticker} holdings={holdings} value={t("{0}，每股 {1}", [md(e.date), money(e.amount, e.ticker)])} />
              ))}
            </Row>
          )}
          {board.splits.length > 0 && (
            <Row icon="✂️" title={t("股票分割")}>
              {board.splits.map((e) => (
                <Chip key={e.ticker.symbol} tk={e.ticker} holdings={holdings} value={t("{0}，1 股變 {1} 股", [md(e.date), Number(e.ratio.toFixed(4))])} />
              ))}
            </Row>
          )}
          {board.highYield.length > 0 && cfg.yieldAbove !== null && (
            <Row icon="💰" title={t("殖利率 {0}% 以上", [cfg.yieldAbove])}>
              {board.highYield.map((tk) => <Chip key={tk.symbol} tk={tk} value={`${tk.fundamentals?.dividendYield?.toFixed(2)}%`} holdings={holdings} />)}
            </Row>
          )}
          {board.lowPe.length > 0 && cfg.peBelow !== null && (
            <Row icon="🏷️" title={t("本益比 {0} 倍以下", [cfg.peBelow])}>
              {board.lowPe.map((tk) => <Chip key={tk.symbol} tk={tk} value={t("{0} 倍", [tk.fundamentals?.pe?.toFixed(1) ?? ""])} holdings={holdings} />)}
            </Row>
          )}
        </div>
      )}
      {board && board.dividends.length > 0 && <p className="small muted">{t("除息後股價會少掉配息的金額，不是虧損。")}</p>}
      <Note>
        {t("觀察清單的基本面狀態，門檻和每日 Discord 通知相同（config/notify.json）。52 週新高／新低看最新一根 K 棒；本益比不看 ETF；除息資料來自 Yahoo，日期可能有出入。★ = 持股。只描述狀態，不是買賣建議。")}
      </Note>
    </section>
  );
}
