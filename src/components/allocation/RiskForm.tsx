// 第 1 步：KYC 問卷＋行為財務問卷 → 風險屬性（計算在 lib/riskProfile.ts）
// 答案只存在這個瀏覽器（localStorage），不會送出去。

import Note from "../Note";
import type { KycState } from "../../lib/allocationStore";
import { t } from "../../lib/i18n";
import { BEHAVIOR_QUESTIONS, KYC, type RiskResult } from "../../lib/riskProfile";

interface Props {
  kyc: KycState;
  onChange: (k: KycState) => void;
  result: RiskResult | null;
}

export default function RiskForm({ kyc, onChange, result }: Props) {
  return (
    <section className="card" aria-labelledby="alloc-risk">
      <h2 id="alloc-risk" className="section-title">{t("① 風險屬性")}</h2>
      <div className="form-grid">
        {KYC.map((q) => (
          <label key={q.key} className="field">
            <span>{t(q.label)}</span>
            <select value={kyc.answers[q.key] ?? ""} onChange={(e) => onChange({ ...kyc, answers: { ...kyc.answers, [q.key]: e.target.value } })}>
              <option value="" disabled>
                {t("請選擇")}
              </option>
              {q.options.map((o) => (
                <option key={o} value={o}>
                  {t(o)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <h3 className="alloc-sub">{t("行為財務問卷")}</h3>
      {BEHAVIOR_QUESTIONS.map((q, i) => (
        <label key={i} className="field alloc-text">
          <span>{t(q)}</span>
          <textarea
            className="text-input"
            rows={2}
            maxLength={500}
            value={kyc.texts[i]}
            onChange={(e) => {
              const texts = [...kyc.texts] as KycState["texts"];
              texts[i] = e.target.value;
              onChange({ ...kyc, texts });
            }}
          />
        </label>
      ))}
      <Note>{t("心態用關鍵字判斷（例如出現「擔心」「想賣」就視為比較保守），不是 AI 語意分析。")}</Note>

      {result ? (
        <div className="alloc-profile" role="status">
          <div className="alloc-profile-main">
            <span className="muted small">{t("您的風險屬性")}</span>
            <b className="alloc-profile-name">{t(result.profile)}</b>
            <span className="muted small num">{t("風險趨避係數 λ = {0}", [result.lambda])}</span>
          </div>
          <dl className="alloc-profile-detail">
            <dt>{t("財務狀況評分")}</dt>
            <dd>{t("{0} / 5 分 → {1}", [result.score, t(result.baseline)])}</dd>
            <dt>{t("目前的投資心態")}</dt>
            <dd>{t(result.behavior.state)}</dd>
            <dt>{t("行為建議")}</dt>
            <dd>{t(result.behavior.advice)}</dd>
          </dl>
          {result.profile !== result.baseline && <p className="hint">{t("問卷顯示您對下跌比較敏感，所以調整成保守型。")}</p>}
        </div>
      ) : (
        <p className="muted">{t("5 題選擇題都填完後，會顯示您的風險屬性並計算配置。")}</p>
      )}
    </section>
  );
}
