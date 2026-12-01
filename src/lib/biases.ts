// 四大偏誤檢查表：每個分析功能逐項說明「怎麼防」與「還沒防到的地方」
// （文字是中文原文，顯示時再 t()；模組最上層不能呼叫 t()）
//   ① 前視偏誤：只能用當時已公布的資料
//   ② 存活者偏誤：觀察清單是「現在還在」的股票，下市、被併購的沒有出現
//   ③ 資料洩漏：前處理（標準化、挑特徵）要在每一折訓練資料上做，標籤期間不能和測試重疊
//   ④ 多重試驗：試了很多次只報最好的那個，會被運氣騙

export type BiasKey = "lookahead" | "survivorship" | "leakage" | "multiple";
/** ok = 已處理；partial = 部分處理、有限制；risk = 沒辦法處理，要自己打折看 */
export type BiasStatus = "ok" | "partial" | "risk";

export const BIAS_NAME: Record<BiasKey, string> = {
  lookahead: "前視偏誤",
  survivorship: "存活者偏誤",
  leakage: "資料洩漏",
  multiple: "多重試驗",
};

export interface BiasItem {
  key: BiasKey;
  status: BiasStatus;
  text: string;
}

export type BiasContext = "signals" | "allocation" | "rebalance" | "ml";

export const BIAS_CHECKS: Record<BiasContext, BiasItem[]> = {
  signals: [
    { key: "lookahead", status: "ok", text: "每天只用當天以前最近 30 根 K 棒判斷訊號，報酬從隔天收盤開始算（通知隔天早上才送出）。" },
    { key: "survivorship", status: "risk", text: "觀察清單是現在挑的股票（多半是這幾年表現好的），沒有已下市的股票；所以只和「同一批股票的平常」比，不看絕對報酬。" },
    { key: "leakage", status: "partial", text: "規則是固定的（沒有用資料調參數）；但同一段大跌時很多檔一起出現訊號、20 天報酬互相重疊，樣本不獨立。" },
    { key: "multiple", status: "ok", text: "所有規則都列出來（不只列好的），p 值用 Benjamini–Hochberg 校正。" },
  ],
  allocation: [
    { key: "lookahead", status: "partial", text: "上面的配置用整段估計期算，結果是「事後最佳」；下面的樣本外驗證只用前 60% 的日子估計、後 40% 測試。市值權重用的是現在的市值（或 2023 年底），不是訓練期當時的。" },
    { key: "survivorship", status: "risk", text: "資產是你現在選的，本來就偏向這幾年表現好的；樣本外驗證也無法修正這一點。" },
    { key: "leakage", status: "ok", text: "樣本外驗證的權重完全不看測試期的價格（測試會竄改測試期價格確認權重不變）。" },
    { key: "multiple", status: "partial", text: "樣本外只切一次；如果反覆改觀點、改 λ 直到樣本外變好，測試期就被「用掉」了，結果會過度樂觀。" },
  ],
  rebalance: [
    { key: "lookahead", status: "ok", text: "每天只用當天收盤價決定要不要交易，以當天收盤價成交；新資金每月第一個交易日投入。" },
    { key: "survivorship", status: "risk", text: "回測的是你現在的目標配置與持股，沒有包含過去持有但已下市的股票。" },
    { key: "leakage", status: "ok", text: "沒有用資料調參數：容忍區間、手續費都是你設定的值。" },
    { key: "multiple", status: "partial", text: "一次比較 9 種政策，最好的那種有一部分是運氣；所以「最划算」在報酬差 0.3 個百分點內選成本最低的，不是直接選報酬最高的。" },
  ],
  ml: [
    { key: "lookahead", status: "ok", text: "特徵只用當天以前的資料；台股用 VOO 前一天的特徵（時差）；測試會竄改未來價格確認結果不變。" },
    { key: "survivorship", status: "risk", text: "用的是現在觀察清單裡的 49 檔，沒有已下市的股票，上漲比例可能偏高。" },
    { key: "leakage", status: "partial", text: "滾動式驗證，每 21 天只用之前的資料重訓，訓練樣本的標籤期間必須在測試期之前結束（purge）。市場狀態分群是用整段資料分的，只能描述過去，不能當成預測。" },
    { key: "multiple", status: "ok", text: "每個模型都和簡單基準一起列出，包括輸給基準的結果（方向預測全部輸給「永遠猜漲」也照實寫）。" },
  ],
};

export const BIAS_STATUS_LABEL: Record<BiasStatus, string> = { ok: "已處理", partial: "部分處理", risk: "無法處理" };
