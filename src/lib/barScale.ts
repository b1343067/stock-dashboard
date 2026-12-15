// 簡單長條圖／啞鈴圖共用的刻度：把數值換成 0～100% 的位置（HTML 用 left／width 畫，手機自動縮放）
//
// 為什麼不用圖表套件：這些圖只有幾條橫條，用 div 畫就好，字跟著網頁大小、螢幕閱讀器也讀得到；
// lightweight-charts 只適合時間序列。

export interface BarScale {
  min: number;
  max: number;
  /** 數值 → 位置（0～100，%） */
  pos: (v: number) => number;
  /** 0 的位置（長條從這裡畫出去） */
  zero: number;
}

/** 範圍一定包含 0 和 extra（例如承受度的線），左右各留 pad 的空間放數字 */
export function barScale(values: number[], extra: number[] = [], pad = 0.08): BarScale {
  const all = [0, ...values, ...extra].filter((v) => Number.isFinite(v));
  let min = Math.min(...all);
  let max = Math.max(...all);
  if (max - min < 1e-9) {
    min -= 0.01;
    max += 0.01;
  }
  const span = max - min;
  // 只有一邊有資料時，0 那邊不用留白
  const lo = min < 0 ? min - span * pad : min;
  const hi = max > 0 ? max + span * pad : max;
  const pos = (v: number) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
  return { min: lo, max: hi, pos, zero: pos(0) };
}

/** 長條從 0 畫到 v：回傳 left 與 width（%） */
export function barSpan(s: BarScale, v: number): { left: number; width: number } {
  const a = s.pos(Math.min(0, v));
  const b = s.pos(Math.max(0, v));
  return { left: a, width: b - a };
}
