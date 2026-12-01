// 四大偏誤檢查表（內容在 lib/biases.ts）：每個分析功能最下面一個可展開的小區塊
// 狀態用圖示＋文字（不只靠顏色），也不用紅綠（避免和漲跌色混淆）

import { BIAS_CHECKS, BIAS_NAME, BIAS_STATUS_LABEL, type BiasContext } from "../lib/biases";
import { t } from "../lib/i18n";

const ICON = { ok: "✓", partial: "△", risk: "!" } as const;

export default function BiasChecklist({ context }: { context: BiasContext }) {
  return (
    <details className="bias-check">
      <summary>{t("🔍 偏誤檢查（前視、存活者、資料洩漏、多重試驗）")}</summary>
      <ul>
        {BIAS_CHECKS[context].map((b) => (
          <li key={b.key} className={`bias-${b.status}`}>
            <span className="bias-badge" aria-hidden="true">
              {ICON[b.status]}
            </span>
            <span>
              <b>{t(BIAS_NAME[b.key])}</b>
              <span className="muted small">（{t(BIAS_STATUS_LABEL[b.status])}）</span> {t(b.text)}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
