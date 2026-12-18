// 資產配置「未來一年預期」（使用者：「機器人的地方也要有未來預期報酬、預期夏普值」）。純函式，測試在 outlook.test.ts。
//
// 輸入是配置頁已經算好的「預期年報酬 μ、預期波動 σ」（Black–Litterman 後驗，和配置摘要同一套假設），
// 這裡把它換成一般人看得懂的說法：
//   - 夏普值 =（預期報酬 − 無風險利率）÷ 波動：每承擔 1 單位風險，預期多拿多少報酬
//   - 一年後大概的範圍：假設對數報酬是常態分布 N(ln(1+μ) − σ²/2, σ²)（和目標試算的蒙地卡羅同一個公式），
//     取 5%～95%＝「10 年裡大概有 9 年會落在這裡」
//   - 一年後賠錢的機率 = P(報酬 < 0)
// ⚠️ μ 是用過去資料估的，滾動回測顯示預期報酬的誤差很大；畫面上一定要寫清楚「這是假設、不是保證」。

import { normCdf } from "./signalStats";

export interface Outlook {
  ret: number;
  vol: number;
  sharpe: number | null;
  /** 一年後報酬的 5% 與 95% 分位數（小數） */
  low: number;
  high: number;
  /** 一年後報酬 < 0 的機率（0～1） */
  lossProb: number;
}

const Z90 = 1.6448536269514722;

export function outlook(ret: number, vol: number, rf: number, years = 1): Outlook {
  const v = Math.max(vol, 0);
  const m = (Math.log(1 + ret) - (v * v) / 2) * years;
  const s = v * Math.sqrt(years);
  return {
    ret,
    vol: v,
    sharpe: v > 0 ? (ret - rf) / v : null,
    low: Math.exp(m - Z90 * s) - 1,
    high: Math.exp(m + Z90 * s) - 1,
    lossProb: s > 0 ? normCdf(-m / s) : m < 0 ? 1 : 0,
  };
}
