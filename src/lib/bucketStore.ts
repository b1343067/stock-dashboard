// 避險現金（核心／衛星／現金的「現金」）存在 localStorage：allocation:bucketCash（台幣）
// 為什麼和再平衡的 cashUsd 分開？再平衡的 cashUsd 是「等著投入核心的錢」，再平衡會把它拿去買；
// 避險現金是使用者自己管理的，不能被再平衡花掉（第一版共用同一個數字，導致再平衡拿避險現金去買股票）。
// ⚠️ 金額只存在瀏覽器。

import { KEY_REBALANCE } from "./allocationStore";
import { bucketSync, KEY_BUCKET_CASH, sanitizeBuckets, sanitizeCash } from "./buckets";
import { sanitizeRebalanceSettings } from "./rebalance";
import { readStorage, writeStorage } from "./storage";

export const KEY_BUCKETS = "allocation:buckets";

/**
 * 讀避險現金（台幣）。第一次讀（還沒有這個 key）時搬家：
 * 第一版把避險現金寫在再平衡的 cashUsd，並把再平衡的現金目標設成換算值 → 搬到這裡、再平衡的那兩個欄位歸零，
 * 這樣再平衡就只管核心，不會再拿這筆錢去買股票。
 */
export function loadBucketCashTwd(usdTwd: number): number {
  const stored = readStorage<unknown>(KEY_BUCKET_CASH, null);
  if (stored !== null) return sanitizeCash(stored);
  const reb = sanitizeRebalanceSettings(readStorage<unknown>(KEY_REBALANCE, null));
  const fx = usdTwd > 0 ? usdTwd : 32;
  const twd = Math.round(reb.cashUsd * fx);
  writeStorage(KEY_BUCKET_CASH, twd);
  if (reb.cashUsd > 0 || reb.cashTargetPct > 0) {
    const synced = bucketSync(sanitizeBuckets(readStorage<unknown>(KEY_BUCKETS, null))).cashTargetPct;
    writeStorage(KEY_REBALANCE, { ...reb, cashUsd: 0, cashTargetPct: reb.cashTargetPct === synced ? 0 : reb.cashTargetPct });
  }
  return twd;
}

export function saveBucketCashTwd(twd: number): number {
  const v = sanitizeCash(twd);
  writeStorage(KEY_BUCKET_CASH, v);
  return v;
}
