// 點角色後打開的報告面板（桌機從右側滑出、手機從底部滑出；沿用價格提醒面板的 .sheet 樣式）
// 報告內容由排程任務產生，中英文各一份；提到的股票做成看盤連結，漲跌顏色跟著紅漲綠跌設定。
// 為了簡潔（使用者：「點進去的畫面不夠簡潔」）：一開始只看到摘要＋每段標題與提到的股票小標籤，
// 點標題才展開句子；只有主管的「今日重點」預設打開（那是結論）。

import { useEffect, useRef } from "react";
import { pick, ROLE_NAME, sectionRefs } from "../../lib/aiReport";
import { fmtPct, pnlClass } from "../../lib/format";
import { getLang, t } from "../../lib/i18n";
import { chartHref } from "../../lib/route";
import type { AiReport, AiRoleKey, ReportItem } from "../../lib/types";

interface Props {
  role: AiRoleKey;
  report: AiReport | null;
  redUp: boolean;
  onClose: () => void;
}

function RefChip({ r, redUp }: { r: { symbol: string; changePct?: number }; redUp: boolean }) {
  return (
    <a className="report-ref" href={chartHref(r.symbol)}>
      {r.symbol}
      {r.changePct !== undefined && <span className={`num ${pnlClass(r.changePct, redUp)}`}> {fmtPct(r.changePct)}</span>}
    </a>
  );
}

export function Items({ items, redUp, ordered = false, showRefs = true }: { items: ReportItem[]; redUp: boolean; ordered?: boolean; showRefs?: boolean }) {
  const lang = getLang();
  const List = ordered ? "ol" : "ul";
  return (
    <List className="report-items">
      {items.map((it, i) => (
        <li key={i}>
          <span>{pick(it.text, lang)}</span>
          {showRefs && it.refs && it.refs.length > 0 && (
            <span className="report-refs">
              {it.refs.map((r) => (
                <RefChip key={r.symbol} r={r} redUp={redUp} />
              ))}
            </span>
          )}
        </li>
      ))}
    </List>
  );
}

// 收起來的一段：標題＋幾點＋提到的股票（點股票直接去看盤，點其他地方展開）
function Fold({ title, items, redUp, ordered, open }: { title: string; items: ReportItem[]; redUp: boolean; ordered?: boolean; open?: boolean }) {
  const { refs, more } = sectionRefs(items);
  return (
    <details className="report-section report-fold" open={open}>
      <summary>
        <span className="report-fold-head">
          <span className="report-fold-title">{title}</span>
          <span className="muted small">{t("{0} 點", [items.length])}</span>
        </span>
        {refs.length > 0 && (
          <span className="report-refs">
            {refs.map((r) => (
              <RefChip key={r.symbol} r={r} redUp={redUp} />
            ))}
            {more > 0 && <span className="muted small">+{more}</span>}
          </span>
        )}
      </summary>
      <Items items={items} redUp={redUp} ordered={ordered} showRefs={false} />
    </details>
  );
}

export default function ReportPanel({ role, report, redUp, onClose }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  // 打開時把焦點移到面板（鍵盤、螢幕報讀器使用者才知道面板開了），Esc 關閉
  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const lang = getLang();
  const r = report?.roles[role];
  const done = r?.status === "done";

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet report-sheet" role="dialog" aria-modal="true" aria-labelledby="report-title" tabIndex={-1} ref={panelRef} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="report-title">{t(ROLE_NAME[role])}</h2>
          <button type="button" className="icon-btn" aria-label={t("關閉")} onClick={onClose}>
            ×
          </button>
        </div>
        <p className="report-meta muted small">
          {report?.sample && <span className="report-sample">{t("範例報告")}</span>}
          {done && t("資料日期：{0}", [r?.dataDate ?? "—"])}
        </p>

        {!r || !done ? (
          <p className="muted">{t("今天休假中，沒有報告。")}</p>
        ) : (
          <>
            <p className="report-summary">{pick(r.summary, lang)}</p>
            {r.points && <Fold title={t("今日重點")} items={r.points} redUp={redUp} ordered open />}
            {r.sections.map((s, i) => (
              <Fold key={i} title={pick(s.heading, lang)} items={s.items} redUp={redUp} />
            ))}
            {r.bull && r.bear && (
              <>
                <Fold title={t("偏多的理由")} items={r.bull} redUp={redUp} />
                <Fold title={t("偏空的理由")} items={r.bear} redUp={redUp} />
              </>
            )}
            <p className="muted small report-hint">{t("點標題看詳細內容；點股票看 K 線。")}</p>
          </>
        )}
        <p className="report-disclaimer muted small">{t("AI 報告僅供學習參考，非投資建議。")}</p>
      </div>
    </div>
  );
}
