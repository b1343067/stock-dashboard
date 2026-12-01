// 再平衡的設定：容忍區間、緊急門檻、成本控制、檢查頻率、手續費（全部可以調；存在 localStorage）

import { t } from "../../lib/i18n";
import type { FeeSettings, RebalanceSettings } from "../../lib/rebalance";

/** 規則與目的地的名稱（中文原文，顯示時 t()） */
export const RULE_LABEL: Record<RebalanceSettings["rule"], string> = {
  hybrid: "混合式（定期檢查、越界才交易）",
  threshold: "門檻式（隨時檢查、越界就交易）",
  calendar: "日曆式（到檢查日就調回目標）",
};
export const DEST_LABEL: Record<RebalanceSettings["destination"], string> = {
  target: "回到目標（偏離最小、交易量最大）",
  edge: "回到容忍帶邊緣（交易量最少）",
  partial: "部分回復（補 {0}% 的差距）",
};

interface Props {
  s: RebalanceSettings;
  symbols: string[];
  onChange: (s: RebalanceSettings) => void;
}

function NumField({ label, value, step = "0.1", onChange, unit }: { label: string; value: number; step?: string; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="field">
      <span>
        {label}
        {unit ? `（${unit}）` : ""}
      </span>
      <input
        className="text-input num"
        type="number"
        inputMode="decimal"
        min="0"
        step={step}
        value={value}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v) && v >= 0) onChange(v);
        }}
      />
    </label>
  );
}

export default function RebalanceSettingsForm({ s, symbols, onChange }: Props) {
  const fee = (k: keyof FeeSettings) => (v: number) => onChange({ ...s, fees: { ...s.fees, [k]: v } });
  const setOv = (sym: string, k: "absPct" | "relPct", raw: string) => {
    const next = { ...s.overrides, [sym]: { ...(s.overrides[sym] ?? {}) } };
    const v = Number(raw);
    if (raw === "" || !(v > 0)) delete next[sym][k];
    else next[sym][k] = v;
    if (Object.keys(next[sym]).length === 0) delete next[sym];
    onChange({ ...s, overrides: next });
  };
  return (
    <details className="alloc-details reb-settings">
      <summary>{t("設定：規則、容忍區間、成本控制、手續費")}</summary>
      <h4 className="alloc-sub">{t("規則與交易目的地")}</h4>
      <div className="form-grid">
        <label className="field">
          <span>{t("什麼時候檢查")}</span>
          <select value={s.rule} onChange={(e) => onChange({ ...s, rule: e.target.value as RebalanceSettings["rule"] })}>
            {(Object.keys(RULE_LABEL) as RebalanceSettings["rule"][]).map((k) => (
              <option key={k} value={k}>
                {t(RULE_LABEL[k])}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t("觸發後交易到哪裡")}</span>
          <select value={s.destination} onChange={(e) => onChange({ ...s, destination: e.target.value as RebalanceSettings["destination"] })}>
            {(Object.keys(DEST_LABEL) as RebalanceSettings["destination"][]).map((k) => (
              <option key={k} value={k}>
                {t(DEST_LABEL[k], [s.partialPct])}
              </option>
            ))}
          </select>
        </label>
        {s.destination === "partial" && <NumField label={t("部分回復比例")} unit="%" step="5" value={s.partialPct} onChange={(v) => onChange({ ...s, partialPct: Math.min(100, Math.max(1, v)) })} />}
        <NumField label={t("現金目標權重")} unit="%" step="1" value={s.cashTargetPct} onChange={(v) => onChange({ ...s, cashTargetPct: Math.min(99, v) })} />
      </div>
      <p className="hint">{t("「每月檢查」不等於「每月交易」：混合式到檢查日才看有沒有越線；門檻式每次打開都檢查（不會漏掉月中的極端偏離）；日曆式到檢查日就調回目標。目的地是政策參數，先決定好，不要交易時才臨時決定。")}</p>
      <h4 className="alloc-sub">{t("容忍區間")}</h4>
      <div className="alloc-target-grid">
        <NumField label={t("絕對門檻")} unit={t("百分點")} value={s.absPct} onChange={(v) => onChange({ ...s, absPct: v })} />
        <NumField label={t("相對門檻")} unit="%" step="1" value={s.relPct} onChange={(v) => onChange({ ...s, relPct: v })} />
        <NumField label={t("緊急門檻")} unit={t("百分點")} value={s.emergencyPct} onChange={(v) => onChange({ ...s, emergencyPct: v })} />
      </div>
      <p className="hint">{t("偏離超過絕對門檻或相對門檻（目標權重 × %）任一個才算偏離；區間內不會為了再平衡而賣出。超過緊急門檻時頁面最上方會用紅色提醒。")}</p>
      {symbols.length > 0 && (
        <div className="alloc-scroll">
          <table className="data-table reb-ov">
            <thead>
              <tr>
                <th>{t("每檔自訂（空白 = 用上面的設定）")}</th>
                <th className="num">{t("絕對門檻")}</th>
                <th className="num">{t("相對門檻")}</th>
              </tr>
            </thead>
            <tbody>
              {symbols.map((sym) => (
                <tr key={sym}>
                  <td>{sym}</td>
                  {(["absPct", "relPct"] as const).map((k) => (
                    <td key={k} className="num">
                      <input
                        className="text-input num reb-ov-input"
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.5"
                        aria-label={t("{0} 的{1}", [sym, k === "absPct" ? t("絕對門檻") : t("相對門檻")])}
                        placeholder={String(k === "absPct" ? s.absPct : s.relPct)}
                        value={s.overrides[sym]?.[k] ?? ""}
                        onChange={(e) => setOv(sym, k, e.target.value)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h4 className="alloc-sub">{t("成本控制與檢查頻率")}</h4>
      <div className="alloc-target-grid">
        <NumField label={t("單筆成本超過金額的")} unit="%" value={s.minTradeFeePct} onChange={(v) => onChange({ ...s, minTradeFeePct: v })} />
        <NumField label={t("全部成本佔總資產超過")} unit="%" step="0.01" value={s.costThresholdPct} onChange={(v) => onChange({ ...s, costThresholdPct: v })} />
        <NumField label={t("波動至少要降低")} unit={t("百分點")} step="0.05" value={s.minImprovePct} onChange={(v) => onChange({ ...s, minImprovePct: v })} />
        <label className="field">
          <span>{t("檢查頻率")}</span>
          <select value={s.frequency} onChange={(e) => onChange({ ...s, frequency: e.target.value === "quarterly" ? "quarterly" : "monthly" })}>
            <option value="monthly">{t("每月")}</option>
            <option value="quarterly">{t("每季")}</option>
          </select>
        </label>
      </div>
      <p className="hint">{t("單筆成本（手續費＋價差＋衝擊）超過該筆金額的這個比例就不交易，改成累積到下次；全部成本佔總資產超過門檻、而且波動降低不到設定值時，建議這次不動。")}</p>

      <h4 className="alloc-sub">{t("價差與市場衝擊")}</h4>
      <div className="alloc-target-grid">
        <NumField label={t("ETF 價差＋滑價")} unit="bps" step="0.5" value={s.spreadBpsEtf} onChange={(v) => onChange({ ...s, spreadBpsEtf: v })} />
        <NumField label={t("個股價差＋滑價")} unit="bps" step="0.5" value={s.spreadBpsStock} onChange={(v) => onChange({ ...s, spreadBpsStock: v })} />
        <NumField label={t("市場衝擊係數 k")} step="0.1" value={s.impactCoef} onChange={(v) => onChange({ ...s, impactCoef: v })} />
      </div>
      <p className="hint">{t("1 bps = 0.01%。市場衝擊用平方根模型估計：k × 近 20 天日波動 × √(下單金額 ÷ 日均成交金額)；個人的下單量相對日均量很小，通常趨近 0。這是簡單的基準模型，可以在紀錄裡填實際成交價來檢驗。")}</p>

      <h4 className="alloc-sub">{t("手續費")}</h4>
      <div className="alloc-target-grid">
        <NumField label={t("美股 ETF 每筆")} unit={t("美元")} value={s.fees.usEtfFlat} onChange={fee("usEtfFlat")} />
        <NumField label={t("美股個股")} unit="%" step="0.01" value={s.fees.usStockPct} onChange={fee("usStockPct")} />
        <NumField label={t("台股手續費率")} unit="%" step="0.0001" value={s.fees.twPct} onChange={fee("twPct")} />
        <NumField label={t("台股折扣")} unit={t("0.6 = 6 折")} step="0.05" value={s.fees.twDiscount} onChange={fee("twDiscount")} />
        <NumField label={t("台股每筆最低")} unit={t("台幣")} step="1" value={s.fees.twMinTwd} onChange={fee("twMinTwd")} />
        <NumField label={t("台股 ETF 交易稅（賣出）")} unit="%" step="0.01" value={s.fees.twTaxEtfPct} onChange={fee("twTaxEtfPct")} />
        <NumField label={t("台股個股交易稅（賣出）")} unit="%" step="0.01" value={s.fees.twTaxStockPct} onChange={fee("twTaxStockPct")} />
      </div>
      <p className="hint">{t("預設是國泰複委託（美股 ETF 每筆 3 美元、個股 0.08%）與台股一般費率；請改成您自己的券商方案。")}</p>
    </details>
  );
}
