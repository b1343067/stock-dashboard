// 投資組合頁：公司行動提醒（計算都在 lib/corporateActions.ts）
//   ① 股票分割：直接輸入持股的模式，股數與成本是使用者自己填的，分割後要調整（例如 1 拆 10：股數 ×10、成本 ÷10）。
//      不自動改，讓使用者確認（可能已經自己改過了）；按「套用」或「已自己改過」都記下來，同一次分割不再提醒。
//   ② 可能下市／被併購：持有的股票資料停止更新。不能直接當成不存在（存活者偏誤），保留最後的價格，提醒使用者記錄最後結果。

import { applySplit, sanitizeHandled, splitsToReview, staleTickers } from "../../lib/corporateActions";
import { t } from "../../lib/i18n";
import type { Holding } from "../../lib/portfolio";
import { KEY_SPLITS_HANDLED } from "../../lib/portfolioStore";
import { useStoredState } from "../../lib/storage";
import type { CorporateEvents, TickerSummary } from "../../lib/types";

interface Props {
  /** 直接輸入的持股（交易紀錄模式傳 null：交易紀錄會自動依分割調整，不用提醒） */
  holdings: Holding[] | null;
  held: string[];
  splits: Record<string, CorporateEvents["splits"]>;
  tickers: TickerSummary[];
  today: string;
  onApply: (next: Holding[]) => void;
}

export default function CorporateActionsNotice({ holdings, held, splits, tickers, today, onApply }: Props) {
  const [rawHandled, setHandled] = useStoredState<unknown>(KEY_SPLITS_HANDLED, {});
  const handled = sanitizeHandled(rawHandled);
  const review = holdings ? splitsToReview(held, splits, handled, today) : [];
  const heldSet = new Set(held);
  const stale = staleTickers(tickers).filter((s) => heldSet.has(s.symbol));
  if (review.length === 0 && stale.length === 0) return null;

  const mark = (symbol: string, date: string) => setHandled({ ...handled, [symbol]: date });

  return (
    <div className="card ca-notice" role="status">
      {review.map((s) => (
        <div key={`${s.symbol}-${s.date}`} className="ca-row">
          <span>
            {t("✂️ {0} 在 {1} 股票分割（1 股變 {2} 股）。網站的價格已經調整，你輸入的股數與平均成本也要跟著改，否則損益會算錯。", [
              s.symbol,
              s.date,
              String(s.ratio),
            ])}
          </span>
          <span className="banner-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                if (holdings) onApply(applySplit(holdings, s.symbol, s.ratio));
                mark(s.symbol, s.date);
              }}
            >
              {t("套用（股數 ×{0}、成本 ÷{0}）", [String(s.ratio)])}
            </button>
            <button type="button" className="btn-ghost" onClick={() => mark(s.symbol, s.date)}>
              {t("我已經自己改過")}
            </button>
          </span>
        </div>
      ))}
      {stale.map((s) => (
        <div key={s.symbol} className="ca-row">
          <span>
            {t("⏸️ {0} 的資料從 {1} 之後就沒有更新（最後價格 {2}），可能已下市、被併購或改代號。損益先用最後價格計算；請確認實際結果（例如併購拿到的現金或股票）並自己記錄，不要直接刪掉。", [
              s.symbol,
              s.lastDate,
              s.lastClose.toFixed(2),
            ])}
          </span>
        </div>
      ))}
    </div>
  );
}
