// 資產配置（#/allocation，入口在投資組合頁）：從 managemoney. 的「智能理財機器人」搬過來，全部在瀏覽器計算
//
// 顯示方式：預設「一步一步」導覽（lib/allocGuide.ts，一次只看一段），可切回「全部顯示」
// 流程：① 風險屬性（KYC＋行為問卷 → λ）→ ② 資產與估計期 → ③ 市場觀點（Black–Litterman）
//      → ④ 配置結果（市值／MVO／BL 權重、效率前緣、報酬估計）→ ⑤ 儲存為目標配置
// 價格用網站每天更新的日線（data 分支），不在瀏覽器抓 Yahoo。台股先用歷史匯率換成美元再算。
// 問卷、觀點、設定、目標配置都只存在 localStorage（allocationStore.ts），不會送到伺服器。

import Note from "../components/Note";
import { useEffect, useMemo, useState } from "react";
import AllocFrontier from "../components/allocation/AllocFrontier";
import RiskForm from "../components/allocation/RiskForm";
import TargetEditor from "../components/allocation/TargetEditor";
import ViewsEditor from "../components/allocation/ViewsEditor";
import OutlookCard from "../components/allocation/OutlookCard";
import WeightsBars from "../components/allocation/WeightsBars";
import OosCard from "../components/allocation/OosCard";
import WalkForwardCard from "../components/allocation/WalkForwardCard";
import BiasChecklist from "../components/BiasChecklist";
import MyPortfolioCompare from "../components/allocation/MyPortfolioCompare";
import StressTestCard from "../components/allocation/StressTestCard";
import AdviceGateCard from "../components/allocation/AdviceGateCard";
import { adviceGate, isBlocked } from "../lib/adviceGate";
import { adviceFileName, buildAdviceRecord } from "../lib/adviceRecord";
import { LOSS_TOLERANCE } from "../lib/stressTest";
import { checkFreshness } from "../lib/freshness";
import { splitsOf } from "../lib/corporateActions";
import { alignToUniverse, heldWeights } from "../lib/myPortfolio";
import { loadHoldings } from "../lib/portfolioStore";
import RebalanceView from "../components/allocation/RebalanceView";
import GoalView from "../components/allocation/GoalView";
import JournalView from "../components/allocation/JournalView";
import { useUsdPrices } from "../components/allocation/useUsdPrices";
import BucketCard from "../components/allocation/BucketCard";
import { splitEtf } from "../lib/buckets";
import {
  DEFAULT_SETTINGS,
  KEY_KYC,
  KEY_SETTINGS,
  KEY_TARGET,
  KEY_VIEWS,
  sanitizeKyc,
  sanitizeSettings,
  sanitizeTarget,
  type AllocSettings,
  type KycState,
  type TargetAllocation,
  type TargetSource,
} from "../lib/allocationStore";
import { t } from "../lib/i18n";
import { assessRisk, kycComplete } from "../lib/riskProfile";
import { allocationInsights, summarize, capFor, DEFAULT_TICKERS, MARKET_CAP_DATE, MAX_ASSETS, runAllocation, sanitizeViews, type View } from "../lib/robo";
import { ALLOCATION_HREF, GOAL_HREF, JOURNAL_HREF, PORTFOLIO_HREF, REBALANCE_HREF } from "../lib/route";
import { readStorage, useStoredState, writeStorage } from "../lib/storage";
import { canGoTo, clampStep, GUIDE_STEPS, initialStep } from "../lib/allocGuide";
import type { IndexData } from "../lib/types";

interface Props {
  index: IndexData | null;
  indexError: string | null;
  redUp: boolean;
  /** plan = 配置（#/allocation）；rebalance = 再平衡；goal = 目標試算；journal = 交易日誌（#/allocation/<分頁>） */
  tab: "plan" | "rebalance" | "goal" | "journal";
}

/** 使用者當地的今天 YYYY-MM-DD（問卷確認日期用） */
function localToday(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 權重陣列 → 目標配置（只留 > 0 的） */
function toTarget(tickers: string[], w: number[], source: TargetSource, profile: string | null): TargetAllocation {
  return { weights: Object.fromEntries(tickers.map((tk, i) => [tk, w[i]]).filter(([, v]) => (v as number) > 0)), source, profile, savedAt: new Date().toISOString().slice(0, 10) };
}

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
const signed = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(2)}%`;

/** 讀 localStorage 並檢查格式；之後每次改變都寫回去 */
function usePersisted<T>(key: string, sanitize: (raw: unknown) => T) {
  const [value, setValue] = useState<T>(() => sanitize(readStorage<unknown>(key, null)));
  useEffect(() => {
    writeStorage(key, value);
  }, [key, value]);
  return [value, setValue] as const;
}

export default function AllocationPage({ index, indexError, redUp, tab }: Props) {
  const known = useMemo(() => new Set(index?.tickers.map((x) => x.symbol) ?? []), [index]);
  const [kyc, setKyc] = usePersisted<KycState>(KEY_KYC, sanitizeKyc);
  const [settings, setSettings] = usePersisted<AllocSettings>(KEY_SETTINGS, (r) => sanitizeSettings(r ?? DEFAULT_SETTINGS));
  const [target, setTarget] = usePersisted<TargetAllocation | null>(KEY_TARGET, sanitizeTarget);

  // 我的投資組合（持股或交易紀錄算出來的；範例持股不算）→ 權重，和機器人的建議放在一起比
  const held = useMemo(() => loadHoldings(splitsOf(index)), [index]);
  const usdTwd = index?.fx?.USDTWD && index.fx.USDTWD > 0 ? index.fx.USDTWD : 32;
  const mine = useMemo(() => {
    if (!index || held.isSample) return null;
    const quotes = Object.fromEntries(index.tickers.map((x) => [x.symbol, { price: x.lastClose, currency: x.currency }]));
    return heldWeights(held.holdings, quotes, usdTwd);
  }, [index, held, usdTwd]);
  // 我的持股裡在觀察清單（有價格）的，依市值大到小
  const mySymbols = useMemo(() => (mine ? mine.symbols.filter((s) => known.size === 0 || known.has(s)) : []), [mine, known]);
  const canUseHoldings = mySymbols.length >= 2;
  const useHoldings = canUseHoldings && (settings.universe === "holdings" || settings.universe === "auto");

  // 資產清單：原本 10 檔（或我的持股）＋自己加的（只留觀察清單裡有的）
  const base = useHoldings ? mySymbols : DEFAULT_TICKERS;
  const allTickers = useMemo(() => {
    const extra = settings.extra.filter((s) => !base.includes(s) && (known.size === 0 || known.has(s)));
    return [...base, ...extra].slice(0, MAX_ASSETS);
  }, [settings.extra, known, base]);

  // ---- 讀價格（每檔一個檔案，有快取；台股換美元）----
  // 近 10 年：讀 public/data/long/ 的長歷史（沒有的資產改用 5 年日線）
  const loadedAll = useUsdPrices(allTickers, index?.fx?.USDTWD, settings.years === 10);

  // 核心只放 ETF：個股（基本面資料的 quoteType 不是 ETF）排除；不知道類型的保留並列出來
  const etfSplit = useMemo(() => (loadedAll ? splitEtf(allTickers, loadedAll.info) : null), [allTickers, loadedAll]);
  // 排除後少於 2 檔就沒辦法算配置 → 不排除，畫面提示
  const etfTooFew = settings.etfOnly && !!etfSplit && etfSplit.etfs.length + etfSplit.unknown.length < 2;
  const excluded = useMemo(() => (settings.etfOnly && etfSplit && !etfTooFew ? etfSplit.stocks : []), [settings.etfOnly, etfSplit, etfTooFew]);
  const tickers = useMemo(() => allTickers.filter((s) => !excluded.includes(s)), [allTickers, excluded]);
  const loaded = useMemo(
    () => (loadedAll && excluded.length > 0 ? { ...loadedAll, series: loadedAll.series.filter((x) => !excluded.includes(x.symbol)) } : loadedAll),
    [loadedAll, excluded],
  );
  const [views, setViews] = usePersisted<View[]>(KEY_VIEWS, (r) => sanitizeViews(r ?? undefined, DEFAULT_TICKERS));
  // 資產被移除時，觀點裡用到它的要換掉
  const safeViews = useMemo(() => sanitizeViews(views, tickers), [views, tickers]);


  const risk = kycComplete(kyc.answers) ? assessRisk(kyc.answers, kyc.texts) : null;
  const rf = typeof index?.riskFree === "number" ? index.riskFree : 0.02;
  const caps = useMemo(() => {
    const out: Record<string, { cap: number; source: string }> = {};
    for (const s of tickers) out[s] = capFor(s, loaded?.info[s] ?? null, settings.caps, index?.fx?.USDTWD, settings.capSource);
    return out;
  }, [tickers, loaded, settings.caps, settings.capSource, index?.fx?.USDTWD]);

  const capNumbers = useMemo(() => Object.fromEntries(Object.entries(caps).map(([k, v]) => [k, v.cap])), [caps]);
  const result = useMemo(() => {
    if (!risk || !loaded || loaded.series.length < 2) return null;
    return runAllocation({
      series: loaded.series,
      caps: capNumbers,
      views: safeViews,
      lambda: risk.lambda,
      rf,
      days: settings.years * 252,
    });
  }, [risk?.lambda, loaded, capNumbers, safeViews, rf, settings.years]); // eslint-disable-line react-hooks/exhaustive-deps

  // 我的組合對齊到資產清單（清單外的持股先拿掉；用「我的持股」當清單時不會有）
  const aligned = useMemo(() => (mine && result ? alignToUniverse(mine, result.tickers) : null), [mine, result]);
  const mineSummary = useMemo(
    () => (aligned && result ? summarize(aligned.w, result.bl.muBl, result.bl.covBl, result.wMkt, result.tickers, rf) : null),
    [aligned, result, rf],
  );
  const candidates = useMemo(() => (result ? { bl: result.wBl, mvo: result.wMvo, market: result.wMkt, equal: result.tickers.map(() => 1 / result.tickers.length), ...(aligned ? { current: aligned.w } : {}) } : null), [result, aligned]);
  // 四種方法現在各自的預期報酬與波動（等權重用歷史平均，和滾動回測的算法一致）
  const current = useMemo(() => {
    if (!result || !candidates) return null;
    const eq = summarize(
      candidates.equal,
      result.annRet.map((x) => x - rf),
      result.annCov,
      result.wMkt,
      result.tickers,
      rf,
    );
    const pick = (x: { ret: number; vol: number }) => ({ ret: x.ret, vol: x.vol });
    return { bl: pick(result.summary.bl), mvo: pick(result.summary.mvo), market: pick(result.summary.market), equal: pick(eq) };
  }, [result, candidates, rf]);
  // ---- 建議前檢查（課程第 12 單元：資料缺漏、過期、矛盾 → 補問或暫停個人化建議）----
  const [stressRows, setStressRows] = useState<{ name: string; loss: number }[] | null>(null);
  const today = localToday();
  const dataMissed = useMemo(() => checkFreshness((index?.tickers ?? []).map((x) => x.lastDate))?.missed ?? null, [index]);
  const gate = useMemo(() => {
    const tol = risk ? LOSS_TOLERANCE[risk.profile] : undefined;
    return adviceGate({
      today,
      kycComplete: kycComplete(kyc.answers),
      kycUpdatedAt: kyc.updatedAt,
      baseline: risk?.baseline ?? null,
      profile: risk?.profile ?? null,
      targetProfile: target?.profile ?? null,
      dataMissedDays: dataMissed,
      stressBreaches: tol === undefined ? [] : (stressRows ?? []).filter((r) => r.loss > tol),
    });
  }, [today, kyc, risk?.baseline, risk?.profile, target?.profile, dataMissed, stressRows]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = isBlocked(gate);

  // ---- 一步一步導覽（lib/allocGuide.ts）：問卷做完 → 下一步 → 下一步；也可以切回「全部顯示」----
  const [mode, setMode] = useStoredState<string>("allocation:mode", "guide");
  const guide = mode !== "all"; // 存的值被改壞也當成導覽模式
  const guideState = { kycDone: kycComplete(kyc.answers) };
  const [stepRaw, setStep] = useState(() => initialStep(guideState));
  const step = clampStep(stepRaw, guideState);
  const goStep = (i: number) => {
    setStep(i);
    // 換步驟時回到步驟列，不然按完「下一步」畫面還停在原本的下方
    document.querySelector(".alloc-guide-bar")?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  // 壓力測試的組合：我的組合（全部核心持股）、已存的目標配置、BL 建議
  const assetInfo = useMemo(() => Object.fromEntries((index?.tickers ?? []).map((x) => [x.symbol, { currency: x.currency, category: x.category }])), [index]);
  const stressPortfolios = useMemo(() => {
    const out: Record<string, Record<string, number>> = {};
    if (mine) out["我的組合"] = Object.fromEntries(mySymbols.map((s) => [s, mine.weights[s]]));
    if (target) out["目標配置"] = target.weights;
    if (result) out["Black–Litterman"] = Object.fromEntries(result.tickers.map((s, i) => [s, result.wBl[i]]).filter(([, w]) => (w as number) > 0));
    return out;
  }, [mine, mySymbols, target, result]);

  /** 下載可審查的建議單（建議 ≠ 交易指令；只在瀏覽器產生，不上傳） */
  const downloadAdvice =
    result && risk
      ? () => {
          const now = new Date();
          const rec = buildAdviceRecord({
            now,
            profile: risk.profile,
            lambda: risk.lambda,
            kycUpdatedAt: kyc.updatedAt,
            dataDate: index?.tickers[0]?.lastDate ?? null,
            estimation: { from: result.from, to: result.to, years: settings.years, capSource: settings.capSource, rf, views: safeViews.filter((v) => v.on).length, universe: useHoldings ? "holdings" : "default" },
            method: "Black–Litterman",
            tickers: result.tickers,
            weights: result.wBl,
            rationale: allocationInsights(result).map((x) => x.text.replace(/\{(\d+)\}/g, (_, i) => String(x.params[Number(i)] ?? ""))),
            checks: gate,
            stress: stressRows?.map((r) => ({ scenario: r.name, loss: r.loss })),
          });
          const url = URL.createObjectURL(new Blob([JSON.stringify(rec, null, 2)], { type: "application/json" }));
          const a = document.createElement("a");
          a.href = url;
          a.download = adviceFileName(now);
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      : null;

  const addable = (index?.tickers ?? []).filter((x) => !allTickers.includes(x.symbol));
  const missingCaps = tickers.filter((s) => caps[s]?.source === "missing" || caps[s]?.source === "user");

  if (indexError)
    return (
      <div className="card">
        <p className="error">{t("資料讀取失敗：{0}", [indexError])}</p>
      </div>
    );

  // ---- 畫面的各個區塊：「全部顯示」依序排出來；「一步一步」每次只放一段 ----
  // 結果還算不出來時（問卷沒填、價格載入中）顯示的訊息；算得出來是 null
  const notReady = !risk ? (
    <p className="muted">{t("先完成 ① 風險屬性問卷。")}</p>
  ) : !loaded ? (
    <p className="muted empty">{t("載入中…")}</p>
  ) : !result ? (
    <p className="muted">{t("價格資料不足，無法計算。")}</p>
  ) : null;
  const quizView = <RiskForm kyc={kyc} onChange={(k) => setKyc({ ...k, updatedAt: localToday() })} result={risk} />;
  const assetsView = (
    <section className="card" aria-labelledby="alloc-assets">
      <h2 id="alloc-assets" className="section-title">
        {t("② 資產與估計期")}
      </h2>
      <div className="field alloc-years">
        <span>{t("資產清單")}</span>
        <div className="segmented" role="radiogroup" aria-label={t("資產清單")}>
          <button type="button" role="radio" aria-checked={!useHoldings} className={!useHoldings ? "active" : ""} onClick={() => setSettings({ ...settings, universe: "default" })}>
            {t("原本的 10 檔")}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={useHoldings}
            className={useHoldings ? "active" : ""}
            disabled={!canUseHoldings}
            onClick={() => setSettings({ ...settings, universe: "holdings" })}
          >
            {t("我的持股（{0} 檔）", [mySymbols.length])}
          </button>
        </div>
      </div>
      {!canUseHoldings && (
        <p className="muted small">
          {held.isSample || !mine ? t("輸入自己的持股後，這裡會分析你持有的資產。") : t("你的持股在觀察清單裡少於 2 檔，無法只用持股計算。")}{" "}
          <a href={PORTFOLIO_HREF}>{t("去投資組合 →")}</a>
        </p>
      )}
      {useHoldings && mine && (
        <p className="muted small">{mine.coreOnly ? t("用你的核心持股（依市值排序，短線部位不算）。持股改了，這裡會跟著變。") : t("用你的持股（依市值排序）。持股改了，這裡會跟著變。")}</p>
      )}
      <div className="alloc-chips">
        {allTickers.map((s) => (
          <span key={s} className={`alloc-chip${excluded.includes(s) ? " is-off" : ""}`} title={excluded.includes(s) ? t("個股：核心只放 ETF，已排除") : undefined}>
            {s}
            {!base.includes(s) && (
              <button type="button" aria-label={t("移除 {0}", [s])} onClick={() => setSettings({ ...settings, extra: settings.extra.filter((x) => x !== s) })}>
                ×
              </button>
            )}
          </span>
        ))}
        {allTickers.length < MAX_ASSETS && addable.length > 0 && (
          <select aria-label={t("加入資產")} value="" onChange={(e) => e.target.value && setSettings({ ...settings, extra: [...settings.extra, e.target.value] })}>
            <option value="">{t("＋ 加入資產")}</option>
            {addable.map((x) => (
              <option key={x.symbol} value={x.symbol}>
                {x.symbol} {x.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {/* 核心只放 ETF：個股屬於自己操盤的衛星（使用者的核心＋衛星＋現金架構） */}
      <label className="check alloc-etf-only">
        <input type="checkbox" checked={settings.etfOnly} onChange={(e) => setSettings({ ...settings, etfOnly: e.target.checked })} />
        <span>{t("核心只放 ETF（個股留給衛星自己操盤）")}</span>
      </label>
      {settings.etfOnly && excluded.length > 0 && <p className="muted small">{t("已排除個股：{0}", [excluded.join("、")])}</p>}
      {settings.etfOnly && etfSplit && etfSplit.unknown.length > 0 && !etfTooFew && (
        <p className="muted small">{t("這些資產沒有基本面資料、不知道是不是 ETF，先保留：{0}", [etfSplit.unknown.join("、")])}</p>
      )}
      {etfTooFew && <p className="warn-text small">{t("ETF 少於 2 檔，無法只用 ETF 計算，先用全部資產。可以從下面「＋ 加入資產」加 ETF。")}</p>}
      {missingCaps.length > 0 && (
        <div className="alloc-caps">
          <p className="small">{t("下面的資產沒有市值資料（多半是 ETF），請填資產規模（十億美元），用來算市值權重：")}</p>
          <div className="alloc-target-grid">
            {missingCaps.map((s) => (
              <label key={s} className="field">
                <span>{s}</span>
                <input
                  className="text-input num"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  placeholder="50"
                  value={settings.caps[s] ?? ""}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    const next = { ...settings.caps };
                    if (v > 0) next[s] = v;
                    else delete next[s];
                    setSettings({ ...settings, caps: next });
                  }}
                />
              </label>
            ))}
          </div>
        </div>
      )}
      {/* 估計期、市值來源是進階設定：一般使用者用預設值就好，收起來 */}
      <details className="alloc-details alloc-advanced">
      <summary>{t("進階設定（估計期、市值來源）")}</summary>
      <div className="field alloc-years">
        <span>{t("估計期（用最近幾年的日報酬估計報酬與風險）")}</span>
        <div className="segmented" role="radiogroup" aria-label={t("估計期")}>
          {([3, 5, 10] as const).map((y) => (
            <button
              key={y}
              type="button"
              role="radio"
              aria-checked={settings.years === y}
              className={settings.years === y ? "active" : ""}
              onClick={() => setSettings({ ...settings, years: y })}
            >
              {t("近 {0} 年", [y])}
            </button>
          ))}
        </div>
      </div>
      <div className="field alloc-years">
        <span>{t("市值權重的來源")}</span>
        <div className="segmented" role="radiogroup" aria-label={t("市值權重的來源")}>
          {(
            [
              ["latest", t("最新市值")],
              ["2023", t("{0} 固定值", [MARKET_CAP_DATE])],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={settings.capSource === k} className={settings.capSource === k ? "active" : ""} onClick={() => setSettings({ ...settings, capSource: k })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <Note>
        {settings.capSource === "latest"
          ? t("市值權重用最新資料：個股用市值、ETF 用資產規模（每天更新；抓不到的原本 10 檔用 {0} 的值）。注意：用「現在」的市值回頭看過去，是一種前視偏誤，樣本外驗證會用到。", [MARKET_CAP_DATE])
          : t("原本 10 檔的市值權重用 {0} 的市值／ETF 規模（和原本的版本一致）；加入的個股用基本面資料的市值。", [MARKET_CAP_DATE])}
        {settings.years === 10 && " " + t("近 10 年：用約 10 年的每日收盤價（只有資產配置用，看盤頁仍是 5 年）。")}
      </Note>
      </details>
      {loaded?.shortHistory.length ? <p className="warn-text small">{t("這些資產沒有 10 年資料（上市較晚或資料還沒更新），用現有的日線：{0}；所有資產對齊到共同的日期，估計期可能比 10 年短。", [loaded.shortHistory.join("、")])}</p> : null}
      {loaded?.failed.length ? <p className="warn-text small">{t("讀不到這些資產的價格，先略過：{0}", [loaded.failed.join("、")])}</p> : null}
    </section>
  );
  const viewsView = (
    <details className="card alloc-views-fold">
      <summary className="section-title">{t("③ 加入你的看法（選填）")}</summary>
      <ViewsEditor views={safeViews} tickers={tickers} onChange={setViews} />
    </details>
  );
  const recommendView = result && risk ? (
    <>
      <AdviceGateCard issues={gate} onConfirmKyc={() => setKyc({ ...kyc, updatedAt: localToday() })} onDownload={downloadAdvice} />
      <Note label={t("ⓘ 計算參數")}>
        {t("估計期 {0} ～ {1}（{2} 個交易日）・無風險利率 {3}・λ = {4}（{5}）・δ = 2.5・τ = 0.05", [result.from, result.to, result.nDays, pct(rf, 2), risk.lambda, t(risk.profile)])}
      </Note>
      {/* 未來一年預期：預期報酬、夏普值、範圍、賠錢機率（使用者要求放在看得到的地方，不收進詳細數字） */}
      <OutlookCard
        rf={rf}
        rows={[
          ...(mineSummary ? [{ label: t("我的組合（現在）"), ret: mineSummary.ret, vol: mineSummary.vol }] : []),
          { label: t("Black–Litterman 建議"), ret: result.summary.bl.ret, vol: result.summary.bl.vol },
          { label: t("市值權重"), ret: result.summary.market.ret, vol: result.summary.market.vol, ref: true },
        ]}
      />
      <h3 className="alloc-sub">{t("權重比較")}</h3>
      <WeightsBars
        tickers={result.tickers}
        series={[
          ...(aligned ? [{ label: t("我的組合"), color: "var(--s4)", w: aligned.w }] : []),
          { label: t("市值權重"), color: "var(--s1)", w: result.wMkt },
          { label: "MVO", color: "var(--s2)", w: result.wMvo },
          { label: "Black–Litterman", color: "var(--s3)", w: result.wBl },
        ]}
      />
      <details className="alloc-details">
      <summary>{t("看詳細數字（效率前緣、配置摘要）")}</summary>
      <h3 className="alloc-sub">{t("效率前緣")}</h3>
      <AllocFrontier
        mvo={result.frontierMvo.map(([v, r]) => ({ vol: v, ret: r + rf }))}
        bl={result.frontierBl.map(([v, r]) => ({ vol: v, ret: r + rf }))}
        points={[
          { label: t("市值組合"), color: "var(--s1)", p: { vol: result.summary.market.vol, ret: result.summary.market.ret } },
          { label: t("MVO 最適"), color: "var(--s2)", p: { vol: result.summary.mvo.vol, ret: result.summary.mvo.ret }, star: true },
          { label: t("BL 最適"), color: "var(--s3)", p: { vol: result.summary.bl.vol, ret: result.summary.bl.ret }, star: true },
          ...(mineSummary ? [{ label: t("我的組合"), color: "var(--s4)", p: { vol: mineSummary.vol, ret: mineSummary.ret } }] : []),
        ]}
      />
      <h3 className="alloc-sub">{t("配置摘要")}</h3>
      <div className="alloc-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t("組合")}</th>
              <th className="num">{t("預期報酬")}</th>
              <th className="num">{t("波動")}</th>
              <th className="num">{t("夏普值")}</th>
              <th>{t("最大權重")}</th>
              <th className="num">{t("有效資產數")}</th>
              <th className="num">{t("與市值權重偏離")}</th>
            </tr>
          </thead>
          <tbody>
            {[
              ...(mineSummary ? ([[t("我的組合（現在）"), mineSummary]] as const) : []),
              [t("市值權重"), result.summary.market] as const,
              ["MVO", result.summary.mvo] as const,
              ["Black–Litterman", result.summary.bl] as const,
            ].map(([name, s]) => (
              <tr key={name}>
                <td>{name}</td>
                <td className="num">{pct(s.ret)}</td>
                <td className="num">{pct(s.vol)}</td>
                <td className="num">{s.sharpe === null ? "—" : s.sharpe.toFixed(2)}</td>
                <td>
                  {s.maxTicker} <span className="num">{pct(s.maxW)}</span>
                </td>
                <td className="num">{s.effective.toFixed(1)}</td>
                <td className="num">{pct(s.deviation)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </details>
      {/* 白話重點很長：收起來，想看「為什麼這樣配」再點開 */}
      <Note label={t("ⓘ 為什麼這樣配？")}>
        <ul className="alloc-insights">
          {allocationInsights(result).map((x, i) => (
            <li key={i}>{t(x.text, x.params)}</li>
          ))}
        </ul>
      </Note>
    </>
  ) : null;
  const compareView =
    result && risk && aligned && mineSummary ? (
      <MyPortfolioCompare
        tickers={result.tickers}
        mine={aligned}
        mineSummary={mineSummary}
        bl={result.wBl}
        blSummary={result.summary.bl}
        targetSource={target?.source ?? null}
        onSaveBl={() => setTarget(toTarget(result.tickers, result.wBl, "bl", risk.profile))}
        onKeepMine={() => setTarget(toTarget(result.tickers, aligned.w, "current", risk.profile))}
        locked={locked}
      />
    ) : null;
  const stressView =
    result && risk ? <StressTestCard portfolios={stressPortfolios} info={assetInfo} usdTwd={index?.fx?.USDTWD} profile={risk.profile} suggestedKey="Black–Litterman" onResult={setStressRows} defaultOpen={guide} /> : null;
  const backtestView = result && risk ? (
    <>
      {candidates && current && (
        <WalkForwardCard
          defaultOpen={guide}
          tickers={result.tickers}
          usdTwd={index?.fx?.USDTWD}
          caps={capNumbers}
          views={safeViews}
          lambda={risk.lambda}
          rf={rf}
          candidates={candidates}
          current={current}
          savedSource={target?.source ?? null}
          profile={risk.profile}
          onSave={setTarget}
          locked={locked}
        />
      )}
      <details className="alloc-details">
        <summary>{t("預期報酬估計：歷史平均、均衡先驗、BL 後驗")}</summary>
        <div className="alloc-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t("資產")}</th>
                <th className="num">{t("市值權重")}</th>
                <th className="num">{t("歷史平均報酬")}</th>
                <th className="num">{t("均衡先驗 Π")}</th>
                <th className="num">{t("BL 後驗")}</th>
                <th className="num">{t("後驗 − 先驗")}</th>
              </tr>
            </thead>
            <tbody>
              {result.tickers.map((s, i) => (
                <tr key={s}>
                  <td>{s}</td>
                  <td className="num">{pct(result.wMkt[i])}</td>
                  <td className="num">{pct(result.annRet[i], 2)}</td>
                  <td className="num">{pct(result.bl.pi[i] + rf, 2)}</td>
                  <td className="num">{pct(result.bl.muBl[i] + rf, 2)}</td>
                  <td className="num">{signed(result.bl.muBl[i] - result.bl.pi[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Note>{t("均衡先驗 Π = δΣw_mkt（市值權重反推的市場共識報酬）；BL 後驗 = 依觀點與信心調整後的報酬。數字都是根據歷史資料與假設參數算出的模型結果，不代表未來報酬。")}</Note>
      </details>
      <OosCard
        series={loaded!.series}
        caps={capNumbers}
        views={safeViews}
        lambda={risk.lambda}
        rf={rf}
        days={settings.years * 252}
      />
      <BiasChecklist context="allocation" />
    </>
  ) : null;
  const targetView =
    result && candidates ? <TargetEditor tickers={result.tickers} candidates={candidates} profile={risk?.profile ?? null} saved={target} onSave={setTarget} onDelete={() => setTarget(null)} locked={locked} /> : null;

  return (
    <div className="alloc">
      <div className="card alloc-head">
        <div>
          <h1 className="alloc-title">{t("資產配置")}</h1>
          <p className="muted small">{t("依你的風險屬性算出建議配置；資料只存在這個瀏覽器。")}</p>
        </div>
        <a className="btn-ghost" href={PORTFOLIO_HREF}>
          ← {t("投資組合")}
        </a>
        <nav className="segmented alloc-tabs" aria-label={t("資產配置分頁")}>
          {(
            [
              ["plan", ALLOCATION_HREF, "配置"],
              ["rebalance", REBALANCE_HREF, "再平衡"],
              ["goal", GOAL_HREF, "目標試算"],
              ["journal", JOURNAL_HREF, "交易日誌"],
            ] as const
          ).map(([k, href, label]) => (
            <a key={k} href={href} className={tab === k ? "active" : ""} aria-current={tab === k ? "page" : undefined}>
              {t(label)}
            </a>
          ))}
        </nav>
      </div>

      {/* 整體的三層比例（核心／衛星／現金）放最上面：下面機器人算的只是「核心」裡怎麼分 */}
      {/* 等匯率讀到才顯示：現金是台幣、持股要換美元 */}
      {tab === "plan" && index && <BucketCard index={index} holdings={held.holdings} isSample={held.isSample} />}
      {tab === "plan" && (
        <div className="segmented alloc-mode" role="radiogroup" aria-label={t("顯示方式")}>
          {(
            [
              ["guide", "一步一步"],
              ["all", "全部顯示"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={(k === "guide") === guide} className={(k === "guide") === guide ? "active" : ""} onClick={() => setMode(k)}>
              {t(label)}
            </button>
          ))}
        </div>
      )}
      {tab === "rebalance" ? (
        <RebalanceView index={index} target={target} years={settings.years} onSaveTarget={setTarget} />
      ) : tab === "goal" ? (
        <GoalView index={index} target={target} />
      ) : tab === "journal" ? (
        <JournalView index={index} redUp={redUp} />
      ) : (
        guide ? (
          <div className="alloc-guided">
            <nav className="alloc-guide-bar" aria-label={t("配置步驟")}>
              <ol>
                {GUIDE_STEPS.map((g, i) => (
                  <li key={g.id} className={i === step ? "current" : i < step ? "done" : ""}>
                    <button type="button" onClick={() => goStep(i)} disabled={!canGoTo(i, guideState)} aria-current={i === step ? "step" : undefined}>
                      <span className="alloc-guide-dot num" aria-hidden="true">{i < step ? "✓" : i + 1}</span>
                      <span className="alloc-guide-label">{t(g.label)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
            <h2 className="alloc-guide-title">{t(GUIDE_STEPS[step].title)}</h2>
            {GUIDE_STEPS[step].id === "quiz" ? (
              quizView
            ) : GUIDE_STEPS[step].id === "assets" ? (
              <>
                {assetsView}
                {viewsView}
              </>
            ) : GUIDE_STEPS[step].id === "advice" ? (
              <section className="card" aria-label={t("建議配置")}>{notReady ?? recommendView}</section>
            ) : GUIDE_STEPS[step].id === "compare" ? (
              <section className="card" aria-label={t("和我的組合比較")}>
                {notReady ??
                  (compareView || (
                    <p className="muted">
                      {t("還沒有輸入自己的持股，沒有東西可以比。可以先跳過，之後再回來看。")} <a href={PORTFOLIO_HREF}>{t("去投資組合 →")}</a>
                    </p>
                  ))}
              </section>
            ) : GUIDE_STEPS[step].id === "stress" ? (
              <section className="card" aria-label={t("壓力測試")}>{notReady ?? stressView}</section>
            ) : GUIDE_STEPS[step].id === "backtest" ? (
              <section className="card" aria-label={t("回測")}>{notReady ?? backtestView}</section>
            ) : (
              <>
                {targetView ?? <section className="card">{notReady}</section>}
                <section className="card alloc-guide-next">
                  <p>{t("存好目標配置後，接下來可以：")}</p>
                  <div className="alloc-guide-links">
                    <a className="btn-primary" href={REBALANCE_HREF}>{t("再平衡：要買賣多少？")}</a>
                    <a className="btn-ghost" href={GOAL_HREF}>{t("目標試算：多久存到目標？")}</a>
                  </div>
                </section>
              </>
            )}
            <div className="alloc-guide-nav">
              <button type="button" className="btn-ghost" onClick={() => goStep(step - 1)} disabled={step === 0}>
                ← {t("上一步")}
              </button>
              <span className="muted small num">
                {step + 1} / {GUIDE_STEPS.length}
              </span>
              {step < GUIDE_STEPS.length - 1 ? (
                <button type="button" className="btn-primary" onClick={() => goStep(step + 1)} disabled={!canGoTo(step + 1, guideState)}>
                  {t("下一步")} →
                </button>
              ) : (
                <span />
              )}
            </div>
            {!guideState.kycDone && step === 0 && <p className="muted small alloc-guide-hint">{t("5 題都回答完才能到下一步。")}</p>}
          </div>
        ) : (
        <>
          {quizView}
          {assetsView}
          {/* 觀點是選填的進階功能，預設收起來 */}
          {viewsView}
          <section className="card" aria-labelledby="alloc-result">
            <h2 id="alloc-result" className="section-title">
              {t("④ 配置結果")}
            </h2>
            {notReady ?? (
              <>
                {recommendView}
                {compareView}
                {stressView}
                {backtestView}
              </>
            )}
          </section>
          {targetView}
        </>
        )
      )}
      <p className="hint alloc-foot">{t("本頁的模型結果只供學習參考，非投資建議。")}</p>
    </div>
  );
}
