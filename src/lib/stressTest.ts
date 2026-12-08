// 壓力測試（課程第 12 單元「壓測是證據，不是保證」；測試在 stressTest.test.ts）
//
// 為什麼？資產配置頁算的是「平常」的預期報酬與波動；但真正要承受的是極端情況。
// 這裡把組合放進「選定的嚴重情境」，看會虧多少，再和使用者的風險承受度比：
//   ① 歷史情境：真的發生過的崩跌（2018 年底、2020 疫情、2022 升息、2025 關稅），用當時的實際價格重播
//   ② 假設情境：還沒發生、但可能發生的衝擊（股市 −30%、利率急升、台幣升值、銀行／加密信任危機）
// 假設情境用「兩因子 β」換算每一檔會跌多少：資產報酬 ≈ β股市 × 股市變動 + β債券 × 長債變動
// （β 用最近 3 年的週報酬迴歸估計：VOO 代表股市、TLT 代表長天期債券＝利率）。
// 限制（畫面照實寫）：結果受情境、資料與假設限制；歷史不會照抄重演；β 在危機時常常會變大。

import { alignCloses, type PriceSeries } from "./robo";

export type ScenarioKind = "historical" | "hypothetical";

export interface Scenario {
  id: string;
  /** 中文名稱（顯示時 t()） */
  name: string;
  kind: ScenarioKind;
  /** 一句話說明（中文原文） */
  note: string;
  /** 歷史情境：起訖日（收盤） */
  from?: string;
  to?: string;
  /** 假設情境：股市（VOO）與長債（TLT）的變動（小數） */
  factors?: { equity: number; bond: number };
  /** 假設情境：某個分類直接套用的跌幅（例如金融股 −25%），優先於因子 */
  categoryShock?: Record<string, number>;
  /** 假設情境：台幣升值幅度（0.1 = 升值 10%）→ 美元資產換回台幣變少 */
  twdAppreciation?: number;
}

export const SCENARIOS: Scenario[] = [
  { id: "q4-2018", name: "2018 年底急跌", kind: "historical", from: "2018-09-20", to: "2018-12-24", note: "升息與貿易戰疑慮，美股三個月跌約兩成。" },
  { id: "covid-2020", name: "2020 疫情崩盤", kind: "historical", from: "2020-02-19", to: "2020-03-23", note: "一個月內美股跌約三成，史上最快的熊市之一。" },
  { id: "rates-2022", name: "2022 升息熊市", kind: "historical", from: "2022-01-03", to: "2022-10-12", note: "快速升息，股票和長天期債券同時大跌（股債都不避險）。" },
  { id: "tariff-2025", name: "2025 關稅衝擊", kind: "historical", from: "2025-04-02", to: "2025-04-08", note: "宣布對等關稅後幾個交易日內急跌。" },
  { id: "equity-30", name: "股市重挫 30%", kind: "hypothetical", factors: { equity: -0.3, bond: 0.05 }, note: "假設美股跌 30%、資金逃到長債（長債 +5%）。" },
  { id: "rates-up", name: "利率急升", kind: "hypothetical", factors: { equity: -0.1, bond: -0.2 }, note: "假設長債跌 20%（利率大升）、股市跌 10%。" },
  {
    id: "bank-crypto",
    name: "銀行／加密信任危機",
    kind: "hypothetical",
    factors: { equity: -0.08, bond: 0.03 },
    categoryShock: { 金融: -0.25 },
    note: "假設密碼學或信用疑慮讓金融股跌 25%，大盤跌 8%（參考 2026-12 的加密安全警告事件）。",
  },
  { id: "twd-up-10", name: "台幣升值 10%", kind: "hypothetical", twdAppreciation: 0.1, note: "股價不動，但美元資產換回台幣少約 9%（以台幣計）。" },
];

/** 風險屬性能承受的最大虧損（網站的假設值，不是法規標準） */
export const LOSS_TOLERANCE: Record<string, number> = { 保守型: 0.1, 穩健型: 0.2, 激進型: 0.35 };

export interface Betas {
  equity: number;
  bond: number;
  /** 迴歸用了幾天 */
  n: number;
}

/** 兩因子迴歸（不含截距的偏差很小，這裡含截距）：r = a + bE·rVOO + bB·rTLT，解 2×2 正規方程 */
export function twoFactorBeta(r: number[], e: number[], b: number[]): Betas {
  const n = r.length;
  const m = (x: number[]) => x.reduce((s, v) => s + v, 0) / n;
  const mr = m(r);
  const me = m(e);
  const mb = m(b);
  let see = 0;
  let sbb = 0;
  let seb = 0;
  let sre = 0;
  let srb = 0;
  for (let i = 0; i < n; i++) {
    const de = e[i] - me;
    const db = b[i] - mb;
    const dr = r[i] - mr;
    see += de * de;
    sbb += db * db;
    seb += de * db;
    sre += dr * de;
    srb += dr * db;
  }
  const det = see * sbb - seb * seb;
  if (n < 20 || !(Math.abs(det) > 1e-18)) return { equity: 0, bond: 0, n };
  return { equity: (sre * sbb - srb * seb) / det, bond: (srb * see - sre * seb) / det, n };
}

/** 某檔在 date（含）以前最後一個收盤價；沒有 → null */
function closeAsOf(s: PriceSeries, date: string): number | null {
  let v: number | null = null;
  for (let i = 0; i < s.time.length && s.time[i] <= date; i++) {
    const c = s.close[i];
    if (c !== null && c > 0) v = c;
  }
  return v;
}

/** 歷史期間報酬：起始日以前一週內要有價格，否則當作「那時還沒有資料」 */
export function periodReturn(s: PriceSeries, from: string, to: string): number | null {
  if (!s.time.length || s.time[0] > from) return null;
  const a = closeAsOf(s, from);
  const b = closeAsOf(s, to);
  return a && b ? b / a - 1 : null;
}

export interface AssetInfo {
  currency: string;
  category?: string;
}

export interface StressRow {
  scenario: Scenario;
  /** 每個組合的報酬（小數，負的是虧損） */
  result: Record<string, number>;
  /** 每個組合虧最多的一檔（貢獻＝權重 × 該檔報酬） */
  worst: Record<string, { symbol: string; contrib: number } | null>;
  /** 用 β 代估的資產（歷史情境時還沒上市或沒資料） */
  estimated: string[];
}

export interface StressResult {
  betas: Record<string, Betas>;
  rows: StressRow[];
  /** 情境裡用到的「股市」「長債」實際變動（歷史情境才有） */
  factorMoves: Record<string, { equity: number | null; bond: number | null }>;
}

/**
 * 跑所有情境。series 是美元計價的價格（台股已換美元）；必須包含 VOO 與 TLT（當因子）。
 * portfolios：組合名稱 → {代號: 權重}（權重總和 1；不在 series 裡的代號忽略）。
 */
export function runStress(inp: {
  series: PriceSeries[];
  info: Record<string, AssetInfo>;
  portfolios: Record<string, Record<string, number>>;
  betaDays?: number;
  scenarios?: Scenario[];
}): StressResult | null {
  const by = Object.fromEntries(inp.series.map((s) => [s.symbol, s]));
  const voo = by.VOO;
  const tlt = by.TLT;
  if (!voo || !tlt) return null;
  const symbols = [...new Set(Object.values(inp.portfolios).flatMap((p) => Object.keys(p)))].filter((s) => by[s]);

  // β：每一檔分別和 VOO、TLT 對齊後，用最近 betaDays 天的日報酬迴歸
  const betas: Record<string, Betas> = {};
  for (const sym of symbols) {
    const { closes } = alignCloses([by[sym], voo, tlt], inp.betaDays ?? 756);
    // 用「週報酬」（每 5 個交易日）而不是日報酬：台股收盤在美股開盤前，台股對美股的反應會晚一天才出現，
    // 日報酬算出的 β 會嚴重低估（0050 對 VOO 日報酬 β 只有約 0.3）；拉長到一週就幾乎消除這個時差
    const ret = (c: number[]) => {
      const out: number[] = [];
      for (let i = 5; i < c.length; i += 5) out.push(c[i] / c[i - 5] - 1);
      return out;
    };
    betas[sym] = sym === "VOO" ? { equity: 1, bond: 0, n: closes[0].length - 1 } : sym === "TLT" ? { equity: 0, bond: 1, n: closes[0].length - 1 } : twoFactorBeta(ret(closes[0]), ret(closes[1]), ret(closes[2]));
  }

  const rows: StressRow[] = [];
  const factorMoves: StressResult["factorMoves"] = {};
  for (const sc of inp.scenarios ?? SCENARIOS) {
    const assetRet: Record<string, number> = {};
    const estimated: string[] = [];
    if (sc.kind === "historical" && sc.from && sc.to) {
      const fe = periodReturn(voo, sc.from, sc.to);
      const fb = periodReturn(tlt, sc.from, sc.to);
      factorMoves[sc.id] = { equity: fe, bond: fb };
      for (const sym of symbols) {
        const r = periodReturn(by[sym], sc.from, sc.to);
        if (r !== null) assetRet[sym] = r;
        else if (fe !== null && fb !== null) {
          // 那時還沒有這檔的資料：用 β 代估（標示出來）
          assetRet[sym] = betas[sym].equity * fe + betas[sym].bond * fb;
          estimated.push(sym);
        }
      }
    } else {
      for (const sym of symbols) {
        const cat = inp.info[sym]?.category;
        let r = 0;
        if (sc.categoryShock && cat && sc.categoryShock[cat] !== undefined) r = sc.categoryShock[cat];
        else if (sc.factors) r = betas[sym].equity * sc.factors.equity + betas[sym].bond * sc.factors.bond;
        // 台幣升值：美元資產以台幣計價會縮水（台股不受影響）
        if (sc.twdAppreciation) r = (1 + r) / (inp.info[sym]?.currency === "TWD" ? 1 : 1 + sc.twdAppreciation) - 1;
        assetRet[sym] = Math.max(-0.95, r);
      }
    }
    const result: Record<string, number> = {};
    const worst: StressRow["worst"] = {};
    for (const [name, w] of Object.entries(inp.portfolios)) {
      let total = 0;
      let wsum = 0;
      let worstOne: { symbol: string; contrib: number } | null = null;
      for (const [sym, wt] of Object.entries(w)) {
        if (!(wt > 0) || assetRet[sym] === undefined) continue;
        const c = wt * assetRet[sym];
        total += c;
        wsum += wt;
        if (!worstOne || c < worstOne.contrib) worstOne = { symbol: sym, contrib: c };
      }
      // 少數資產沒有價格時，用有資料的部分重新加權（權重總和回到 1）
      result[name] = wsum > 0 ? total / wsum : 0;
      worst[name] = worstOne;
    }
    rows.push({ scenario: sc, result, worst, estimated });
  }
  return { betas, rows, factorMoves };
}

/** 超過風險承受度的情境（虧損比可承受的多）：回傳情境名稱與虧損 */
export function breaches(res: StressResult, portfolio: string, profile: string | null): { name: string; loss: number }[] {
  const tol = profile ? LOSS_TOLERANCE[profile] : undefined;
  if (tol === undefined) return [];
  return res.rows.filter((r) => r.result[portfolio] !== undefined && -r.result[portfolio] > tol).map((r) => ({ name: r.scenario.name, loss: -r.result[portfolio] }));
}
