// 核心／衛星／現金 三層配置（純函式，測試在 buckets.test.ts）
//
// 使用者的架構：
//   核心 = 長期持有、照目標比例再平衡（投資組合裡標「核心」的持股）
//   衛星 = 自己操盤（標「短線」的持股），要有上限，避免越玩越大
//   現金 = 避險（再平衡設定裡的「累積現金」）
// 這裡把三層的「現在比例」和「目標比例」放在一起比，並換算成網站其他地方用的設定：
//   投資組合的「短線比例上限」分母是 核心＋衛星（不含現金）
//   再平衡的「現金目標權重」分母是 核心＋現金（再平衡不管衛星）
// 所以存目標時要換算，三個地方的數字才會一致（bucketSync）。
// ⚠️ 持股與金額只在瀏覽器計算，不會送出。

import type { Holding } from "./portfolio";

export type BucketKey = "core" | "sat" | "cash";
export const BUCKET_KEYS: BucketKey[] = ["core", "sat", "cash"];

/** 三層的目標比例（%，總和 100） */
export interface BucketTargets {
  core: number;
  sat: number;
  cash: number;
}

export const DEFAULT_BUCKETS: BucketTargets = { core: 70, sat: 20, cash: 10 };
/** 核心、現金偏離目標超過幾個百分點才提醒（和再平衡的絕對容忍帶 5 個百分點一致） */
export const BUCKET_BAND = 5;

/** localStorage 讀回來的目標：每個 0～100 的數字、總和要是 100（±0.05），不對就用預設 */
export function sanitizeBuckets(raw: unknown): BucketTargets {
  const o = (raw ?? {}) as Partial<BucketTargets>;
  const ok = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;
  if (!ok(o.core) || !ok(o.sat) || !ok(o.cash)) return { ...DEFAULT_BUCKETS };
  const sum = o.core! + o.sat! + o.cash!;
  if (Math.abs(sum - 100) > 0.05) return { ...DEFAULT_BUCKETS };
  return { core: o.core!, sat: o.sat!, cash: o.cash! };
}

export interface BucketValues {
  coreUsd: number;
  satUsd: number;
  cashUsd: number;
  /** 沒有報價、算不進去的持股 */
  missing: string[];
}

/** 持股 → 核心、衛星的市值（美元，台股用最新匯率換算）＋現金 */
export function bucketValues(holdings: Holding[], quotes: Record<string, { price: number; currency: string }>, usdTwd: number, cashUsd: number): BucketValues {
  let coreUsd = 0;
  let satUsd = 0;
  const missing: string[] = [];
  const fx = usdTwd > 0 ? usdTwd : 32;
  for (const h of holdings) {
    if (!(h.shares > 0)) continue;
    const q = quotes[h.symbol];
    if (!q || !(q.price > 0)) {
      missing.push(h.symbol);
      continue;
    }
    const usd = h.shares * q.price * (q.currency === "TWD" ? 1 / fx : 1);
    if (h.type === "short") satUsd += usd;
    else coreUsd += usd;
  }
  return { coreUsd, satUsd, cashUsd: Number.isFinite(cashUsd) && cashUsd > 0 ? cashUsd : 0, missing };
}

export type BucketStatus = "ok" | "over" | "under";

export interface BucketRow {
  key: BucketKey;
  usd: number;
  /** 現在比例（%） */
  pct: number;
  target: number;
  /** 現在 − 目標（百分點） */
  diff: number;
  status: BucketStatus;
  /** 要回到目標（衛星：回到上限）大約要移動的金額（美元，正 = 要增加） */
  moveUsd: number;
}

export interface BucketMix {
  totalUsd: number;
  rows: BucketRow[];
  /** 有沒有任何一層需要注意 */
  attention: boolean;
}

/**
 * 現在 vs 目標。
 * - 衛星的目標是「上限」：超過就提醒（多少都算，因為自己操盤的部位最容易越放越大），低於上限不算問題
 * - 核心、現金：偏離超過 ±BUCKET_BAND 個百分點才提醒（小偏離不值得付手續費調整）
 * 總資產是 0 → null
 */
export function bucketMix(v: BucketValues, targets: BucketTargets, band = BUCKET_BAND): BucketMix | null {
  const usd: Record<BucketKey, number> = { core: v.coreUsd, sat: v.satUsd, cash: v.cashUsd };
  const totalUsd = usd.core + usd.sat + usd.cash;
  if (!(totalUsd > 0)) return null;
  const rows = BUCKET_KEYS.map((key): BucketRow => {
    const pct = (usd[key] / totalUsd) * 100;
    const target = targets[key];
    const diff = pct - target;
    let status: BucketStatus = "ok";
    if (key === "sat") status = diff > 0.05 ? "over" : "ok";
    else if (diff > band) status = "over";
    else if (diff < -band) status = "under";
    // 衛星低於上限不用補（上限不是目標）
    const moveUsd = key === "sat" && diff <= 0 ? 0 : ((target - pct) / 100) * totalUsd;
    return { key, usd: usd[key], pct, target, diff, status, moveUsd };
  });
  return { totalUsd, rows, attention: rows.some((r) => r.status !== "ok") };
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * 目標 → 網站其他地方的設定（分母不同，要換算）：
 * - 投資組合「短線比例上限」= 衛星 ÷（核心＋衛星）
 * - 再平衡「現金目標權重」= 現金 ÷（核心＋現金）
 * 例：70／20／10 → 短線上限 22.2%、現金目標 12.5%
 */
export function bucketSync(tg: BucketTargets): { shortCapPct: number; cashTargetPct: number } {
  const cs = tg.core + tg.sat;
  const cc = tg.core + tg.cash;
  return {
    shortCapPct: cs > 0 ? round1((tg.sat / cs) * 100) : 0,
    // 再平衡的現金目標上限是 99%（全部現金時沒有東西可以再平衡）
    cashTargetPct: cc > 0 ? Math.min(99, round1((tg.cash / cc) * 100)) : 0,
  };
}

/** 輸入框的三個數字：總和是不是 100（±0.05） */
export function bucketsValid(tg: BucketTargets): boolean {
  return BUCKET_KEYS.every((k) => Number.isFinite(tg[k]) && tg[k] >= 0 && tg[k] <= 100) && Math.abs(tg.core + tg.sat + tg.cash - 100) <= 0.05;
}

// ---- 核心「只用 ETF」 ----

/**
 * 把資產分成 ETF／個股／不知道（沒有基本面資料）。
 * 用途：核心只放 ETF 時，排除「確定是個股」的；不知道的保留（寧可不要誤刪使用者的資產），畫面會列出來。
 */
export function splitEtf(symbols: string[], info: Record<string, { quoteType?: string | null } | null | undefined>): { etfs: string[]; stocks: string[]; unknown: string[] } {
  const etfs: string[] = [];
  const stocks: string[] = [];
  const unknown: string[] = [];
  for (const s of symbols) {
    const q = info[s]?.quoteType;
    if (q === "ETF") etfs.push(s);
    else if (typeof q === "string" && q) stocks.push(s);
    else unknown.push(s);
  }
  return { etfs, stocks, unknown };
}

// ---- 再平衡只管核心 ----

/**
 * 目標配置 → 再平衡用的「核心目標」：使用者標成短線（衛星）、而且沒有核心部位的股票拿掉，
 * 剩下的權重依比例調成 100%。
 * 為什麼？目標配置可能是在「核心只放 ETF」之前存的（例如裡面有 NVDA），
 * 而再平衡只看核心持股 → 衛星裡的 NVDA 被當成 0 股 → 一直叫使用者「買進 NVDA」（使用者實際遇到）。
 * 衛星是自己操盤的，不該被再平衡碰。全部都被拿掉 → weights 是 null。
 */
export function coreTarget(weights: Record<string, number>, holdings: Holding[]): { weights: Record<string, number> | null; dropped: string[] } {
  const coreSyms = new Set(holdings.filter((h) => h.type === "core" && h.shares > 0).map((h) => h.symbol));
  const satSyms = new Set(holdings.filter((h) => h.type === "short" && h.shares > 0).map((h) => h.symbol));
  const dropped = Object.keys(weights).filter((s) => satSyms.has(s) && !coreSyms.has(s));
  if (dropped.length === 0) return { weights, dropped };
  return { weights: dropFromTarget(weights, dropped), dropped };
}

/**
 * 從目標配置拿掉幾檔、其他按比例調回 100%。
 * 再平衡頁「不想買這檔」按鈕用：使用者不想新買某檔（例如 NVDA 不在持股裡、但目標有它），
 * 一鍵拿掉比回配置頁重新調整簡單。全部拿掉就回傳 null（不能存空的目標）。
 */
export function dropFromTarget(weights: Record<string, number>, drop: string[]): Record<string, number> | null {
  const kept = Object.entries(weights).filter(([s, w]) => !drop.includes(s) && w > 0);
  const sum = kept.reduce((a, [, w]) => a + w, 0);
  if (!(sum > 0)) return null;
  return Object.fromEntries(kept.map(([s, w]) => [s, w / sum]));
}

// ---- 避險現金（自己管理，和再平衡的「累積現金」分開）----

export const KEY_BUCKET_CASH = "allocation:bucketCash";

/** 存的是台幣金額；格式不對 → 0 */
export function sanitizeCash(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.min(raw, 1e12) : 0;
}
