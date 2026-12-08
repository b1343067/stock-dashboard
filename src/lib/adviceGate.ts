// 建議前檢查（課程第 12 單元「建議流程從客戶資料開始」；測試在 adviceGate.test.ts）
//
// 為什麼？理財機器人的建議是根據使用者的資料算的。資料缺漏、過期或互相矛盾時，
// 不能「自己假設一個答案」繼續給建議，應該補問、暫停個人化建議或轉人工。
// 這裡把所有檢查集中成一個純函式：
//   block = 暫停個人化建議（畫面上不能把建議存成目標配置）
//   warn  = 可以看，但要先確認
// 檢查完全在模型（最佳化程式）之外進行：最佳化算出什麼都一樣要過這一關。

export type GateLevel = "block" | "warn";

export interface GateIssue {
  id: string;
  level: GateLevel;
  /** 中文原文＋參數（顯示時 t()） */
  text: string;
  params: (string | number)[];
}

export interface GateInput {
  today: string;
  kycComplete: boolean;
  /** 問卷最後確認日；舊資料沒有 */
  kycUpdatedAt?: string;
  /** 問卷分數算出的屬性、心態題調整後的屬性 */
  baseline: string | null;
  profile: string | null;
  /** 已存的目標配置是在哪一種屬性下存的 */
  targetProfile?: string | null;
  /** 價格資料落後幾個平日 */
  dataMissedDays: number | null;
  /** 壓力測試：建議的組合有哪些情境超出承受度 */
  stressBreaches?: { name: string; loss: number }[];
}

/** 問卷多久要重新確認一次（天） */
export const KYC_MAX_AGE_DAYS = 365;
/** 價格資料落後幾個平日就不給個人化建議（和頁首的資料過期提醒一致） */
export const DATA_MAX_MISSED = 3;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function adviceGate(g: GateInput): GateIssue[] {
  const out: GateIssue[] = [];
  // ① 缺漏
  if (!g.kycComplete) out.push({ id: "kyc-missing", level: "block", text: "風險屬性問卷還沒填完，無法給個人化建議。", params: [] });
  // ② 過期
  if (g.kycComplete && !g.kycUpdatedAt) out.push({ id: "kyc-no-date", level: "warn", text: "問卷沒有填寫日期（舊版資料），請確認內容是否仍然正確。", params: [] });
  if (g.kycComplete && g.kycUpdatedAt) {
    const age = daysBetween(g.kycUpdatedAt, g.today);
    if (age > KYC_MAX_AGE_DAYS) out.push({ id: "kyc-expired", level: "block", text: "問卷是 {0} 填的，已經超過一年；收入、資產或期限可能變了，請重新確認後再看建議。", params: [g.kycUpdatedAt] });
  }
  if (g.dataMissedDays !== null && g.dataMissedDays >= DATA_MAX_MISSED)
    out.push({ id: "data-stale", level: "block", text: "價格資料已經落後 {0} 個交易日，用舊價格算出的建議可能不正確，先暫停。", params: [g.dataMissedDays] });
  // ③ 矛盾
  if (g.kycComplete && g.baseline && g.profile && g.baseline !== g.profile)
    out.push({ id: "kyc-conflict", level: "warn", text: "問卷分數是「{0}」，但心態題的回答顯示比較怕虧損，已改用「{1}」；如果不正確，請修改心態題的回答。", params: [g.baseline, g.profile] });
  if (g.profile && g.targetProfile && g.targetProfile !== g.profile)
    out.push({ id: "target-mismatch", level: "warn", text: "已存的目標配置是在「{0}」時存的，現在是「{1}」，請重新檢查目標配置。", params: [g.targetProfile, g.profile] });
  for (const b of g.stressBreaches ?? [])
    out.push({ id: `stress-${b.name}`, level: "warn", text: "壓力測試：「{0}」情境可能虧損 {1}，超過「{2}」能承受的程度。", params: [b.name, `${(b.loss * 100).toFixed(0)}%`, g.profile ?? ""] });
  return out;
}

export const isBlocked = (issues: GateIssue[]) => issues.some((i) => i.level === "block");
