// 再平衡：守住目標配置，同時讓交易次數與手續費最少（純函式，測試在 rebalance.test.ts）
//
// 只算投資組合裡標記為「核心」的部位（短線照原本的停損停利規則，不納入）。
// 金額一律換成美元（台股用最新匯率），股數一律整股、無條件捨去。
//
// 規則（使用者訂的）：
//   1. 容忍區間：偏離超過「絕對門檻（預設 ±5 個百分點）」或「相對門檻（預設目標權重的 ±25%）」任一個才算偏離；
//      在區間內不為了再平衡而賣出
//   2. 先用新資金（每月投入＋累積的現金）買「最低於目標」的資產（一次補滿一檔再換下一檔，交易筆數最少）
//   3. 只用新資金拉不回區間時，完整再平衡模式才賣出超配的資產，從超配最多的開始賣
//   4. 單筆手續費超過該筆金額 0.5%（可調）就不交易，改成「累積到下次」
//   5. 同一檔的買賣合併成一筆
//   6. 成本效益：手續費佔總資產超過 0.1%（可調）而波動改善很小時，建議「這次不動」
// 新資金一定會投入（只是挑最缺的買）；容忍區間決定的是「要不要賣」。
//
// 政策參數（課程「再平衡規則」的框架：什麼時候檢查、什麼條件觸發、觸發後交易到哪裡）：
//   rule：混合式（定期檢查、越界才交易，預設）／門檻式（隨時檢查、越界就交易）／日曆式（到期就調回，不看區間）
//   destination：回到目標（交易量最大）／回到容忍帶邊緣（交易量最少）／部分回復（補一定比例）
//   現金也是一類資產：權重的分母包含現金，現金可以有自己的目標權重（cashTargetPct，預設 0）
//   成本 = 手續費（含台股交易稅）＋ 價差與滑價（bps）＋ 市場衝擊（平方根模型，個人下單量通常趨近 0）

import { quadForm, type Matrix } from "./linalg";
import type { Holding } from "./portfolio";
import type { Transaction } from "./transactions";

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------

export interface FeeSettings {
  /** 美股 ETF：每筆固定（美元）—— 國泰複委託 */
  usEtfFlat: number;
  /** 美股個股：成交金額的 %（0.08 = 0.08%） */
  usStockPct: number;
  /** 台股手續費率 %（0.1425）× 折扣（0.6 = 6 折），每筆最低（台幣） */
  twPct: number;
  twDiscount: number;
  twMinTwd: number;
  /** 台股賣出交易稅 %：ETF 0.1、個股 0.3 */
  twTaxEtfPct: number;
  twTaxStockPct: number;
}

export const DEFAULT_FEES: FeeSettings = { usEtfFlat: 3, usStockPct: 0.08, twPct: 0.1425, twDiscount: 0.6, twMinTwd: 1, twTaxEtfPct: 0.1, twTaxStockPct: 0.3 };

export interface RebalanceSettings {
  mode: "cash" | "full";
  /** 這個月要投入的金額與幣別 */
  contribution: number;
  contributionCurrency: "TWD" | "USD";
  /** 累積的現金（配息、上次沒買完的），美元 */
  cashUsd: number;
  /** 容忍區間（百分點、%）；overrides 可以每檔各自設定 */
  absPct: number;
  relPct: number;
  overrides: Record<string, { absPct?: number; relPct?: number }>;
  /** 緊急門檻（百分點） */
  emergencyPct: number;
  /** 手續費超過金額的幾 % 就不交易 */
  minTradeFeePct: number;
  /** 手續費佔總資產超過幾 % 而且波動改善小於 minImprovePct 個百分點 → 建議這次不動 */
  costThresholdPct: number;
  minImprovePct: number;
  frequency: "monthly" | "quarterly";
  fees: FeeSettings;
  /** 規則：hybrid 混合式／threshold 門檻式／calendar 日曆式 */
  rule: "hybrid" | "threshold" | "calendar";
  /** 觸發後交易到哪裡：target 目標／edge 容忍帶邊緣／partial 部分回復（partialPct %） */
  destination: "target" | "edge" | "partial";
  partialPct: number;
  /** 現金的目標權重（%） */
  cashTargetPct: number;
  /** 價差＋滑價（bps，每筆成交金額）：ETF、個股 */
  spreadBpsEtf: number;
  spreadBpsStock: number;
  /** 市場衝擊係數 k：衝擊 ≈ k × 日波動 × √(下單金額 ÷ 日均成交金額) */
  impactCoef: number;
}

export const DEFAULT_REBALANCE: RebalanceSettings = {
  mode: "cash",
  contribution: 0,
  contributionCurrency: "TWD",
  cashUsd: 0,
  absPct: 5,
  relPct: 25,
  overrides: {},
  emergencyPct: 10,
  minTradeFeePct: 0.5,
  costThresholdPct: 0.1,
  minImprovePct: 0.25,
  frequency: "monthly",
  fees: DEFAULT_FEES,
  rule: "hybrid",
  destination: "target",
  partialPct: 50,
  cashTargetPct: 0,
  spreadBpsEtf: 2,
  spreadBpsStock: 5,
  impactCoef: 1,
};

const num = (v: unknown, def: number, min = 0, max = Infinity) => (typeof v === "number" && Number.isFinite(v) ? Math.min(Math.max(v, min), max) : def);

/** localStorage 讀回來的設定要檢查（舊版、改壞的都不能讓頁面出錯） */
export function sanitizeRebalanceSettings(raw: unknown): RebalanceSettings {
  const o = (raw ?? {}) as Partial<RebalanceSettings>;
  const d = DEFAULT_REBALANCE;
  const f = (o.fees ?? {}) as Partial<FeeSettings>;
  const overrides: RebalanceSettings["overrides"] = {};
  for (const [k, v] of Object.entries(o.overrides ?? {})) {
    const x = v as { absPct?: unknown; relPct?: unknown };
    const ov: { absPct?: number; relPct?: number } = {};
    if (typeof x?.absPct === "number" && x.absPct > 0) ov.absPct = Math.min(x.absPct, 100);
    if (typeof x?.relPct === "number" && x.relPct > 0) ov.relPct = Math.min(x.relPct, 1000);
    if (Object.keys(ov).length) overrides[k] = ov;
  }
  return {
    mode: o.mode === "full" ? "full" : "cash",
    contribution: num(o.contribution, 0, 0, 1e10),
    contributionCurrency: o.contributionCurrency === "USD" ? "USD" : "TWD",
    cashUsd: num(o.cashUsd, 0, 0, 1e9),
    absPct: num(o.absPct, d.absPct, 0.1, 100),
    relPct: num(o.relPct, d.relPct, 1, 1000),
    overrides,
    emergencyPct: num(o.emergencyPct, d.emergencyPct, 0.1, 100),
    minTradeFeePct: num(o.minTradeFeePct, d.minTradeFeePct, 0, 100),
    costThresholdPct: num(o.costThresholdPct, d.costThresholdPct, 0, 100),
    minImprovePct: num(o.minImprovePct, d.minImprovePct, 0, 100),
    frequency: o.frequency === "quarterly" ? "quarterly" : "monthly",
    rule: o.rule === "threshold" || o.rule === "calendar" ? o.rule : "hybrid",
    destination: o.destination === "edge" || o.destination === "partial" ? o.destination : "target",
    partialPct: num(o.partialPct, d.partialPct, 1, 100),
    cashTargetPct: num(o.cashTargetPct, d.cashTargetPct, 0, 99),
    spreadBpsEtf: num(o.spreadBpsEtf, d.spreadBpsEtf, 0, 1000),
    spreadBpsStock: num(o.spreadBpsStock, d.spreadBpsStock, 0, 1000),
    impactCoef: num(o.impactCoef, d.impactCoef, 0, 10),
    fees: {
      usEtfFlat: num(f.usEtfFlat, DEFAULT_FEES.usEtfFlat, 0, 1000),
      usStockPct: num(f.usStockPct, DEFAULT_FEES.usStockPct, 0, 10),
      twPct: num(f.twPct, DEFAULT_FEES.twPct, 0, 10),
      twDiscount: num(f.twDiscount, DEFAULT_FEES.twDiscount, 0, 1),
      twMinTwd: num(f.twMinTwd, DEFAULT_FEES.twMinTwd, 0, 1000),
      twTaxEtfPct: num(f.twTaxEtfPct, DEFAULT_FEES.twTaxEtfPct, 0, 10),
      twTaxStockPct: num(f.twTaxStockPct, DEFAULT_FEES.twTaxStockPct, 0, 10),
    },
  };
}

// ---------------------------------------------------------------------------
// 資產、手續費、容忍區間
// ---------------------------------------------------------------------------

export interface RebalanceAsset {
  symbol: string;
  currency: string;
  isEtf: boolean;
  /** 每股價格（美元） */
  priceUsd: number;
  /** 目前持有的核心股數 */
  shares: number;
  /** 目標權重（0～1） */
  target: number;
  /** 市場衝擊用：近 20 天的日報酬標準差、日均成交金額（美元）；沒有就不算衝擊 */
  dailyVol?: number;
  advUsd?: number;
}

/** 一筆交易的手續費（美元）；賣出台股另加交易稅。usdTwd = 1 美元換多少台幣 */
export function tradeFee(a: Pick<RebalanceAsset, "currency" | "isEtf">, side: "buy" | "sell", amountUsd: number, fees: FeeSettings, usdTwd: number): number {
  if (amountUsd <= 0) return 0;
  if (a.currency === "TWD") {
    const fee = Math.max((amountUsd * fees.twPct * fees.twDiscount) / 100, fees.twMinTwd / usdTwd);
    const tax = side === "sell" ? (amountUsd * (a.isEtf ? fees.twTaxEtfPct : fees.twTaxStockPct)) / 100 : 0;
    return fee + tax;
  }
  return a.isEtf ? fees.usEtfFlat : (amountUsd * fees.usStockPct) / 100;
}

/**
 * 一筆交易的全部成本（美元）：
 *   fee：手續費（含台股賣出交易稅），真的從帳戶扣的錢
 *   spread：價差與滑價（成交金額 × bps），反映在成交價上
 *   impact：市場衝擊，平方根模型（類似 I-star 的簡化版）：k × 日波動 × √(金額 ÷ 日均成交金額) × 金額
 *           個人下單量相對日均量非常小，通常趨近 0；這是「簡單的基準模型」，之後有實際成交資料才能驗證
 */
export function tradeCost(
  a: Pick<RebalanceAsset, "currency" | "isEtf" | "dailyVol" | "advUsd">,
  side: "buy" | "sell",
  amountUsd: number,
  s: Pick<RebalanceSettings, "fees" | "spreadBpsEtf" | "spreadBpsStock" | "impactCoef">,
  usdTwd: number,
): { fee: number; spread: number; impact: number; total: number } {
  if (amountUsd <= 0) return { fee: 0, spread: 0, impact: 0, total: 0 };
  const fee = tradeFee(a, side, amountUsd, s.fees, usdTwd);
  const spread = (amountUsd * (a.isEtf ? s.spreadBpsEtf : s.spreadBpsStock)) / 10000;
  const impact = a.dailyVol && a.advUsd && a.advUsd > 0 ? s.impactCoef * a.dailyVol * Math.sqrt(amountUsd / a.advUsd) * amountUsd : 0;
  return { fee, spread, impact, total: fee + spread + impact };
}

/** 近 n 天的日報酬標準差與日均成交金額（成交量是 0 的日子略過：那是補資料的日子，不是真的沒成交） */
export function liquidityStats(close: (number | null)[], volume: (number | null)[] | undefined, toUsd: number, n = 20): { dailyVol?: number; advUsd?: number } {
  const c = close.slice(-(n + 1)).filter((v): v is number => typeof v === "number" && v > 0);
  const rets = c.slice(1).map((v, i) => v / c[i] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const dailyVol = rets.length > 5 ? Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1)) : undefined;
  const dv: number[] = [];
  if (volume) {
    const k = close.length;
    for (let i = Math.max(0, k - n); i < k; i++) {
      const v = volume[i];
      const p = close[i];
      if (typeof v === "number" && v > 0 && typeof p === "number" && p > 0) dv.push(v * p * toUsd);
    }
  }
  return { dailyVol, advUsd: dv.length >= 5 ? dv.reduce((a, b) => a + b, 0) / dv.length : undefined };
}

/** 某檔的容忍區間（權重單位，例如 0.05）：絕對門檻與相對門檻 */
export function bandOf(symbol: string, target: number, s: Pick<RebalanceSettings, "absPct" | "relPct" | "overrides">): { abs: number; rel: number } {
  const ov = s.overrides[symbol] ?? {};
  return { abs: (ov.absPct ?? s.absPct) / 100, rel: ((ov.relPct ?? s.relPct) / 100) * target };
}

export type DriftStatus = "ok" | "drift" | "emergency";

/** 偏離（權重差）超過絕對或相對門檻任一個 → 偏離；超過緊急門檻 → 緊急 */
export function driftStatus(dev: number, band: { abs: number; rel: number }, emergencyPct: number): DriftStatus {
  const d = Math.abs(dev);
  if (d > emergencyPct / 100 + 1e-12) return "emergency";
  if (d > band.abs + 1e-12 || d > band.rel + 1e-12) return "drift";
  return "ok";
}

export function weightsOf(values: number[], cash = 0): number[] {
  const total = values.reduce((a, b) => a + b, 0) + cash;
  return values.map((v) => (total > 0 ? v / total : 0));
}

// ---------------------------------------------------------------------------
// 再平衡計畫
// ---------------------------------------------------------------------------

export interface Trade {
  symbol: string;
  side: "buy" | "sell";
  shares: number;
  priceUsd: number;
  amountUsd: number;
  /** 手續費（含交易稅） */
  feeUsd: number;
  /** 價差與滑價、市場衝擊（估計，舊紀錄沒有） */
  spreadUsd?: number;
  impactUsd?: number;
  /** 實際成交價（美元，使用者事後填；用來累積「實際成本」資料） */
  fillPriceUsd?: number;
}

export interface SkippedTrade {
  symbol: string;
  side: "buy" | "sell";
  amountUsd: number;
  /** fee = 交易成本太高（累積到下次）；share = 金額不到一股 */
  reason: "fee" | "share";
}

export interface RebalancePlan {
  trades: Trade[];
  skipped: SkippedTrade[];
  /** 這次可用的新資金（美元）與用完後剩下的現金 */
  newCash: number;
  leftoverCash: number;
  totalFee: number;
  /** 交易前（目前持股，不含新資金）與交易後（含剩下的現金）的權重 */
  before: number[];
  after: number[];
  valuesBefore: number[];
  valuesAfter: number[];
  /** 只用新資金之後還有沒有拉不回區間的資產（只用新資金模式會提醒改用完整再平衡） */
  stillOut: string[];
  /** 完整模式下：全部在區間內所以不需要賣 */
  noSellNeeded: boolean;
  /** 現金的權重（交易前含累積現金、交易後含剩下的現金） */
  cashBefore: number;
  cashAfter: number;
  /** 各檔實際用的目標（扣掉現金目標之後） */
  targets: number[];
  /** 交易金額：買、賣（美元）；週轉率：單邊 =（買＋賣）÷ 2 ÷ 總值、雙邊 =（買＋賣）÷ 總值 */
  buysUsd: number;
  sellsUsd: number;
  turnoverOneWay: number;
  turnoverTwoWay: number;
  /** 全部成本（手續費＋價差＋衝擊）與佔總值的 bps */
  totalCost: number;
  costBps: number;
  /** 計算用的總值（持股＋累積現金＋這次投入） */
  totalValue: number;
}

/**
 * 算出這次要買賣什麼。
 *   newCashUsd：這次可以用的現金（每月投入＋累積的現金）
 *   existingCashUsd：其中「已經在帳戶裡」的部分（累積的現金）—— 算「目前權重」時要放進分母（現金也是資產）
 */
export function planRebalance(assets: RebalanceAsset[], newCashUsd: number, s: RebalanceSettings, usdTwd: number, existingCashUsd = 0): RebalancePlan {
  const values = assets.map((a) => a.shares * a.priceUsd);
  const valuesBefore = [...values];
  const existing = Math.min(Math.max(existingCashUsd, 0), Math.max(newCashUsd, 0));
  const before = weightsOf(values, existing);
  const cashBefore = values.reduce((a, b) => a + b, 0) + existing > 0 ? existing / (values.reduce((a, b) => a + b, 0) + existing) : 0;
  let cash = Math.max(newCashUsd, 0);
  const trades: Trade[] = [];
  const skipped: SkippedTrade[] = [];
  const total = () => values.reduce((a, b) => a + b, 0) + cash;
  const totalValue = total();
  // 現金有目標權重時，其他資產的目標按比例縮小（Σ = 100% − 現金目標）
  const targets = assets.map((a) => a.target * (1 - s.cashTargetPct / 100));
  const cost = (i: number, side: "buy" | "sell", amount: number) => tradeCost(assets[i], side, amount, s, usdTwd);
  const tooCostly = (c: number, amount: number) => c > (amount * s.minTradeFeePct) / 100 + 1e-12;

  /** 買進第 i 檔最多 wantUsd（金額＋全部成本不超過手上的現金） */
  const buy = (i: number, wantUsd: number) => {
    const a = assets[i];
    if (wantUsd <= 0 || cash <= 0 || a.priceUsd <= 0) return;
    const budget = Math.min(wantUsd, cash);
    let shares = Math.floor(budget / a.priceUsd);
    while (shares > 0 && shares * a.priceUsd + cost(i, "buy", shares * a.priceUsd).total > cash + 1e-9) shares--;
    if (shares <= 0) return void skipped.push({ symbol: a.symbol, side: "buy", amountUsd: budget, reason: "share" });
    const amount = shares * a.priceUsd;
    const c = cost(i, "buy", amount);
    if (tooCostly(c.total, amount)) return void skipped.push({ symbol: a.symbol, side: "buy", amountUsd: amount, reason: "fee" });
    trades.push({ symbol: a.symbol, side: "buy", shares, priceUsd: a.priceUsd, amountUsd: amount, feeUsd: c.fee, spreadUsd: c.spread, impactUsd: c.impact });
    cash -= amount + c.total;
    values[i] += amount;
  };
  /** 賣出第 i 檔大約 wantUsd（整股、不超過持有） */
  const sell = (i: number, wantUsd: number) => {
    const a = assets[i];
    const held = Math.floor(values[i] / a.priceUsd + 1e-9);
    const shares = Math.min(Math.floor(wantUsd / a.priceUsd), held);
    if (shares <= 0) return void (wantUsd > 0 && skipped.push({ symbol: a.symbol, side: "sell", amountUsd: wantUsd, reason: "share" }));
    const amount = shares * a.priceUsd;
    const c = cost(i, "sell", amount);
    if (tooCostly(c.total, amount)) return void skipped.push({ symbol: a.symbol, side: "sell", amountUsd: amount, reason: "fee" });
    trades.push({ symbol: a.symbol, side: "sell", shares, priceUsd: a.priceUsd, amountUsd: amount, feeUsd: c.fee, spreadUsd: c.spread, impactUsd: c.impact });
    cash += amount - c.total;
    values[i] -= amount;
  };
  const w = (i: number) => values[i] / total();
  const gap = (i: number) => targets[i] * total() - values[i]; // > 0 = 低於目標
  // 日曆式不看容忍區間（到期就調回）：區間當作 0
  const band = (i: number) => (s.rule === "calendar" ? { abs: 0, rel: 0 } : bandOf(assets[i].symbol, targets[i], s));
  const outOfBand = (i: number) => driftStatus(w(i) - targets[i], band(i), s.emergencyPct) !== "ok";
  /** 觸發後的目的地（權重）：目標／容忍帶邊緣（留 10% 餘裕，整股捨去後才不會又剛好越線）／部分回復 */
  const dest = (i: number) => {
    const t = targets[i];
    const cur = w(i);
    if (s.destination === "edge") {
      const b = Math.min(band(i).abs, band(i).rel) * 0.9;
      return cur > t ? t + b : t - b;
    }
    if (s.destination === "partial") return cur + (t - cur) * (s.partialPct / 100);
    return t;
  };
  const gapDest = (i: number) => dest(i) * total() - values[i];
  const byUnder = (idx: number[]) => [...idx].sort((x, y) => w(x) - targets[x] - (w(y) - targets[y]));
  const all = assets.map((_, i) => i);

  // ① 新資金：從最低於目標的開始補到目標
  for (const i of byUnder(all)) if (gap(i) > 0) buy(i, gap(i));

  const stillOut = all.filter(outOfBand).map((i) => assets[i].symbol);
  let noSellNeeded = false;
  // ② 完整再平衡：還有超出區間的才賣；交易到「目的地」
  if (s.mode === "full") {
    if (stillOut.length === 0) noSellNeeded = true;
    else {
      // 超出區間的超配資產：賣到目的地（超配最多的先）
      const overOut = all.filter((i) => outOfBand(i) && gap(i) < 0).sort((x, y) => gap(x) - gap(y));
      for (const i of overOut) sell(i, -gapDest(i));
      // 超出區間的低配資產要買到目的地，錢不夠就從其他超配的（區間內）賣，超配最多的先，最多賣回目標
      const underOut = all.filter((i) => outOfBand(i) && gap(i) > 0);
      let need = underOut.reduce((acc, i) => acc + Math.max(gapDest(i), 0), 0) - cash;
      for (const i of all.filter((k) => gap(k) < 0 && !overOut.includes(k)).sort((x, y) => gap(x) - gap(y))) {
        if (need <= 0) break;
        const c0 = cash;
        sell(i, Math.min(-gap(i), need));
        need -= cash - c0;
      }
      for (const i of byUnder(underOut)) if (gapDest(i) > 0) buy(i, gapDest(i));
    }
  }

  const merged = mergeTrades(trades, assets, s, usdTwd);
  // 「沒交易」的提醒只留給真的沒交易到的資產：已經有交易的（例如補完整股後剩一點零頭）不用再提，同一檔只列一次
  const traded = new Set(merged.map((t) => t.symbol));
  const seen = new Set<string>();
  const skippedClean = skipped.filter((x) => {
    const k = `${x.symbol}:${x.side}`;
    if (traded.has(x.symbol) || seen.has(k) || x.amountUsd < 1) return false;
    seen.add(k);
    return true;
  });
  const buysUsd = merged.filter((t) => t.side === "buy").reduce((a, t) => a + t.amountUsd, 0);
  const sellsUsd = merged.filter((t) => t.side === "sell").reduce((a, t) => a + t.amountUsd, 0);
  const totalCost = merged.reduce((a, t) => a + t.feeUsd + (t.spreadUsd ?? 0) + (t.impactUsd ?? 0), 0);
  const tv = totalValue > 0 ? totalValue : 1;
  const endTotal = total();
  return {
    trades: merged,
    skipped: skippedClean,
    newCash: Math.max(newCashUsd, 0),
    leftoverCash: cash,
    totalFee: merged.reduce((a, t) => a + t.feeUsd, 0),
    before,
    after: weightsOf(values, cash),
    valuesBefore,
    valuesAfter: [...values],
    stillOut: s.mode === "cash" ? stillOut : all.filter(outOfBand).map((i) => assets[i].symbol),
    noSellNeeded,
    cashBefore,
    cashAfter: endTotal > 0 ? cash / endTotal : 0,
    targets,
    buysUsd,
    sellsUsd,
    turnoverOneWay: (buysUsd + sellsUsd) / 2 / tv,
    turnoverTwoWay: (buysUsd + sellsUsd) / tv,
    totalCost,
    costBps: (totalCost / tv) * 10000,
    totalValue,
  };
}

/** 同一檔的買賣合併成一筆（淨買或淨賣），成本依合併後的金額重算 */
export function mergeTrades(
  trades: Trade[],
  assets: Pick<RebalanceAsset, "symbol" | "currency" | "isEtf" | "dailyVol" | "advUsd">[],
  s: Pick<RebalanceSettings, "fees" | "spreadBpsEtf" | "spreadBpsStock" | "impactCoef">,
  usdTwd: number,
): Trade[] {
  const out: Trade[] = [];
  const bySym = new Map<string, Trade[]>();
  for (const t of trades) bySym.set(t.symbol, [...(bySym.get(t.symbol) ?? []), t]);
  for (const [sym, list] of bySym) {
    if (list.length === 1) {
      out.push(list[0]);
      continue;
    }
    const net = list.reduce((a, t) => a + (t.side === "buy" ? t.shares : -t.shares), 0);
    if (net === 0) continue;
    const a = assets.find((x) => x.symbol === sym)!;
    const side = net > 0 ? "buy" : "sell";
    const amount = Math.abs(net) * list[0].priceUsd;
    const c = tradeCost(a, side, amount, s, usdTwd);
    out.push({ symbol: sym, side, shares: Math.abs(net), priceUsd: list[0].priceUsd, amountUsd: amount, feeUsd: c.fee, spreadUsd: c.spread, impactUsd: c.impact });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 成本效益
// ---------------------------------------------------------------------------

export interface RiskStats {
  ret: number;
  vol: number;
  sharpe: number | null;
}

/** 組合的預期報酬、波動、夏普值；cashWeight 部分視為無風險（報酬 = rf、波動 0） */
export function portfolioStats(w: number[], mu: number[], cov: Matrix, rf: number, cashWeight = 0): RiskStats {
  const ret = w.reduce((s, x, i) => s + x * mu[i], 0) + cashWeight * rf;
  const vol = Math.sqrt(Math.max(quadForm(w, cov), 0));
  return { ret, vol, sharpe: vol > 0 ? (ret - rf) / vol : null };
}

export type Advice = "nothing" | "go" | "skip";

/**
 * 要不要執行：
 *   沒有任何交易 → nothing
 *   有資產超過緊急門檻 → go（一定要處理）
 *   手續費佔總資產 > costThresholdPct，而且波動只降低不到 minImprovePct 個百分點 → skip（這次不動、累積到下次）
 *   其他 → go
 */
export function adviseRebalance(p: { totalFee: number; totalValue: number; volBefore: number; volAfter: number; tradeCount: number; emergency: boolean }, s: Pick<RebalanceSettings, "costThresholdPct" | "minImprovePct">): Advice {
  if (p.tradeCount === 0) return "nothing";
  if (p.emergency) return "go";
  const feePct = p.totalValue > 0 ? (p.totalFee / p.totalValue) * 100 : 0;
  const improve = (p.volBefore - p.volAfter) * 100;
  return feePct > s.costThresholdPct && improve < s.minImprovePct ? "skip" : "go";
}

// ---------------------------------------------------------------------------
// 檢查頻率、紀錄
// ---------------------------------------------------------------------------

/** 下次建議檢查日：上次再平衡日 + 1 個月（或 3 個月）；從沒做過 → 今天 */
export function nextCheckDate(last: string | null, freq: RebalanceSettings["frequency"], today: string): string {
  if (!last) return today;
  const d = new Date(`${last}T00:00:00Z`);
  const m = d.getUTCMonth() + (freq === "quarterly" ? 3 : 1);
  const target = new Date(Date.UTC(d.getUTCFullYear(), m, 1));
  // 月底的日子（例如 1/31 → 2/28）不要跳到下下個月
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target.toISOString().slice(0, 10);
}

export interface RebalanceRecord {
  id: string;
  date: string;
  mode: "cash" | "full";
  trades: Trade[];
  totalFeeUsd: number;
  totalValueUsd: number;
  /** 最大偏離（百分點）：執行前、執行後 */
  maxDevBefore: number;
  maxDevAfter: number;
}

export function sanitizeHistory(raw: unknown): RebalanceRecord[] {
  if (!Array.isArray(raw)) return [];
  const ok = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  return raw
    .filter((r): r is RebalanceRecord => !!r && typeof r === "object" && typeof (r as RebalanceRecord).date === "string" && ok((r as RebalanceRecord).totalFeeUsd))
    .map((r) => ({
      id: typeof r.id === "string" ? r.id : r.date,
      date: r.date.slice(0, 10),
      mode: (r.mode === "full" ? "full" : "cash") as RebalanceRecord["mode"],
      trades: Array.isArray(r.trades)
        ? r.trades
            .filter((t) => t && typeof t.symbol === "string" && ok(t.shares) && ok(t.amountUsd) && ok(t.feeUsd))
            .map((t) => ({
              symbol: t.symbol,
              side: (t.side === "sell" ? "sell" : "buy") as Trade["side"],
              shares: t.shares,
              priceUsd: ok(t.priceUsd) ? t.priceUsd : t.amountUsd / (t.shares || 1),
              amountUsd: t.amountUsd,
              feeUsd: t.feeUsd,
              ...(ok(t.spreadUsd) ? { spreadUsd: t.spreadUsd } : {}),
              ...(ok(t.impactUsd) ? { impactUsd: t.impactUsd } : {}),
              ...(ok(t.fillPriceUsd) && t.fillPriceUsd! > 0 ? { fillPriceUsd: t.fillPriceUsd } : {}),
            }))
        : [],
      totalFeeUsd: r.totalFeeUsd,
      totalValueUsd: ok(r.totalValueUsd) ? r.totalValueUsd : 0,
      maxDevBefore: ok(r.maxDevBefore) ? r.maxDevBefore : 0,
      maxDevAfter: ok(r.maxDevAfter) ? r.maxDevAfter : 0,
    }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-200);
}

/**
 * 實際成交的滑價（bps，正數 = 比預期差）：買進成交價高於建議價、賣出成交價低於建議價都算「付出的成本」。
 * 用紀錄裡使用者填的實際成交價，依成交金額加權平均；這是之後做「成本預估模型」的資料（目前只做統計，不訓練）。
 */
export function realizedSlippage(history: RebalanceRecord[]): { n: number; avgBps: number | null; estBps: number | null } {
  let w = 0;
  let sum = 0;
  let est = 0;
  let n = 0;
  for (const r of history)
    for (const t of r.trades) {
      if (!t.fillPriceUsd || !(t.priceUsd > 0)) continue;
      const bps = ((t.side === "buy" ? t.fillPriceUsd - t.priceUsd : t.priceUsd - t.fillPriceUsd) / t.priceUsd) * 10000;
      sum += bps * t.amountUsd;
      est += (((t.spreadUsd ?? 0) + (t.impactUsd ?? 0)) / t.amountUsd) * 10000 * t.amountUsd;
      w += t.amountUsd;
      n++;
    }
  return { n, avgBps: w > 0 ? sum / w : null, estBps: w > 0 ? est / w : null };
}

/** 某檔的容忍區間範圍（權重）：取絕對、相對門檻中比較窄的那個（任一超過就算越線） */
export function bandRange(target: number, band: { abs: number; rel: number }): [number, number] {
  const b = Math.min(band.abs, band.rel);
  return [Math.max(target - b, 0), target + b];
}

// ---------------------------------------------------------------------------
// 原本 Python 版的 rebalance_plan（方案 A：依缺口比例分配、方案 B：從缺口最大的集中補足）
// 保留下來和新的做法比較「要交易幾筆、手續費多少」；測試和 Python 結果比對
// ---------------------------------------------------------------------------

export function legacyRebalancePlan(holdings: Record<string, number>, w: number[], tickers: string[], contrib: number): { buyA: number[]; buyB: number[]; after: number[] } {
  const cur = tickers.map((t) => holdings[t] ?? 0);
  const total = cur.reduce((a, b) => a + b, 0);
  const newTotal = total + contrib;
  const target = w.map((x) => newTotal * x);
  const deficit = target.map((x, i) => Math.max(x - cur[i], 0));
  const dsum = deficit.reduce((a, b) => a + b, 0);
  const buyA = dsum > 0 ? (dsum >= contrib ? deficit.map((d) => (contrib * d) / dsum) : deficit.map((d, i) => d + (contrib - dsum) * w[i])) : w.map((x) => contrib * x);
  const buyB = new Array(w.length).fill(0);
  let remain = contrib;
  // 和 numpy 的 argsort(-deficit) 一樣：缺口一樣大時，原本順序在前的先
  const order = deficit.map((d, i) => [d, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [d, i] of order) {
    if (remain <= 0 || d <= 0) break;
    const amt = Math.min(d, remain);
    buyB[i] = amt;
    remain -= amt;
  }
  if (remain > 0) for (let i = 0; i < w.length; i++) buyB[i] += remain * w[i];
  const after = newTotal > 0 ? cur.map((c, i) => (c + buyB[i]) / newTotal) : [...w];
  return { buyA, buyB, after };
}

// ---------------------------------------------------------------------------
// 執行後寫回投資組合（使用者勾選才做）
// ---------------------------------------------------------------------------

/** 美元價格 → 原幣價格（台股乘回匯率） */
const toLocal = (usd: number, currency: string, usdTwd: number) => (currency === "TWD" ? usd * usdTwd : usd);

/**
 * 持股模式：買進加到「核心」那一筆（平均成本含手續費重算），沒有就新增；賣出扣股數，賣光就移除。
 * currencyOf 由頁面提供（台股 .TW 是台幣）。
 */
export function applyTradesToHoldings(holdings: Holding[], trades: Trade[], currencyOf: (s: string) => string, usdTwd: number, newId: () => string): Holding[] {
  const out = holdings.map((h) => ({ ...h }));
  for (const t of trades) {
    const cur = currencyOf(t.symbol);
    const price = toLocal(t.priceUsd, cur, usdTwd);
    const fee = toLocal(t.feeUsd, cur, usdTwd);
    const i = out.findIndex((h) => h.symbol === t.symbol && h.type === "core");
    if (t.side === "buy") {
      if (i < 0) out.push({ id: newId(), symbol: t.symbol, shares: t.shares, cost: (t.shares * price + fee) / t.shares, type: "core", tpPct: null, slPct: null });
      else {
        const h = out[i];
        const shares = h.shares + t.shares;
        out[i] = { ...h, shares, cost: (h.shares * h.cost + t.shares * price + fee) / shares };
      }
    } else if (i >= 0) {
      const left = out[i].shares - t.shares;
      if (left > 1e-9) out[i] = { ...out[i], shares: left };
      else out.splice(i, 1);
    }
  }
  return out;
}

/** 交易紀錄模式：每筆變成一筆買進／賣出紀錄（原幣價格與手續費） */
export function tradesToTransactions(trades: Trade[], date: string, currencyOf: (s: string) => string, usdTwd: number, newId: () => string): Transaction[] {
  return trades.map((t) => {
    const cur = currencyOf(t.symbol);
    const round = (v: number) => Math.round(v * 10000) / 10000;
    return { id: newId(), date, symbol: t.symbol, type: t.side, shares: t.shares, price: round(toLocal(t.priceUsd, cur, usdTwd)), fee: round(toLocal(t.feeUsd, cur, usdTwd)), amount: 0 };
  });
}

/**
 * 目前偏離（投資組合頁的提醒、再平衡頁上方的紅色提醒用）：只看目標配置裡的資產。
 * values = 各檔核心持股市值（美元）。回傳每檔的偏離與狀態，以及有沒有緊急。
 */
export function currentDrift(
  weights: Record<string, number>,
  values: Record<string, number>,
  s: Pick<RebalanceSettings, "absPct" | "relPct" | "overrides" | "emergencyPct"> & Partial<Pick<RebalanceSettings, "cashTargetPct" | "rule">>,
  cashUsd = 0,
) {
  const syms = Object.keys(weights);
  const holdings = syms.reduce((a, k) => a + (values[k] ?? 0), 0);
  // 分母是組合總市值：持股＋現金（現金也是一類資產，不可以漏算）
  const total = holdings + Math.max(cashUsd, 0);
  const scale = 1 - (s.cashTargetPct ?? 0) / 100;
  const rows = syms.map((k) => {
    const tgt = weights[k] * scale;
    const w = total > 0 ? (values[k] ?? 0) / total : 0;
    const dev = w - tgt;
    return { symbol: k, weight: w, target: tgt, dev, status: driftStatus(dev, bandOf(k, tgt, s), s.emergencyPct) };
  });
  const cashW = total > 0 ? Math.max(cashUsd, 0) / total : 0;
  return { rows, total, holdings, cash: { weight: cashW, target: 1 - scale, dev: cashW - (1 - scale) }, emergency: holdings > 0 && rows.some((r) => r.status === "emergency") };
}
