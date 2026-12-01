// 再平衡回測：用歷史價格比較不同的「再平衡政策」哪一種最划算（純函式，測試在 rebalanceBacktest.test.ts）
//
// 政策 = 什麼時候檢查 × 什麼條件觸發 × 觸發後交易到哪裡（課程的框架）：
//   日曆式（每月／每季）：固定日期檢查，到期就調回目標（不看容忍區間）
//   混合式：每個月檢查一次，超出容忍區間才交易 —— 理財機器人常用，監控成本低
//   門檻式：每天檢查，越界就交易 —— 不會漏掉月中的極端偏離，但交易可能比較頻繁
//   只用新資金：從不賣出
//   目的地（混合式、門檻式）：回到目標／回到容忍帶邊緣／部分回復
// 為了公平，所有做法的「每月新資金」都用同一個規則投入（買最低於目標的），差別只在什麼時候賣出、賣到哪裡。
// 成本＝手續費＋價差＋市場衝擊（和實際建議同一個成本模型）；整股、最低交易規則都一樣。
//
// 報酬用「時間加權」（投入新資金時重新計算單位數，不讓投入的錢灌水報酬率），波動、最大回撤也用同一條淨值線。
// 價格是含息的還原價格（配息視為再投入，不另外扣股利預扣稅）。

import { bandOf, driftStatus, planRebalance, type RebalanceAsset, type RebalanceSettings } from "./rebalance";

export type Rule = "calendarMonthly" | "calendarQuarterly" | "hybrid" | "threshold" | "cashOnly";
export type Destination = RebalanceSettings["destination"];

export interface StrategySpec {
  rule: Rule;
  destination: Destination;
}

/** 比較表的列：日曆式 2 種、混合式與門檻式各 3 種目的地、只用新資金 */
export const SPECS: StrategySpec[] = [
  { rule: "calendarMonthly", destination: "target" },
  { rule: "calendarQuarterly", destination: "target" },
  { rule: "hybrid", destination: "target" },
  { rule: "hybrid", destination: "edge" },
  { rule: "hybrid", destination: "partial" },
  { rule: "threshold", destination: "target" },
  { rule: "threshold", destination: "edge" },
  { rule: "threshold", destination: "partial" },
  { rule: "cashOnly", destination: "target" },
];

export const specKey = (s: StrategySpec) => `${s.rule}:${s.destination}`;

export interface BacktestInput {
  dates: string[];
  /** 每檔每天的美元價格（和 assets 同順序） */
  closes: number[][];
  assets: Pick<RebalanceAsset, "symbol" | "currency" | "isEtf" | "target" | "dailyVol" | "advUsd">[];
  initialUsd: number;
  monthlyUsd: number;
  settings: RebalanceSettings;
  usdTwd: number;
}

export interface BacktestResult {
  spec: StrategySpec;
  /** 年化報酬（時間加權）、年化波動、最大回撤（負數） */
  annReturn: number;
  vol: number;
  maxDrawdown: number;
  trades: number;
  /** 手續費（含交易稅）、全部成本（手續費＋價差＋衝擊） */
  fees: number;
  costs: number;
  /** 年化單邊週轉率：（買＋賣）÷ 2 ÷ 平均市值 ÷ 年數 */
  turnover: number;
  finalValue: number;
  invested: number;
  /** 每個月檢查時「最大偏離」的平均（百分點）：越小 = 越守得住目標 */
  avgMaxDev: number;
  /** 期間內有幾天出現超過緊急門檻的偏離（看門檻式是不是比較不會漏掉） */
  emergencyDays: number;
}

export function runBacktest(inp: BacktestInput, spec: StrategySpec): BacktestResult {
  const shares = new Array(inp.assets.length).fill(0);
  let cash = 0;
  let units = 0;
  let trades = 0;
  let fees = 0;
  let costs = 0;
  let traded = 0;
  let invested = 0;
  let valueSum = 0;
  let emergencyDays = 0;
  const nav: number[] = [];
  const devs: number[] = [];
  const scale = 1 - inp.settings.cashTargetPct / 100;

  const valueAt = (t: number) => shares.reduce((s, sh, i) => s + sh * inp.closes[i][t], 0) + cash;
  const statusAt = (t: number, extraCash = 0) => {
    const v = valueAt(t) + extraCash;
    return inp.assets.map((a, i) => driftStatus((shares[i] * inp.closes[i][t]) / v - a.target * scale, bandOf(a.symbol, a.target * scale, inp.settings), inp.settings.emergencyPct));
  };
  const act = (t: number, newCash: number, full: boolean, calendar: boolean) => {
    const assets: RebalanceAsset[] = inp.assets.map((a, i) => ({ ...a, priceUsd: inp.closes[i][t], shares: shares[i] }));
    const s: RebalanceSettings = { ...inp.settings, mode: full ? "full" : "cash", rule: calendar ? "calendar" : "hybrid", destination: spec.destination };
    // 手上的現金（上次沒買完的）也算新資金
    const p = planRebalance(assets, cash + newCash, s, inp.usdTwd, cash);
    for (const tr of p.trades) {
      const i = inp.assets.findIndex((a) => a.symbol === tr.symbol);
      shares[i] += tr.side === "buy" ? tr.shares : -tr.shares;
    }
    cash = p.leftoverCash;
    trades += p.trades.length;
    fees += p.totalFee;
    costs += p.totalCost;
    traded += p.buysUsd + p.sellsUsd;
  };

  for (let t = 0; t < inp.dates.length; t++) {
    const month = inp.dates[t].slice(0, 7);
    const newMonth = t === 0 || month !== inp.dates[t - 1].slice(0, 7);
    if (newMonth) {
      const add = t === 0 ? inp.initialUsd : inp.monthlyUsd;
      // 時間加權：投入前的淨值決定新買到幾個單位
      const perUnit = units > 0 ? valueAt(t) / units : 1;
      units += add / perUnit;
      invested += add;
      if (t > 0) {
        const v = valueAt(t);
        devs.push(Math.max(...inp.assets.map((a, i) => Math.abs((shares[i] * inp.closes[i][t]) / v - a.target * scale))) * 100);
      }
      const m = Number(month.slice(5, 7));
      let full = false;
      let calendar = false;
      if (t > 0) {
        if (spec.rule === "calendarMonthly" || (spec.rule === "calendarQuarterly" && (m - 1) % 3 === 0)) full = calendar = true;
        else if (spec.rule === "hybrid" || spec.rule === "threshold") full = statusAt(t, add).some((x) => x !== "ok");
      }
      act(t, add, full, calendar);
    } else if (spec.rule === "threshold" && statusAt(t).some((x) => x !== "ok")) {
      // 門檻式：每天檢查，越界就交易（沒有新資金）
      act(t, 0, true, false);
    }
    if (t > 0 && statusAt(t).some((x) => x === "emergency")) emergencyDays++;
    valueSum += valueAt(t);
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
  const avgValue = valueSum / Math.max(inp.dates.length, 1);
  return {
    spec,
    annReturn: nav.length > 1 ? (nav[nav.length - 1] / nav[0]) ** (1 / years) - 1 : 0,
    vol: sd * Math.sqrt(252),
    maxDrawdown: mdd,
    trades,
    fees,
    costs,
    turnover: avgValue > 0 ? traded / 2 / avgValue / years : 0,
    finalValue: valueAt(inp.dates.length - 1),
    invested,
    avgMaxDev: devs.length ? devs.reduce((a, b) => a + b, 0) / devs.length : 0,
    emergencyDays,
  };
}

export function compareStrategies(inp: BacktestInput, specs: StrategySpec[] = SPECS): BacktestResult[] {
  return specs.map((s) => runBacktest(inp, s));
}

/**
 * 哪一種最划算：年化報酬和最高的差 0.3 個百分點以內的，選全部成本最低的（成本一樣再看交易次數）。
 */
export function bestValue(results: BacktestResult[]): string | null {
  if (results.length === 0) return null;
  const top = Math.max(...results.map((r) => r.annReturn));
  const close = results.filter((r) => top - r.annReturn <= 0.003);
  return specKey(close.sort((a, b) => a.costs - b.costs || a.trades - b.trades || b.annReturn - a.annReturn)[0].spec);
}
