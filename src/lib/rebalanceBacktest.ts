// 再平衡回測：用歷史價格比較四種做法哪一種最划算（純函式，測試在 rebalanceBacktest.test.ts）
//
//   每月再平衡：每個月第一個交易日把所有資產調回目標（買賣都做）
//   每季再平衡：每季（1、4、7、10 月）第一個交易日調回目標
//   門檻再平衡：每個月檢查一次，有資產超出容忍區間才做（用使用者設定的區間）
//   只用新資金：從不賣出
// 為了公平，四種做法的「每月新資金」都用同一個規則投入（買最低於目標的，planRebalance 的只用新資金模式），
// 差別只在「什麼時候賣出調回目標」。手續費、整股、最低交易規則都和實際建議一樣。
//
// 報酬用「時間加權」（每次投入新資金時重新計算單位數，不讓投入的錢灌水報酬率），
// 波動、最大回撤也用同一條淨值線。價格是含息的還原價格（配息視為再投入，不另外扣股利預扣稅）。

import { driftStatus, bandOf, planRebalance, type RebalanceAsset, type RebalanceSettings } from "./rebalance";

export type Strategy = "monthly" | "quarterly" | "threshold" | "cashOnly";
export const STRATEGIES: Strategy[] = ["monthly", "quarterly", "threshold", "cashOnly"];

export interface BacktestInput {
  dates: string[];
  /** 每檔每天的美元價格（和 assets 同順序） */
  closes: number[][];
  assets: Pick<RebalanceAsset, "symbol" | "currency" | "isEtf" | "target">[];
  initialUsd: number;
  monthlyUsd: number;
  settings: RebalanceSettings;
  usdTwd: number;
}

export interface BacktestResult {
  strategy: Strategy;
  /** 年化報酬（時間加權）、年化波動、最大回撤（負數）、夏普值用不到無風險利率所以不算 */
  annReturn: number;
  vol: number;
  maxDrawdown: number;
  trades: number;
  fees: number;
  finalValue: number;
  invested: number;
  /** 每個月檢查時「最大偏離」的平均（百分點）：越小 = 越守得住目標 */
  avgMaxDev: number;
}

export function runBacktest(inp: BacktestInput, strategy: Strategy): BacktestResult {
  const n = inp.assets.length;
  const shares = new Array(n).fill(0);
  let cash = 0;
  let units = 0;
  let trades = 0;
  let fees = 0;
  let invested = 0;
  const nav: number[] = [];
  const devs: number[] = [];

  const valueAt = (t: number) => shares.reduce((s, sh, i) => s + sh * inp.closes[i][t], 0) + cash;
  const act = (t: number, newCash: number, mode: "cash" | "full", force: boolean) => {
    const assets: RebalanceAsset[] = inp.assets.map((a, i) => ({ ...a, priceUsd: inp.closes[i][t], shares: shares[i] }));
    // 日曆再平衡（每月、每季）不管容忍區間，一律調回目標：把區間設成 0
    const s: RebalanceSettings = force ? { ...inp.settings, mode, absPct: 0, relPct: 0 } : { ...inp.settings, mode };
    // 手上的現金（上次沒買完的）也算新資金
    const p = planRebalance(assets, cash + newCash, s, inp.usdTwd);
    for (const tr of p.trades) {
      const i = inp.assets.findIndex((a) => a.symbol === tr.symbol);
      shares[i] += tr.side === "buy" ? tr.shares : -tr.shares;
    }
    cash = p.leftoverCash;
    trades += p.trades.length;
    fees += p.totalFee;
  };

  for (let t = 0; t < inp.dates.length; t++) {
    const month = inp.dates[t].slice(0, 7);
    const newMonth = t === 0 || month !== inp.dates[t - 1].slice(0, 7);
    if (newMonth) {
      const add = t === 0 ? inp.initialUsd : inp.monthlyUsd;
      // 時間加權：投入前的淨值決定新買到幾個單位
      const before = valueAt(t);
      const perUnit = units > 0 ? before / units : 1;
      units += add / perUnit;
      invested += add;
      if (t > 0) {
        const v = valueAt(t);
        devs.push(Math.max(...inp.assets.map((a, i) => Math.abs((shares[i] * inp.closes[i][t]) / v - a.target))) * 100);
      }
      const m = Number(month.slice(5, 7));
      const outOfBand = () => {
        const v = valueAt(t) + add;
        return inp.assets.some((a, i) => driftStatus((shares[i] * inp.closes[i][t]) / v - a.target, bandOf(a.symbol, a.target, inp.settings), inp.settings.emergencyPct) !== "ok");
      };
      const rebalance = t > 0 && (strategy === "monthly" || (strategy === "quarterly" && (m - 1) % 3 === 0) || (strategy === "threshold" && outOfBand()));
      // 新資金和手上的現金在 act 裡一起投入
      act(t, add, rebalance ? "full" : "cash", strategy !== "threshold");
    }
    nav.push(units > 0 ? valueAt(t) / units : 1);
  }

  const rets = nav.slice(1).map((v, i) => v / nav[i] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / Math.max(rets.length, 1);
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(rets.length - 1, 1));
  let peak = -Infinity;
  let mdd = 0;
  for (const v of nav) {
    peak = Math.max(peak, v);
    mdd = Math.min(mdd, v / peak - 1);
  }
  const years = Math.max(rets.length, 1) / 252;
  return {
    strategy,
    annReturn: nav.length > 1 ? (nav[nav.length - 1] / nav[0]) ** (1 / years) - 1 : 0,
    vol: sd * Math.sqrt(252),
    maxDrawdown: mdd,
    trades,
    fees,
    finalValue: valueAt(inp.dates.length - 1),
    invested,
    avgMaxDev: devs.length ? devs.reduce((a, b) => a + b, 0) / devs.length : 0,
  };
}

export function compareStrategies(inp: BacktestInput): BacktestResult[] {
  return STRATEGIES.map((s) => runBacktest(inp, s));
}

/**
 * 哪一種最划算：報酬扣掉成本後差不多（年化差距 0.3 個百分點以內）時，選交易次數最少的；
 * 否則選年化報酬最高的。回傳策略名稱（畫面上標「最划算」，並說明理由）。
 */
export function bestValue(results: BacktestResult[]): Strategy | null {
  if (results.length === 0) return null;
  const top = Math.max(...results.map((r) => r.annReturn));
  const close = results.filter((r) => top - r.annReturn <= 0.003);
  return close.sort((a, b) => a.trades - b.trades || b.annReturn - a.annReturn)[0].strategy;
}
