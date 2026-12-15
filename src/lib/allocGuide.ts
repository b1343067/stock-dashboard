// 資產配置的「一步一步」導覽：問卷做完 → 下一步 → 下一步，一次只看一件事
//
// 為什麼要有：配置頁功能很多（問卷、資產、觀點、結果、壓測、回測、目標），第一次看的人
// （老師、同學）一打開就是一長串，不知道從哪裡看起。導覽模式把同一批元件排成一條路，
// 每一步只顯示一段；想一次看全部的人可以切回「全部顯示」。

export type GuideStepId = "quiz" | "assets" | "advice" | "compare" | "stress" | "backtest" | "save";

export interface GuideStep {
  id: GuideStepId;
  /** 步驟列上的短名稱（中文原文，顯示時再 t()） */
  label: string;
  /** 這一步的標題 */
  title: string;
}

// 模組最上層不能呼叫 t()（載入時就決定語言了），所以這裡放中文原文
export const GUIDE_STEPS: readonly GuideStep[] = [
  { id: "quiz", label: "問卷", title: "① 填問卷：你能承受多少風險？" },
  { id: "assets", label: "資產", title: "② 選資產：要用哪些股票／ETF 來配？" },
  { id: "advice", label: "建議", title: "③ 機器人的建議配置" },
  { id: "compare", label: "對照", title: "④ 和我現在的組合比一比" },
  { id: "stress", label: "壓測", title: "⑤ 壓力測試：遇到大跌會怎樣？" },
  { id: "backtest", label: "回測", title: "⑥ 回測：機器人以前算得準嗎？" },
  { id: "save", label: "完成", title: "⑦ 存成目標配置，接著去再平衡" },
];

export interface GuideState {
  /** 問卷 5 題都答了 */
  kycDone: boolean;
}

/** 這一步做完了沒（只有問卷是必填；其他步驟看完就能往下） */
export function stepReady(index: number, s: GuideState): boolean {
  return GUIDE_STEPS[index]?.id === "quiz" ? s.kycDone : true;
}

/** 能不能跳到第 index 步：前面的必填步驟都要完成（問卷沒填完不能直接跳去看結果） */
export function canGoTo(index: number, s: GuideState): boolean {
  if (index < 0 || index >= GUIDE_STEPS.length) return false;
  for (let i = 0; i < index; i++) if (!stepReady(i, s)) return false;
  return true;
}

/** 把步驟數字限制在合法範圍，並退回到能到達的最遠一步（例如問卷被清空了 → 回到問卷） */
export function clampStep(index: number, s: GuideState): number {
  let i = Number.isFinite(index) ? Math.max(0, Math.min(GUIDE_STEPS.length - 1, Math.trunc(index))) : 0;
  while (i > 0 && !canGoTo(i, s)) i--;
  return i;
}

/** 一打開要從哪一步開始：問卷沒做完從問卷，做完了直接看建議（不用每次都重看問卷） */
export function initialStep(s: GuideState): number {
  return s.kycDone ? GUIDE_STEPS.findIndex((x) => x.id === "advice") : 0;
}
