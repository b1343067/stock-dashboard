// 第 5 步：儲存為我的目標配置（可以從 BL／MVO／市值權重開始，再手動微調）
// 目標配置只存在這個瀏覽器（localStorage）。第二階段的再平衡會用它。

import Note from "../Note";
import { useEffect, useState } from "react";
import { checkPercents, sanitizeTarget, type TargetAllocation, type TargetSource } from "../../lib/allocationStore";
import { t } from "../../lib/i18n";

interface Props {
  tickers: string[];
  /** current = 我現在的組合（有自己的持股才有） */
  candidates: Record<Exclude<TargetSource, "manual" | "current">, number[]> & { current?: number[] };
  profile: string | null;
  saved: TargetAllocation | null;
  onSave: (t: TargetAllocation) => void;
  onDelete: () => void;
  /** 建議前檢查沒通過：暫停儲存 */
  locked?: boolean;
}

const SOURCE_LABEL: Record<TargetSource, string> = { bl: "Black–Litterman", mvo: "MVO", market: "市值權重", equal: "等權重 1/N", current: "我的組合（維持現在）", manual: "手動調整" };

export default function TargetEditor({ tickers, candidates, profile, saved, onSave, onDelete, locked = false }: Props) {
  const [source, setSource] = useState<TargetSource>("bl");
  // 起點的權重也用最大餘數法調成剛好 100.0%（各自四捨五入可能變成 99.9%，一打開就不能存）
  const fill = (src: Exclude<TargetSource, "manual">) => {
    const scaled = checkPercents(Object.fromEntries(tickers.map((tk, i) => [tk, (candidates[src]?.[i] ?? 0) * 100]))).scaled;
    return Object.fromEntries(tickers.map((tk) => [tk, String(scaled[tk] ?? 0)]));
  };
  const [pcts, setPcts] = useState<Record<string, string>>(() => fill("bl"));
  // 資產或計算結果改變時（例如換了觀點），沒有手動改過就跟著更新
  useEffect(() => {
    if (source !== "manual") setPcts(fill(source));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidates, tickers.join(",")]);

  const nums = Object.fromEntries(tickers.map((tk) => [tk, Number(pcts[tk] ?? 0)]));
  const check = checkPercents(nums);

  const save = () => {
    const target = sanitizeTarget({ weights: check.scaled, source, profile, savedAt: new Date().toISOString().slice(0, 10) });
    if (target) onSave(target);
  };

  return (
    <section className="card" aria-labelledby="alloc-target">
      <h2 id="alloc-target" className="section-title">{t("⑤ 我的目標配置")}</h2>
      {saved ? (
        <p className="alloc-saved" role="status">
          {t("已儲存：{0}（{1}，{2}）", [
            Object.entries(saved.weights)
              .sort((a, b) => b[1] - a[1])
              .map(([k, v]) => `${k} ${(v * 100).toFixed(1)}%`)
              .join("、"),
            t(SOURCE_LABEL[saved.source]),
            saved.savedAt,
          ])}
          <button type="button" className="btn-link" onClick={onDelete}>
            {t("刪除")}
          </button>
        </p>
      ) : (
        <p className="muted">{t("還沒有目標配置。從下面選一個起點、需要的話微調權重，再按「儲存」。")}</p>
      )}
      <div className="segmented alloc-src" role="radiogroup" aria-label={t("從哪一種權重開始")}>
        {(candidates.current ? (["current", "bl", "mvo", "market", "equal"] as const) : (["bl", "mvo", "market", "equal"] as const)).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={source === s}
            className={source === s ? "active" : ""}
            onClick={() => {
              setSource(s);
              setPcts(fill(s));
            }}
          >
            {t(SOURCE_LABEL[s])}
          </button>
        ))}
      </div>
      <div className="alloc-target-grid">
        {tickers.map((tk) => (
          <label key={tk} className="field">
            <span>{tk}</span>
            <input
              className="text-input num"
              type="number"
              inputMode="decimal"
              min="0"
              max="100"
              step="0.1"
              aria-label={t("{0} 目標權重（%）", [tk])}
              value={pcts[tk] ?? ""}
              onChange={(e) => {
                setSource("manual");
                setPcts({ ...pcts, [tk]: e.target.value });
              }}
            />
          </label>
        ))}
      </div>
      <p className={`small ${check.ok ? "muted" : "warn-text"}`} role="status">
        {t("合計 {0}%", [check.sum.toFixed(1)])}
        {!check.ok && " " + t("（要等於 100%）")}
      </p>
      <div className="form-actions">
        {!check.ok && check.sum > 0 && (
          <button type="button" className="btn-ghost" onClick={() => setPcts(Object.fromEntries(Object.entries(check.scaled).map(([k, v]) => [k, String(v)])))}>
            {t("依比例調成 100%")}
          </button>
        )}
        <button type="button" className="btn-primary" disabled={!check.ok || locked} onClick={save}>
          {t("儲存為我的目標配置")}
        </button>
      </div>
      <Note>{t("目標配置只存在這個瀏覽器，不會上傳。之後的再平衡功能會用它。")}</Note>
    </section>
  );
}
