// 核心／衛星／現金：資產配置頁最上面的「整體比例」（使用者的架構：衛星自己操盤＋核心照目標比例＋現金避險）
// 計算在 lib/buckets.ts；這裡只負責顯示與存設定。
// 使用者：「幫我看好核心的比例；衛星自己操盤、現金也大概自己操盤」→
//   核心裡各檔的比例交給再平衡（只管核心）；這張卡片只是整體鳥瞰，只有衛星超過上限才警告。
// 目標存在 allocation:buckets，衛星上限同步換算到投資組合的「短線比例上限」（portfolio:settings）。
// 現金存在 allocation:bucketCash（lib/bucketStore.ts），和再平衡「等著投入的錢」分開，再平衡不會花掉它。
// ⚠️ 金額與持股只在瀏覽器，不會送出。

import { useMemo, useState } from "react";
import Note from "../Note";
import { BUCKET_KEYS, bucketMix, bucketSync, bucketsValid, bucketValues, sanitizeBuckets, type BucketKey, type BucketTargets } from "../../lib/buckets";
import { KEY_BUCKETS, loadBucketCashTwd, saveBucketCashTwd } from "../../lib/bucketStore";
import { sanitizeSettings as sanitizePortfolioSettings, type Holding } from "../../lib/portfolio";
import { KEY_SETTINGS as KEY_PORTFOLIO_SETTINGS } from "../../lib/portfolioStore";
import { readStorage, writeStorage } from "../../lib/storage";
import { fmtMoney } from "../../lib/format";
import { t } from "../../lib/i18n";
import { PORTFOLIO_HREF, REBALANCE_HREF } from "../../lib/route";
import type { IndexData } from "../../lib/types";

const NAME: Record<BucketKey, string> = { core: "核心", sat: "衛星", cash: "現金" };
const ROLE: Record<BucketKey, string> = { core: "長期持有、照目標比例", sat: "自己操盤（短線持股）", cash: "避險、等機會" };
// 類別色（不用紅綠：紅綠是漲跌）
const COLOR: Record<BucketKey, string> = { core: "var(--s1)", sat: "var(--s2)", cash: "var(--s3)" };

interface Props {
  index: IndexData | null;
  holdings: Holding[];
  isSample: boolean;
}

export default function BucketCard({ index, holdings, isSample }: Props) {
  const usdTwd = index?.fx?.USDTWD && index.fx.USDTWD > 0 ? index.fx.USDTWD : 32;
  const [targets, setTargets] = useState<BucketTargets>(() => sanitizeBuckets(readStorage<unknown>(KEY_BUCKETS, null)));
  const [draft, setDraft] = useState<BucketTargets>(targets);
  const [cashTwd, setCashTwd] = useState(() => loadBucketCashTwd(usdTwd));
  const cashUsd = cashTwd / usdTwd;
  const [saved, setSaved] = useState(false);

  const mix = useMemo(() => {
    if (!index || isSample) return null;
    const quotes = Object.fromEntries(index.tickers.map((x) => [x.symbol, { price: x.lastClose, currency: x.currency }]));
    const v = bucketValues(holdings, quotes, usdTwd, cashUsd);
    return { v, m: bucketMix(v, targets) };
  }, [index, isSample, holdings, usdTwd, cashUsd, targets]);

  // 現金用台幣輸入（台灣使用者比較直覺）
  const saveCash = (twd: number) => setCashTwd(saveBucketCashTwd(twd));

  const draftOk = bucketsValid(draft);
  const sync = bucketSync(draft);
  const saveTargets = () => {
    if (!draftOk) return;
    setTargets(draft);
    writeStorage(KEY_BUCKETS, draft);
    // 衛星上限同步到投資組合（分母不同，bucketSync 換算）
    const ps = sanitizePortfolioSettings(readStorage<unknown>(KEY_PORTFOLIO_SETTINGS, null));
    writeStorage(KEY_PORTFOLIO_SETTINGS, { ...ps, shortCapPct: sync.shortCapPct });
    setSaved(true);
  };

  const m = mix?.m ?? null;
  const usd = (v: number) => fmtMoney(v, "USD", 0);

  return (
    <section className="card bucket-card" aria-labelledby="bucket-title">
      <h2 id="bucket-title" className="section-title">
        {t("核心／衛星／現金")}
      </h2>

      {/* 目標（一定顯示）＋現在（有自己的持股才顯示） */}
      <div className="bucket-bars">
        {m && <Bar label={t("現在")} parts={m.rows.map((r) => ({ key: r.key, pct: r.pct }))} />}
        <Bar label={t("目標")} parts={BUCKET_KEYS.map((k) => ({ key: k, pct: targets[k] }))} />
      </div>
      <div className="mini-legend">
        {BUCKET_KEYS.map((k) => (
          <span key={k}>
            <i className="mini-swatch" style={{ background: COLOR[k] }} />
            {t(NAME[k])}
            <small className="muted">{t(ROLE[k])}</small>
          </span>
        ))}
      </div>

      {isSample || !index ? (
        <p className="muted small">
          {t("輸入自己的持股後，這裡會比較你現在的三層比例和目標。")} <a href={PORTFOLIO_HREF}>{t("去投資組合 →")}</a>
        </p>
      ) : !m ? (
        <p className="muted small">{t("還沒有可以計算的持股或現金。")}</p>
      ) : (
        <ul className="bucket-rows">
          {m.rows.map((r) => (
            <li key={r.key} className={r.key === "sat" && r.status === "over" ? "is-warn" : ""}>
              <span className="bucket-name">
                <i className="mini-swatch" style={{ background: COLOR[r.key] }} />
                {t(NAME[r.key])}
              </span>
              <span className="num bucket-now">{r.pct.toFixed(1)}%</span>
              <span className="muted small num">{r.key === "sat" ? t("上限 {0}%", [r.target]) : t("參考 {0}%", [r.target])}</span>
              <span className="small bucket-status">
                {/* 只有衛星超過上限是警告；核心、現金的整體比例只是參考（使用者自己決定要放多少） */}
                {r.key === "sat"
                  ? r.status === "over"
                    ? t("⚠ 超過上限，約多 {0}", [usd(-r.moveUsd)])
                    : t("在上限內")
                  : Math.abs(r.diff) < 0.5
                    ? t("接近參考值")
                    : t(r.diff > 0 ? "比參考多 {0} 個百分點" : "比參考少 {0} 個百分點", [Math.abs(r.diff).toFixed(1)])}
              </span>
            </li>
          ))}
        </ul>
      )}
      {mix && mix.v.missing.length > 0 && <p className="warn-text small">{t("這些持股沒有報價，沒有算進去：{0}", [mix.v.missing.join("、")])}</p>}
      {m?.rows.find((r) => r.key === "sat" && r.status === "over") && (
        <p className="small">{t("衛星超過上限：先停利或停損一部分短線持股，把錢移回核心或現金。")}</p>
      )}
      {/* 核心裡面各檔的比例才是網站幫你看的：交給再平衡（只算核心，衛星和避險現金不會被動到） */}
      <p className="small">
        {t("核心裡各檔的比例由再平衡幫你看：")} <a href={REBALANCE_HREF}>{t("去再平衡 →")}</a>
      </p>
      {/* 現金要一直看得到（使用者找不到收起來的輸入框）；目標比例不常改才收起來 */}
      <label className="field bucket-cash">
        <span>{t("現金（台幣）")}</span>
        <input
          className="text-input num"
          type="number"
          inputMode="decimal"
          min="0"
          step="1000"
          aria-label={t("現金（台幣）")}
          defaultValue={cashTwd > 0 ? cashTwd : ""}
          placeholder={t("例如 100000")}
          onChange={(e) => saveCash(Number(e.target.value))}
        />
      </label>
      <details className="alloc-details">
        <summary>{t("調整目標比例")}</summary>
        <div className="alloc-target-grid">
          {BUCKET_KEYS.map((k) => (
            <label key={k} className="field">
              <span>{k === "sat" ? t("衛星上限 %") : k === "core" ? t("核心 %") : t("現金 %")}</span>
              <input
                className="text-input num"
                type="number"
                inputMode="decimal"
                min="0"
                max="100"
                step="1"
                value={draft[k]}
                onChange={(e) => {
                  setSaved(false);
                  setDraft({ ...draft, [k]: Number(e.target.value) });
                }}
              />
            </label>
          ))}
        </div>
        <p className={`small num ${draftOk ? "muted" : "warn-text"}`}>
          {t("合計 {0}%", [(draft.core + draft.sat + draft.cash).toFixed(1)])}
          {!draftOk && " " + t("（要剛好 100%）")}
        </p>
        <button type="button" className="btn-primary" disabled={!draftOk} onClick={saveTargets}>
          {t("儲存目標比例")}
        </button>
        {saved && <p className="small" role="status">{t("已儲存，並同步到投資組合（短線上限 {0}%）。", [sync.shortCapPct])}</p>}
        <Note>
          {t("衛星是上限：超過才提醒，低於上限不用補。核心和現金的整體比例只是參考，不會提醒；現金是你自己管理的避險資金，再平衡不會拿去買股票。投資組合的「短線比例上限」分母不含現金，存的時候會自動換算＝衛星 ÷（核心＋衛星）。核心裡各檔怎麼分，由下面的機器人建議和再平衡處理。")}
        </Note>
      </details>
    </section>
  );
}

/** 一條 100% 的堆疊橫條（三層各一段，段與段之間留 2px 空隙） */
function Bar({ label, parts }: { label: string; parts: { key: BucketKey; pct: number }[] }) {
  const text = parts.map((p) => `${t(NAME[p.key])} ${p.pct.toFixed(1)}%`).join("、");
  return (
    <div className="bucket-bar-row">
      <span className="small muted bucket-bar-label">{label}</span>
      <div className="bucket-bar" role="img" aria-label={`${label}: ${text}`} title={text}>
        {parts
          .filter((p) => p.pct > 0)
          .map((p) => (
            <span key={p.key} style={{ width: `${p.pct}%`, background: COLOR[p.key] }} />
          ))}
      </div>
    </div>
  );
}
