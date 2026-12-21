// 簡報模式（上台 demo 用）：網站自己一步一步換頁、框出重點，下面一行字就是講稿。
// 這裡只放「步驟內容」和「按鍵判斷」這些純函式，畫面在 components/DemoTour.tsx。
// 注意：文字是中文原文，顯示時才 t()（模組最上層不能呼叫 t()，否則切換語言不會變）。

export interface TourStep {
  /** 這一步要去的頁面（hash） */
  href: string;
  /** 要框起來的區塊；沒有 = 封面／結尾，整頁暗下來只顯示大卡片 */
  selector?: string;
  title: string;
  /** 講稿：{0} = 觀察清單檔數 */
  text: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    href: "#/office",
    title: "投資看盤 × AI 投研辦公室",
    text: "一個人做的投資網站：每天自動抓 {0} 檔台美股、算技術指標，再由 AI 寫成報告。接下來 3 分鐘帶大家看一遍。",
  },
  {
    href: "#/office",
    selector: ".office-scene",
    title: "首頁：AI 投研辦公室",
    text: "5 位 AI 分析師每天早上看資料寫報告。天色跟著台灣時間，氣氛跟著市場狀態；點門、窗、電視就能換頁。",
  },
  {
    href: "#/office",
    selector: ".office-brief",
    title: "主管的今日重點",
    text: "主管把 5 份報告濃縮成幾句話，每天自動發布、也送到 Discord。只用公開資料，程式會擋掉「買進、賣出、目標價」。",
  },
  {
    href: "#/today",
    selector: ".regime-bar",
    title: "今日總覽",
    text: "機器學習把市場分成 4 種狀態，現在是哪一種一眼看懂；下面是盤中即時報價、訊號和新聞。",
  },
  {
    href: "#/market",
    selector: ".market-row",
    title: "市場總覽",
    text: "{0} 檔股票今天幾檔漲、幾檔跌，漲最多和跌最多的是誰，一眼看完；往下還有各類股強弱和熱力圖。",
  },
  {
    href: "#//daily",
    selector: ".chart-wrap",
    title: "看盤",
    text: "日、週、月 K 線，均線、MACD、RSI、布林通道都有，還可以自己在圖上畫線。",
  },
  {
    href: "#/screener",
    selector: ".screener > .card:first-child",
    title: "篩選器＋訊號回測",
    text: "用條件找股票，而且回測過這個訊號以前到底準不準——很多「危險訊號」其實沒有想像中危險。",
  },
  {
    href: "#/portfolio",
    selector: ".summary-grid",
    title: "投資組合",
    text: "損益、年化報酬、停利停損一次看。持股只存在自己的瀏覽器，不會上傳到任何伺服器。",
  },
  {
    href: "#/allocation",
    selector: ".alloc-guide-bar",
    title: "理財機器人",
    text: "問卷判斷風險屬性 → Black–Litterman 算建議配置 → 壓力測試和滾動回測驗證，一步一步帶著做。",
  },
  {
    href: "#/health",
    selector: ".health-timeline",
    title: "資料健康：每次更新都留痕",
    text: "資料每天自動更新，每一次都留下紀錄：哪天失敗、哪一檔有問題、自動修正了什麼都查得到。",
  },
  {
    href: "#/office",
    title: "謝謝大家",
    text: "Python 算指標 → GitHub Actions 每天更新 → Vercel 自動部署，每次修改都有單元測試和瀏覽器測試把關。",
  },
];

/** 把步驟編號限制在 0 ～ 最後一步 */
export function clampStep(i: number, total = TOUR_STEPS.length): number {
  if (!Number.isFinite(i)) return 0;
  return Math.min(Math.max(Math.trunc(i), 0), total - 1);
}

export type TourAction = "next" | "prev" | "close" | "first" | "last";

/**
 * 按鍵 → 動作。簡報筆（翻頁器）送的是 PageDown／PageUp，所以也要接；
 * 正在輸入框打字時不攔截，避免講者想操作網頁時被搶走按鍵。
 */
export function tourKey(key: string, typing = false): TourAction | null {
  if (key === "Escape") return "close";
  if (typing) return null;
  // 不接 Enter／空白鍵：焦點在按鈕上時它們本來就會「按下」按鈕，再接一次會跳兩步
  if (key === "ArrowRight" || key === "PageDown") return "next";
  if (key === "ArrowLeft" || key === "PageUp") return "prev";
  if (key === "Home") return "first";
  if (key === "End") return "last";
  return null;
}

/** 執行動作後的步驟；回傳 null = 結束簡報 */
export function applyTourAction(step: number, action: TourAction, total = TOUR_STEPS.length): number | null {
  if (action === "close") return null;
  if (action === "first") return 0;
  if (action === "last") return total - 1;
  if (action === "next") return step >= total - 1 ? null : step + 1;
  return clampStep(step - 1, total);
}

/** 網址帶 ?demo（例如 https://…/?demo）就直接進簡報模式，方便上台前先開好 */
export function isDemoUrl(search: string): boolean {
  return new URLSearchParams(search).has("demo");
}

/** 其他元件（辦公室、頁尾）呼叫這個打開簡報模式；App 監聽這個事件 */
export const TOUR_EVENT = "stockdash:tour";
export function startTour(): void {
  try {
    window.dispatchEvent(new Event(TOUR_EVENT));
  } catch {
    // 非瀏覽器環境（測試）忽略
  }
}
