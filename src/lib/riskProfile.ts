// 投資人風險屬性：KYC 問卷計分＋行為財務問卷（從 managemoney. 的 Python 版搬過來，測試在 riskProfile.test.ts）
//
// KYC 5 題，每題答到「比較能承擔風險」的選項得 1 分：0～2 分保守、3～4 分穩健、5 分激進。
// 行為問卷 3 題是開放式回答，用「關鍵字」判斷心態（不是真的 AI 語意分析，畫面上也這樣寫）：
//   出現害怕、想賣、焦慮之類的字 → 一律降成保守型（就算 KYC 分數很高，心理上承受不了波動也不適合激進配置）
// 風險屬性決定最佳化用的風險趨避係數 λ：保守 10、穩健 5、激進 2（λ 越大越在意波動）。

export type Profile = "保守型" | "穩健型" | "激進型";
export const PROFILE_LAMBDA: Record<Profile, number> = { 保守型: 10, 穩健型: 5, 激進型: 2 };

export interface KycQuestion {
  key: "inc" | "ast" | "liq" | "hor" | "lia";
  label: string;
  options: string[];
  /** 得 1 分的選項 */
  good: string[];
}

export const KYC: KycQuestion[] = [
  { key: "inc", label: "收入", options: ["穩定正向", "收支打平", "入不敷出"], good: ["穩定正向"] },
  { key: "ast", label: "可投資資產", options: ["50萬以下", "50-300萬", "300萬以上"], good: ["50-300萬", "300萬以上"] },
  { key: "liq", label: "流動性需求", options: ["高 (隨時需要變現)", "中 (偶有資金需求)", "低 (閒置資金)"], good: ["低 (閒置資金)"] },
  { key: "hor", label: "投資期限", options: ["1年內", "1-3年", "3-10年", "10年以上"], good: ["3-10年", "10年以上"] },
  { key: "lia", label: "負債狀況", options: ["無負債", "可控負債 (如房貸)", "高負債壓力"], good: ["無負債"] },
];

export const BEHAVIOR_QUESTIONS = [
  "如果您的投資組合一個月下跌 20%，您會怎麼做？為什麼？",
  "最近市場波動很大，您目前對自己的投資有什麼感受？",
  "如果您的朋友靠 AI 股票賺了 30%，而您的投資只有 5%，您會怎麼做？",
];

export type KycAnswers = Partial<Record<KycQuestion["key"], string>>;

export function kycScore(ans: KycAnswers): number {
  return KYC.filter((q) => q.good.includes(ans[q.key] ?? "")).length;
}

export function baselineProfile(score: number): Profile {
  return score <= 2 ? "保守型" : score <= 4 ? "穩健型" : "激進型";
}

export type BehaviorFlag = "保守" | "激進" | "從眾" | "平穩" | "無";

export interface BehaviorResult {
  /** 心態（中文原文，顯示時 t()） */
  state: string;
  /** 建議 */
  advice: string;
  flag: BehaviorFlag;
}

/** 和原本 analyze_nlp 一樣：三題合在一起找關鍵字，依序判斷（先找到害怕類的就算保守） */
export function analyzeBehavior(t1: string, t2: string, t3: string): BehaviorResult {
  const text = (t1 + t2 + t3).toLowerCase();
  const has = (words: string[]) => words.some((w) => text.includes(w));
  if (!text.trim()) return { state: "尚未填寫", advice: "請完成問卷以獲取個人化行為建議。", flag: "無" };
  if (has(["怕", "賣", "擔心", "焦慮", "虧", "恐慌", "睡不著"]))
    return { state: "謹慎保守 (風險趨避)", advice: "您對市場波動較為敏感。建議配置較高比例的防禦性資產（如債券），以降低資產波動帶來的心理壓力。", flag: "保守" };
  if (has(["加碼", "買", "抄底", "機會", "歐印", "滿倉"]))
    return { state: "積極進取 (追求成長)", advice: "您對市場抱持樂觀態度。在追求高報酬的同時，建議仍需注意資產過度集中的風險，維持適度的資產配置紀律。", flag: "激進" };
  if (has(["朋友", "別人", "跟", "羨慕", "不是滋味", "換"]))
    return { state: "市場跟隨 (易受情緒影響)", advice: "您較容易關注市場熱點與他人績效。建議制定屬於自己的長期投資計畫，避免因市場雜訊而頻繁交易。", flag: "從眾" };
  return { state: "理性平穩 (紀律投資)", advice: "您目前的投資心態相當穩定。建議繼續保持理性，不受短期波動影響，堅定執行長期資產配置。", flag: "平穩" };
}

export interface RiskResult {
  score: number;
  baseline: Profile;
  behavior: BehaviorResult;
  profile: Profile;
  lambda: number;
}

export function assessRisk(ans: KycAnswers, texts: [string, string, string]): RiskResult {
  const score = kycScore(ans);
  const baseline = baselineProfile(score);
  const behavior = analyzeBehavior(...texts);
  const profile = behavior.flag === "保守" ? "保守型" : baseline;
  return { score, baseline, behavior, profile, lambda: PROFILE_LAMBDA[profile] };
}

/** 問卷是否填完（5 題選擇題都有答） */
export function kycComplete(ans: KycAnswers): boolean {
  return KYC.every((q) => q.options.includes(ans[q.key] ?? ""));
}
