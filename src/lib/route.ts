// 極簡的網址路由（不用 react-router，自己處理 hash 就夠了）
//   （空白）      → AI 投研辦公室（網站打開的第一頁；辦公室裡的門、窗、電視、看板、書櫃通往各頁）
//   #/today       → 今日總覽（持股即時損益、訊號、新聞、財報；辦公室的「門」）
//   #/market      → 市場總覽
//   #/lab         → ML 實驗室（從市場總覽、看盤頁的波動預測卡片進入）
//   #/office      → 同首頁（AI 投研辦公室）
//   #/代號/週期   → 看盤頁，例如 #/0050.TW/weekly
//   #/compare/A,B → 多檔走勢比較（最多 4 檔）
//   #/screener    → 指標篩選器
//   #/portfolio   → 投資組合
//   #/analysis    → 組合分析
//   #/health      → 資料健康（每次資料更新的紀錄，留痕；入口在頁尾）
//   #/dca/A,B     → 定期定額回測（最多 2 檔比較；入口在市場總覽、看盤頁）
//   #/report      → 績效報告（期間報酬、alpha、已實現損益；入口在投資組合頁）
// 好處：重新整理、分享連結、瀏覽器「上一頁」都能停在同一個畫面。

import { useCallback, useEffect, useState } from "react";
import type { Timeframe } from "./types";

export type Page = "today" | "market" | "lab" | "office" | "chart" | "compare" | "screener" | "portfolio" | "analysis" | "allocation" | "health" | "dca" | "report";

export interface Route {
  page: Page;
  symbol: string | null;
  timeframe: Timeframe;
}

const TIMEFRAMES: Timeframe[] = ["daily", "weekly", "monthly"];

export function parseHash(hash: string): Route {
  const [, first, tf] = hash.replace(/^#/, "").split("/");
  // 沒有指定頁面（剛打開網站）→ AI 投研辦公室（使用者要的首頁）
  if (first === undefined || (first === "" && tf === undefined) || first === "office") return { page: "office", symbol: null, timeframe: "daily" };
  if (first === "today") return { page: "today", symbol: null, timeframe: "daily" };
  if (first === "market") return { page: "market", symbol: null, timeframe: "daily" };
  if (first === "lab") return { page: "lab", symbol: null, timeframe: "daily" };
  if (first === "health") return { page: "health", symbol: null, timeframe: "daily" };
  if (first === "report") return { page: "report", symbol: null, timeframe: "daily" };
  // 定期定額：symbol 放逗號分隔的代號（和比較頁一樣），沒有就用預設
  if (first === "dca") return { page: "dca", symbol: tf ? decodeURIComponent(tf) : null, timeframe: "daily" };
  if (first === "allocation") return { page: "allocation", symbol: tf === "rebalance" || tf === "goal" || tf === "journal" ? tf : null, timeframe: "daily" };
  if (first === "screener" || first === "portfolio" || first === "analysis") return { page: first, symbol: null, timeframe: "daily" };
  // 比較頁：symbol 欄位放「逗號分隔的代號」（例如 NVDA,AMD），由比較頁自己解析
  if (first === "compare") return { page: "compare", symbol: tf ? decodeURIComponent(tf) : null, timeframe: "daily" };
  return {
    page: "chart",
    symbol: first ? decodeURIComponent(first) : null,
    timeframe: TIMEFRAMES.includes(tf as Timeframe) ? (tf as Timeframe) : "daily",
  };
}

/** 產生看盤頁的連結，例如 chartHref("NVDA", "weekly") → "#/NVDA/weekly" */
export function chartHref(symbol: string, timeframe: Timeframe = "daily"): string {
  return `#/${encodeURIComponent(symbol)}/${timeframe}`;
}

export const TODAY_HREF = "#/today";
export const MARKET_HREF = "#/market";
export const LAB_HREF = "#/lab";
export const OFFICE_HREF = "#/office";
export const HEALTH_HREF = "#/health";

/** 定期定額回測連結，例如 dcaHref(["0050.TW","VOO"]) → "#/dca/0050.TW,VOO" */
export function dcaHref(symbols: string[] = []): string {
  return symbols.length ? `#/dca/${symbols.map(encodeURIComponent).join(",")}` : "#/dca";
}

/** 比較頁連結，例如 compareHref(["NVDA","AMD"]) → "#/compare/NVDA,AMD" */
export function compareHref(symbols: string[]): string {
  return `#/compare/${symbols.map(encodeURIComponent).join(",")}`;
}
export const SCREENER_HREF = "#/screener";
export const PORTFOLIO_HREF = "#/portfolio";
export const ANALYSIS_HREF = "#/analysis";
/** 資產配置與再平衡（入口在投資組合頁） */
export const ALLOCATION_HREF = "#/allocation";
export const REBALANCE_HREF = "#/allocation/rebalance";
export const GOAL_HREF = "#/allocation/goal";
export const JOURNAL_HREF = "#/allocation/journal";
/** 績效報告（入口在投資組合頁） */
export const REPORT_HREF = "#/report";

export function useHashRoute() {
  const [route, setRouteState] = useState<Route>(() => parseHash(window.location.hash));

  useEffect(() => {
    const onChange = () => setRouteState(parseHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  const setRoute = useCallback((r: Omit<Route, "page"> & { page?: Page }) => {
    const next =
      r.page === "today"
        ? TODAY_HREF
        : r.page === "market"
        ? MARKET_HREF
        : r.page === "lab"
        ? LAB_HREF
        : r.page === "office"
        ? OFFICE_HREF
        : r.page === "health"
        ? HEALTH_HREF
        : r.page === "dca"
        ? dcaHref(r.symbol ? r.symbol.split(",") : [])
        : r.page === "compare"
        ? `#/compare/${r.symbol ?? ""}`
        : r.page === "screener"
        ? SCREENER_HREF
        : r.page === "portfolio"
          ? PORTFOLIO_HREF
          : r.page === "analysis"
            ? ANALYSIS_HREF
            : r.page === "allocation"
              ? ALLOCATION_HREF
            : chartHref(r.symbol ?? "", r.timeframe);
    if (window.location.hash !== next) window.location.hash = next; // 會觸發 hashchange
  }, []);

  return [route, setRoute] as const;
}
