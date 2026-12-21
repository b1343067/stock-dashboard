# CLAUDE.md — 專案規則與架構

個人投資看盤網站（求職作品集）。純靜態：Python 預先算指標存 JSON → Vite/React 前端讀 JSON 畫圖 → Vercel 部署。
線上：https://stock-dashboard-peach-sigma.vercel.app/ ・ 儲存庫：https://github.com/b1343067/stock-dashboard（公開）

## 必守規則

1. **儲存庫是公開的：絕對不可以把真實持股資料寫進程式碼、設定檔、資料檔或截圖。** 預設持倉、測試資料、README 截圖一律用明顯的範例資料。使用者的持股只存在瀏覽器 localStorage。
2. **註解用繁體中文**；介面文字用繁體中文，並用 `t("中文")` 包起來、在 `src/lib/i18n-en.ts` 加英文（`i18n.test.ts` 會檢查漏翻）。使用者程式基礎普通，註解要說明「為什麼」，不要只寫「做什麼」。
3. **網頁不能壞掉**：所有資料讀取都要能處理失敗（顯示提示，不要 throw 到最上層）；localStorage 讀寫要包 try/catch。
4. **資料更新失敗要保留舊檔**：不可以用空資料或部分資料覆蓋資料檔。寫檔用 `data_io.write_json_atomic`。
5. **價格四捨五入到小數 2 位**（MACD 系列 4 位），NaN 輸出為 `null`。
6. 每一頁最下方要有免責聲明「本網站僅供學習參考，非投資建議」（在 `Footer.tsx`）。
7. 手機要能正常瀏覽（≤ 860px 單欄、≤ 480px 再縮）；不能出現橫向捲軸（E2E 測試會檢查）。
8. 開發環境可能連不到 Yahoo Finance：不要依賴在本機實際抓資料，用 `scripts/generate_sample_data.py` 產生範例資料，或用假的 yfinance 模組測試 `fetch_data.py`。
9. 改完前端一定要跑 `npm test`、`npm run build`、`npm run test:e2e` 確認成功；改了指標要跑 `python scripts/test_indicators.py`。
10. **資料不放 main**：`public/data/` 已列入 .gitignore，資料在 `data` 分支（Actions 每次強制推送、只留一個 commit）。本機用 `npm run data:pull` 下載，不要把資料 commit 回 main。
11. `useEffect` 一律用大括號寫法，不要 `useEffect(() => someCall(), ...)`：新版 Chrome 的 `window.scrollTo` 等 API 會回傳 Promise，被 React 當成清除函式呼叫會讓整頁出錯（第二階段踩過）。
12. 判斷與計算邏輯寫成 `src/lib/` 裡的純函式並加 Vitest 測試，元件只負責顯示。
13. 新頁面要用 `React.lazy` 載入（見 `App.tsx`），不要直接 import，避免首頁變大。
14. **畫面要簡潔**（使用者：「好多字看不懂」「看盤、投資組合那些不夠簡潔」）：次要卡片用 `components/FoldCard.tsx`（一行標題＋重點數字，點開才看內容；E2E 要先點 summary）；清單先列 5 項＋「顯示全部」；長的說明（怎麼算的、限制、假設）一律放進 `components/Note.tsx` 的 `<Note>`（平常只顯示「ⓘ 說明」，點開才看到），不要直接用 `<p className="hint">` 攤開。**警告與狀態訊息要一直顯示**（範例資料、沒報價、讀取失敗、市場結論等，尤其是條件式出現的）。進階設定與詳細圖表用 `<details>` 收起來；E2E 要先點開才能操作裡面的東西
15. **每次開始工作前，先讀 `PROGRESS.md`**（目前進度、已經做的決定、待辦和已知問題）。
16. **每次工作結束前，更新 `PROGRESS.md`**：做完的移到「已完成」、新的決定寫原因、新發現的問題加進待辦。它是公開檔案：**不可寫任何持股、金額或金鑰**。

## 工作流程

- 在**本機**功能分支開發 → 測試全過 → 合併進 `main` 並推送（**不要把功能分支推到 GitHub**：這個環境的 git 代理不能刪除遠端分支，推上去會累積，只能請使用者到 GitHub 網頁手動刪除） → Vercel 自動部署 → 打開線上網站確認。
- `main` 常有 Actions 的資料 commit，合併前先 `git fetch origin main` 並 rebase。
- 本環境已允許連線 `stock-dashboard-peach-sigma.vercel.app`，可直接用 Playwright 檢查線上版本。

## 架構

### 資料（Python，`scripts/`）
- `config/watchlist.json`：觀察清單（唯一來源，使用者自己會改），格式 `groups: [{name, tickers: [{symbol, name, nameEn?, currency?}]}]`（nameEn 選填，英文模式顯示用，會帶到 index／screener／個股檔）；另有匯率代號 `fx`、無風險利率代號 `riskFree`（^IRX）。幣別依代號自動判斷（.TW/.TWO = TWD）
- `scripts/indicators.py`：**所有指標計算**（MA、Wilder RSI、MACD、布林、週月線 resample、輸出 JSON 結構）
- `scripts/data_io.py`：`load_watchlist()`→`normalize_watchlist()`（攤平成 tickers＋categories、去重、推斷幣別、相容舊格式）、原子寫檔、重建 `index.json` 與 `screener.json`（依磁碟上現存檔案；名稱與分類以設定檔為準；`generated_at` 可沿用舊時間）
- `scripts/data_quality.py`：`to_exchange_dates()`（先換成交易所時區再取日期，避免台美差一天）、`drop_incomplete_today()`（盤中執行時丟掉今天未收盤的半根 K 棒：台股 14:30、美股 16:30 前）、`fill_latest_from_quote()`＋`expected_latest_us_day()`（美股最新一天空白或缺漏時，`fetch_data.finnhub_quote()` 用 GitHub Secret `FINNHUB_API_KEY` 查 Finnhub 補上，成交量記 0；只有缺資料才呼叫，每次間隔 1.1 秒）、`latest_is_blank()`（最新一筆收盤價空白 → status 記 `incompleteLatest`、summary `incomplete`，備援排程會重抓；2026-11-17 Yahoo 美股 11/16 收盤價空白實際發生過）、`repair_daily()`（少量問題自動修：高低價、台股週六補班日、零星空白／≤0，比例上限 5%）、`validate_daily()`（剩下的嚴重問題 → 不寫檔）
- `scripts/fetch_data.py`：每批 10 檔、批次間休息；每檔重試 3 次（2/4/8 秒）＋下載失敗者最後再一輪；`process_symbol()` 吃掉所有錯誤，單檔失敗不中斷；匯率歷史寫 `fx.json`；全部失敗 exit 1 且不寫檔。測試時設 `FETCH_SLEEP_SCALE=0` 跳過等待
- `scripts/ml.py`＋`ml_lab.py`（ML 實驗室，scikit-learn）：讀 public/data 各檔日線 → `build_samples`（49 檔合併；特徵只用當天以前；台股用 VOO 前一天的特徵）→ 滾動式驗證（`MIN_TRAIN_DATES` 378、每 21 天重訓、`train_mask` purge：訓練樣本 `t_end` 必須早於測試期）→ ① 波動：naive（rv20）／EWMA／HAR／HistGradientBoosting，QLIKE 評分，`current_vol` 每檔預測（模型在該檔輸給基準就改用 naive）② 方向：永遠猜漲／趨勢外推／邏輯迴歸／GBM，準確率、AUC、每 5 天取樣的 t 檢定、策略回測（扣 0.1%）。③ 市場狀態 `run_regimes`（VOO、0050.TW 各自 K-means 4 群；特徵 ret20／vol20／dd；`name_regimes` 依群中心命名 panic→down→calm→rebound/rally，名稱不重複；之後 20 天的報酬與上漲機率、平均持續天數、近 3 年時間軸）。寫 `ml.json`（實驗室頁）與小檔 `ml-vol.json`（看盤頁卡片、今日總覽 `RegimeBar`、Discord 市場摘要第一行都讀它的 `regime`）。`test_ml.py` 竄改未來價格驗證沒有偷看。Actions 在抓完資料後執行（`continue-on-error`，約 40 秒）；CI 也跑 `test_ml.py`。2026-11 的結果：波動 GBM 比基準好約 17%；方向全部輸給永遠猜漲（上漲比例 57%）
- `scripts/generate_sample_data.py`：固定種子的隨機漫步範例資料，`sample: true`（會覆蓋 public/data）；`--missing-only` 只補沒有資料檔的股票（本機預覽用，不要 commit）
- `.github/workflows/update-data.yml`：**主要觸發是 Vercel Cron**（`vercel.json` 的 `crons` → `api/cron.ts`，UTC 22:20 那個小時內，用 Vercel 環境變數 `GH_DISPATCH_TOKEN` 呼叫 GitHub workflow_dispatch，帶 `source=cron`；`CRON_SECRET` 驗證呼叫者）。Vercel 顯示「Cron jobs are deprecated（建議改用 Schedules）」，2026-11 仍正常運作，等 Vercel 真的停用再搬。使用者已在 Vercel 設好 `GH_DISPATCH_TOKEN`（fine-grained，只有這個儲存庫 Actions: Read and write，永不過期）與 `CRON_SECRET`（只能英數字：iPad 會把 `--` 變成「—」導致建置失敗，實際發生過）。GitHub 自己的 cron `17 22`、`47 23` 只當備援：GitHub 排程極不可靠（11/16 晚 3.5 小時、11/17 和 11/18 完全沒觸發，三天只觸發 1 次）。`source=cron` 和 schedule 一樣適用「今天已更新就略過」、不強制重送通知；手動 Run workflow 才會 `NOTIFY_FORCE`。「檢查今天是否已經更新過」步驟：排程觸發時，若 data 分支在最近一次 UTC 22:00 之後已更新且 status.json 的 `failed`＋`incomplete` 都是空的 → 後面步驟全部略過（不重抓、不部署、不重送通知），否則照跑補抓。手動觸發、改到 config/scripts 推到 main 時也會跑（一律不略過）。流程：從 data 分支取回舊資料 → 抓取 → 強制推送 data 分支（單一 commit）→ 改 main 的 `.data-version` 觸發 Vercel
- `scripts/pull-data.sh`：從 codeload 下載 data 分支到 `public/data`（Vercel buildCommand、CI、`npm run data:pull` 都用它）；失敗回傳錯誤 → Vercel 建置失敗、線上維持上一版。`DATA_URL` 可覆蓋網址（測試用）
- `public/data/status.json`：每次更新每檔的結果（ok／download／invalid）、原因、自動修正內容；線上 `/data/status.json` 可直接看
- **留痕** `scripts/record_run.py`（`build_run`／`append_run`，測試在 test_indicators.py）→ `public/data/runs.json`（`{runs:[…]}` 新的在前、保留 90 次，每筆約 0.5 KB：at、source、result ok|partial|failed、total／ok、failed／incomplete／repaired 只記代號、steps（fetch／ml／signalStats／news／notify 的 outcome）、latest 各幣別日期、durationSec、runUrl）。update-data.yml 的「記錄這次更新的結果」步驟用 `always()`：抓資料全部失敗也記錄（其他檔是取回的舊資料，照樣推回去）；沒有 index.json（取回 data 分支失敗）腳本回傳 1 → 不推送。發布與通知 Vercel 步驟改成 `always() && 前一步 success`；RUN_STARTED 在取回資料步驟寫入 GITHUB_ENV
- `vercel.json`：`git.deploymentEnabled.data = false`（data 分支不部署）
- `.github/workflows/ci.yml`：先 `pull-data.sh` 下載資料，再跑單元測試＋建置＋Python 測試；另一個 job 跑 Playwright E2E（失敗時上傳報告）；`.data-version` 的 commit 不觸發

### 前端（`src/`）
- `App.tsx`：外殼（Header 分頁、資料過期／範例資料 banner、Footer），依 `route.page` 以 `React.lazy` 載入 `pages/` 的頁面
- `lib/route.ts`：hash 路由：空白或 `#/office`（AI 投研辦公室，**預設首頁**，使用者要求）、`#/today`（今日總覽，辦公室的門）、`#/market`（市場總覽）、`#/lab`（ML 實驗室）、`#/代號/週期`（daily|weekly|monthly；`#//daily` = 選第一檔）、`#/screener`、`#/portfolio`、`#/analysis`、`#/allocation`（資產配置；`/rebalance`、`/goal`、`/journal` 分頁放在 route.symbol）、`#/health`（資料健康）、`#/dca/A,B`（定期定額回測，route.symbol 放逗號字串；`dcaHref()`）、`#/report`（績效報告，`REPORT_HREF`）；`chartHref()` 產生看圖連結（測試在 route.test.ts）
- `lib/types.ts`：**JSON 格式的 TypeScript 定義，改 Python 輸出時必須同步修改**
- `lib/data.ts`：讀 JSON（帶快取、驗證）：`loadIndex`、`loadTicker`、`loadScreener`、`loadFxHistory`（沒有檔案回傳 null）
- `lib/freshness.ts`：`checkFreshness()`，最新資料落後 3 個平日以上就在頁首提醒
- `lib/watchlist.ts`：`groupTickers`（依設定檔分類順序分組＋搜尋）、`filterByCategory`；`components/Watchlist.tsx` 桌機分組可收合、手機攤平成一排＋分類下拉選單
- 按需載入：首頁只讀 `index.json`＋目前那一檔；篩選器讀 `screener.json`；分析頁只讀持股與 VOO。**不要在首頁一次載入所有股票**
- `lib/storage.ts`：`useStoredState(key, default)`、`readStorage`／`writeStorage`，key 自動加前綴 `stockdash:`
- `lib/theme.ts`：從 CSS 變數讀圖表顏色；顏色只在 `styles.css` 的 `:root` 定義（`--s1`／`--s2` 類別色、`--div-*` 發散色，已用資料視覺化指引的驗證工具檢查過）
- `lib/barScale.ts`：小型橫條／啞鈴圖的刻度（`barScale` 含 0 與參考線、`barSpan`），用 div 畫（`.mini-*` CSS），不用圖表套件
- `lib/format.ts`：`fmtMoney`／`fmtPct`／`fmtFixed`／`pnlClass`（漲跌顏色跟著 redUp）
- 看盤：`pages/ChartPage.tsx`（報價標頭）、`components/StockChart.tsx`（lightweight-charts v5；MACD／RSI 窗格展開才建立；趨勢外推虛線）、`components/StatusCards.tsx`＋`lib/signals.ts`（白話狀態卡）、`components/TrendCard.tsx`、`components/Sparkline.tsx`（觀察清單迷你走勢，資料來自 `index.json` 的 `spark`）
- 導覽列 5 格（使用者選的）：今日、市場、看盤、篩選、組合；**組合分析放在投資組合頁裡**（`#/analysis` 仍可用，`navActive()` 讓它亮「組合」）
- 今日總覽（`#/today`，辦公室的門）：`pages/TodayPage.tsx`＋`components/today/`（HoldingsLive、SignalBoard、NewsPanel、EarningsPanel）；計算 `lib/today.ts`（`estimateBar` 用 screener.json 的 `liveBase` 狀態算盤中預估、`isNewSession` 報價日期 > 最後一根才預估、`recentEvents`／`intradayEvents`、`liveHoldings` 今日損益與停利停損排序、`newsTargets`、`bigMovers`）；「💎 基本面」卡片 `components/today/FundBoardCard.tsx`＋`lib/fundBoard.ts`（`fundamentalBoard`：門檻和 Discord 共用 notify.json 的 `fundamental`，但網頁列「目前」符合的全部股票（Discord 只送剛越過的）；即將除息／剛除息／分割以使用者今天 ±N 天算；持股排前面）；`lib/live.ts`（`useLiveQuotes` 每 60 秒、分頁在背景暫停；`useNews`／`useEarnings`；失敗一律退回收盤資料）。watch 清單直接 import `config/notify.json`。沒有自己的持股（範例或空的）→ 顯示提示，不顯示範例數字（使用者選 A）
- Vercel 函式 `api/quote.ts`、`api/news.ts`、`api/earnings.ts`（Web 標準 `export async function GET(request)`；`_lib.ts` 不會變成網址：`getKey`、記憶體 `cached`、`json` 帶 CDN `s-maxage`）。金鑰 `FINNHUB_API_KEY` 只在 Vercel 環境變數，用 `X-Finnhub-Token` 標頭送（不放網址）；**import 要寫 `.js` 副檔名**（package.json 是 `"type": "module"`）；共用解析在 `src/lib/finnhub.ts`（不 import 任何檔案）。本機 `vite preview` 沒有 /api → 404 → 頁面走 fallback；E2E 用 `page.route` 模擬，`helpers.ts` 忽略 /api 的資源載入錯誤。Service Worker 不處理 `/api/`（快取版本 v3）
- 頁首：`components/Header.tsx`（分頁、快速搜尋、提醒鈴鐺、紅漲綠跌、深淺色）、`components/BottomNav.tsx`（手機，5 個分頁）
- 畫圖工具：`lib/drawings.ts`（`handleClick`、`sanitizeDrawings`、key `drawings:代號:週期`）、`components/DrawingTools.tsx`；StockChart 用**容器的原生 click 事件**＋`coordinateToLogical`／`coordinateToPrice` 換算（`chart.subscribeClick` 連點時會被當成雙擊而漏掉），並忽略拖曳（移動 > 5px）；畫的線 `autoscaleInfoProvider: () => null` 不影響 Y 軸。ChartPage 不用 `useStoredState`（key 隨股票變動時它不會重讀）
- 基本面：`scripts/fundamentals.py`（`price_stats` 從日線算 52 週高低與 TTM 殖利率；`clean_info` 讀 `Ticker.info`；`merge_fundamentals` 抓不到時沿用上次與 `infoDate`；`FETCH_INFO=0` 可跳過）；前端 `lib/fundamentals.ts`、`components/FundamentalsCard.tsx`；篩選器基本面條件 `peBelow`／`yieldAbove`／`near52High`／`near52Low`（`KIND_META.noTf`，不顯示週期）
- 走勢比較：`pages/ComparePage.tsx`＋`lib/compare.ts`（`normalize`／`compareStats`／`parseSymbols`），路由 `#/compare/A,B`（route.symbol 放逗號字串），最多 4 檔；線色 `--s1`～`--s4`（已用驗證工具檢查，淺色背景下黃綠對比 < 3:1，所以一定要有直接標籤＋表格）
- 效率前緣：`analytics.ts` 的 `simulatePortfolios`（固定種子亂數＋投影到 5%～45%）、`frontierEnvelope`；`components/analysis/FrontierChart.tsx`（SVG，標籤依兩點相對位置擺放避免重疊）
- PWA：`public/manifest.webmanifest`、`public/icons/`、`public/sw.js`（手寫：頁面與 /data 網路優先、/assets 快取優先；**改快取策略時要改 cache 名稱版本**）；main.tsx 只在 PROD 註冊；App 有離線提示
- ML 實驗室（`#/lab`）：`pages/LabPage.tsx`＋`components/lab/LabLineChart.tsx`；`lib/ml.ts`（型別、`volConclusion`／`dirConclusion` 由數字產生結論、`pctileLabel`）；`data.ts` 的 `loadMl`／`loadMlVol`（沒有檔案回傳 null）。入口在市場總覽（導覽列維持 5 格，`navActive` 讓它亮「市場」）、看盤頁的 `components/VolForecastCard.tsx`、今日總覽的 `components/RegimeBar.tsx`。狀態顏色 `REGIME_COLOR` 用類別色（不用紅綠，避免和紅漲綠跌混淆），`components/lab/RegimeChart.tsx` 用 LineSeries 的逐點 color 上色。模型名稱寫在 Python，網頁用 `t(name)`，`i18n.test.ts` 會讀 `scripts/ml.py` 檢查翻譯
- AI 投研辦公室（**首頁** `#/`＝`#/office`，第一階段）：沉浸式（無標題、無卡片框；`.office-hud` 角落小標籤放範例標示／報告日期／完成人數，下方 `.office-brief` 主管今日重點卡片（摘要＋points＋「看完整報告」）；頁首 logo 回辦公室；`navActive` 不讓任何分頁亮）。`pages/OfficePage.tsx`＋`components/office/`。場景是**等角（isometric）像素畫**（使用者給的參考圖風格，原創繪製）：`OfficeScene.tsx` 在 400×316 的 canvas 上畫（房間 8×8 格、牆高 108px；落地窗城市景（深色＝夜景）、看板、K 線電視、時鐘、門、飲水機、印表機、書櫃、吊燈、長桌＋雙螢幕、主管桌），再以整數倍 `SCALE = 4` 放大到大畫布（`imageSmoothingEnabled = false`，避免 CSS 非整數縮放造成像素大小不一），之後疊上平滑漸層的光影（`drawGroundShadow` 房間底下的影子、`drawLights` 用 `source-atop` 只照在房間上：吊燈、桌燈、螢幕、電視、窗光，深色主題加暗角）；牆與地板有厚度（立體模型感）、牆下半部護牆板、木紋、地毯花紋；`box()` 會描深色輪廓；**角色先畫在 56×72 的精靈圖小畫布、`outlineSprite` 自動描深色外框再貼上**（頭 12×11、身體 14×13，各自的髮型／服裝：連帽衣、捲袖、髮髻、捲髮、主管西裝領帶）；盆栽用 `disc()` 三階明暗葉叢；`lib/iso.ts` 純函式 `project`（2:1，一格 24×12px）、`isDarkColor`、`spans`（自己點陣化凸多邊形，避免 canvas 反鋸齒；**非凸多邊形要拆開畫**）、`shade`、`SEATS`（座位、面向、動作、衣服色）、`tagPosition`（`iso.test.ts` 檢查手機上名牌不重疊）。背景只在主題／redUp 改變時重畫，角色與螢幕每秒 8 格（rAF；`prefers-reduced-motion` 只畫一張）。**人物會走動**：`lib/officeWalk.ts` 純函式 `walkPose(role, 秒數, 座位)`（`ROUTES`：技術→電視、新聞→飲水機、基本面→落地窗、多空→書櫃；起身→走過去→停 5 秒→走回來；主管不走動；`officeWalk.test.ts` 檢查路線不穿過長桌），站姿精靈圖（腿 `LEG`＝9、手擺動、`flip` 鏡像）；`drawFrame` 依 y 把走動的人插在後排之前（y < 4）或前排之後；名牌用 ref 直接改位置（`iso.ts` 的 `tagPositionAt`）。`e2e/office.spec.ts` 用 `reducedMotion: "reduce"`（名牌會移動，點擊會逾時）。**今日氣氛**：`lib/officeMood.ts`（`officeMood(ml-vol)` 美台取較嚴重的：panic＞down＞up（rally/rebound）＞calm；`tvBars` 電視 K 線走向（後牆往右本來就下斜約 1.8px／根，上漲每根要墊高 2.6）、`moodFace` 表情、`moodSpeed` 恐慌走快 1.6 倍）；恐慌：電視左上琥珀色警示燈（不用紅色：紅＝漲）＋冒汗；上漲：微笑＋類別色彩紙；左下角 `.office-hud-bottom` 小標籤連到 ML 實驗室（放右上會在手機上擋住「篩選」標籤）。**偶爾說話**：`lib/officeTalk.ts`（`talkAt` 8 秒後每 30 秒一人講 6 秒、跳著輪；`talkLine` 偶數次說報告摘要（`clip` 36 字，點對話框開報告）、奇數次閒聊 `ROLE_LINES`／`MOOD_LINES`／`TIME_LINES`（中文原文再 `t()`，測試檢查都有英文、沒有禁用詞），週末一律閒聊）；對話框是一個 `.office-bubble` 按鈕，動畫迴圈裡直接改位置與文字（摘要用 ref）。**台灣時間**：`lib/officeTime.ts`（`dayPhase` 清晨 5–7／白天／黃昏 17–19／夜晚、`isWeekend`、`clockHands` 牆上時鐘是真的台灣時間）；淺色主題晚上 `c.night` 也是 1（夜景＋開燈、牆壁維持淺色），清晨黃昏換 `PHASE_SKY`；深色主題一律夜景；每分鐘檢查一次。**效能**：放大倍數依顯示像素 2～4 倍（手機用 4 倍每格太慢）、`IntersectionObserver` 捲出畫面就停動畫；`.page-office .main` 至少一個畫面高＋`.office-brief-skeleton` 佔位，避免版面跳動（CLS）。顏色 `--iso-*`／`--office-*` 在 styles.css 三處主題區塊。名牌是 HTML 按鈕（百分比定位）；手機（≤480px）只顯示 `aiReport.ts` 的 `ROLE_SHORT` 短名稱（完整名稱視覺隱藏但螢幕閱讀器會念），對話框 `.office-bubble` 往上多留一個名牌高度（桌機 −34px、手機 −22px），不會蓋住說話者的名字。**辦公室頁不顯示網站名稱、頁面標題、底部導覽列**（使用者要求；`App` 的根元素有 `page-${route.page}` class，CSS `.page-office` 隱藏），改由場景物件切換頁面：`iso.ts` 的 `NAV_SPOTS`（門＝今日、窗＝市場、電視＝看盤、看板＝篩選、書櫃＝組合；`.office-spot` 標籤＋`.office-spot-hit` 點擊範圍，看盤用 App 的 `lastChart`）。標籤動畫只能改光暈、不能移動位置（Playwright 會一直等元素「穩定」而逾時）。`ReportPanel.tsx` 沿用 `.sheet`；每段是收起來的 `.report-fold`（`<details>`，標題＋`aiReport.ts` 的 `sectionRefs` 股票小標籤，點開才看句子；主管「今日重點」放最前面預設打開；E2E 要先點開）。報告型別 `AiReport` 在 `types.ts`；`lib/aiReport.ts`：`validateReport(raw, symbols?)`（格式、日期、摘要 60 字、每段最多 5 點、每點 80 字、主管 3～5 點、禁用詞「買進／買入／賣出／目標價／加碼／減碼／buy／sell（sell-off 除外）／price target」、refs 必須在觀察清單）、`reportStale`（用 freshness 的 `missedWeekdays`）。`data.ts`：`loadAiIndex()` 讀 `public/ai/index.json`（`{dates}` 新到舊，最多 30 份）；`loadAiReport(date?)`：有日期 → `reports/<日期>.json`，沒有 → 有正式報告讀 `latest.json`、沒有讀 `sample-report.json`（畫面標「範例報告」）；失敗回傳 null → 大家「休假中」。HUD 有日期下拉選單看歷史報告。SW 對 `/ai/` 網路優先（快取版本 v3）。E2E `e2e/office.spec.ts`（main 上已有每天的正式報告：依賴範例內容的測試要先 `useSample(page)` 把 index.json 模擬成空的）。
- AI 每日報告（第二階段）：**Claude Code 排程任務**（使用者自己建立，台灣週二～週六 08:30）照 `docs/daily-report-task.md` 做：`npm run data:pull` → `npm run ai:context`（`scripts/ai-context.ts`＋`lib/aiContext.ts` 的 `buildContext`：用篩選器／通知同一套規則算危險與偏多訊號、關注股狀態、基本面排行、漲跌家數、市場狀態、新聞；只有公開資料）→ AI 寫報告 → `npm run ai:publish -- 檔案`（`scripts/publish-report.ts`：`checkDailyReport` 檢查（sample 必須 false、dataDate 不晚於報告日、資料過期必須寫 staleNote）通過才寫 `reports/<日期>.json`、`latest.json`、`index.json`，`addToIndex` 超過 30 份刪舊檔）→ `npm run check:report`（`scripts/check-report.ts`：範例、索引、每份報告、latest 一致、沒有殘留檔）→ 直接推 main。CI：`ci.yml` paths-ignore `public/ai/**` 並跑 check:report；`check-report.yml` 只在 `public/ai/**` 改變時跑檢查。檢查通過後 `scripts/notify-ai.ts`（`lib/aiDiscord.ts` 的 `buildAiMessage`／`shouldSendAi`：和 `git show HEAD~1:public/ai/latest.json` 比日期，新的一天才送；範例或主管休假不送）送「🏢 AI 主管今日重點」到 Discord（checkout `fetch-depth: 2`）。`scripts/discord.ts` 是兩個通知共用的 `postDiscord`／`checkWebhookUrl`。新聞：`scripts/news.ts`（`fetchNews`，從 notify.ts 搬出）、`scripts/save-news.ts` 在 update-data.yml 把 `news.json`（`NewsFile`：generatedAt＋market／watch／earnings，只有標題與連結）存到 data 分支；notify.ts 用 `loadOrFetchNews`（3 小時內的 news.json 直接用）。共用小工具 `scripts/ai-lib.ts`。npm 腳本用 vitest 附帶的 `vite-node`
- AI 週報：`lib/aiWeekly.ts`（`AiWeekly`：week＝週一、basedOn、summary、points 3～6、sections ≤4；`validateWeekly` 用 aiReport.ts 共用的 `makeCheckers`；`checkWeeklyReport` 正式週報 basedOn 要在 week～下週一；`previousWeek`、`addWeek` 保留 12 週、`weekRange`）。週一的排程任務照任務說明第 5 節：`npm run ai:week-context`（`scripts/ai-week-context.ts` 讀上週二～這週一的每日報告）→ AI 寫 → `npm run ai:publish-weekly`（`public/ai/weekly/<週一>.json`＋`weekly/index.json`）；check-report 也檢查週報。`public/ai/weekly/index.json` 一開始就是 `{weeks:[]}`（沒有這個檔每次打開首頁都會有 404 錯誤）。前端 `data.ts` 的 `loadAiWeekly`（沒有正式週報用 `sample-weekly.json`）、`OfficePage` 主管重點下面的 `.office-weekly` 卡片、`components/office/WeeklyPanel.tsx`（沿用 ReportPanel 的 `Items`）
- **簡報模式**（上台 demo 用，使用者：「我介紹起來沒那麼厲害」）：`lib/tour.ts`（`TOUR_STEPS` 11 步 `{href, selector?, title, text}`，中文原文、顯示時才 `t()`，`tour.test.ts` 檢查每步都有英文、講稿 ≤ 70 字；`tourKey` ←→／PageUp／PageDown／Home／End／Esc（不接 Enter／空白：焦點在按鈕上會跳兩步）；`applyTourAction`；`isDemoUrl` 網址 `?demo` 直接開始；`startTour()` 送 `TOUR_EVENT`）＋`components/DemoTour.tsx`（App 層 lazy 載入、跨頁存在；每步設 `location.hash`、每 150ms 找 selector，找到後等 300ms 再捲動（App 換頁會先捲回最上面），聚光燈＝`.tour-spot` 大陰影、`pointer-events: none`；第一步與最後一步是置中封面）。入口：辦公室 `.office-hud-bottom` 的「簡報模式」、頁尾。**改了步驟裡的 selector 所在的元件（`.office-scene`、`.office-brief`、`.regime-bar`、`.market-row`、`.chart-wrap`、`.screener > .card:first-child`、`.summary-grid`、`.alloc-guide-bar`、`.health-timeline`）要同步改 tour.ts**；E2E `e2e/tour.spec.ts`
- 市場總覽（`#/market`）：`pages/MarketPage.tsx`＋`lib/market.ts`（`periodChange`／`breadth`／`topMovers`／`categoryStats`／`heatIntensity`）；只用 index.json（含 spark 算 30 天漲跌），**首頁不可下載個股檔案**（E2E 檢查）
- 價格提醒：`lib/alerts.ts`（條件、`evaluateAlert`、`alertState`、`acknowledge`）、`lib/alertsStore.ts`（`useSyncExternalStore` 共用狀態、`useAlertQuotes`：只有 RSI 提醒時才載入 screener.json）、`components/AlertsPanel.tsx`（lazy，桌機右側／手機底部滑出）、`components/AlertBanner.tsx`；App 統一計算 triggered
- 篩選器：`lib/screener.ts`（條件型別、`evaluateCondition`、`runScreen`、`sanitizeConditions`、內建範例組合；均線交叉 `maCrossUp/Down` 用 `ma`＋`ma2`、成交量 `volSpike` 用 screener.json 的 `volume`，平均不含最新一根）、`pages/ScreenerPage.tsx`、`components/screener/`
- 每日 Discord 通知：`config/notify.json`（公開檔案，只放關注清單與條件、不放持股：`benchmarks`、`exclude`（使用者不想看 0050）、`topMovers`、`watch`、`bigMovePct`、`near52wPct`、`priceAlerts`（穿越才通知）、`fundamental`（`new52w`、`yieldAbove`、`peBelow`、`exDividendDays`、`corporate`；null＝關）、`danger`／`rules` 規則＝篩選器條件格式）→ `scripts/notify.ts`（Actions 用 `npx vite-node` 執行）＋`lib/notify.ts` 純函式（`sanitizeNotifyConfig`、`evaluateSignals` 依股票合併並和昨天比較標 🆕、`findAlerts` 特別注意、`stockLine` 用 signals.ts 的狀態、`buildMessages` 產生 Discord embed：第 1 則 🚨 特別注意（有大事才有）、第 2 則 📊 市場 → 📰 重大財經新聞 → 👀 關注 → 🔎 關注股票新聞 → 📅 財報 → 💎 基本面 → ⚠️ 危險 → ✅ 偏多（0 檔不列），超過 6000 字拆則）；新聞與財報 `buildNewsEmbeds()`（`NewsBundle` 每部分可為 null＝略過；去重；`safeTitle`／`safeUrl` 避免 Markdown 連結壞掉），`scripts/notify.ts` 的 `fetchNews()` 讀 GitHub Secret `FINNHUB_API_KEY`（兩個 workflow 都有帶），每部分各自 try/catch。使用者要的是「精簡卡片＋危險股票也要列出」。紀錄存 `public/data/notify-state.json`（用 `dataKeyOf()`＝各幣別的最新日期判斷同一份資料只通知一次，不能只看單一最新日期：台股盤中資料曾讓隔天通知被誤判成已送；`NOTIFY_FORCE=1` 強制，手動執行「更新股價資料」時自動帶入；`NOTIFY_STRICT=1` 失敗時結束碼 1）；`.github/workflows/notify-test.yml`「測試 Discord 通知」只下載 data 分支＋強制送出；Webhook 在 GitHub Secret `DISCORD_WEBHOOK_URL`（已設定）；範例資料不通知。**💎 基本面**：`fundamentalEvents`（創 52 週新高／新低＝`high52w > high52wPrev`（不含最新一根的一年高低）且該檔資料比上次新、殖利率 ≥ 門檻／本益比 ≤ 門檻（ETF 跳過，Yahoo 的 ETF 本益比不可靠）只在第一次越過時送（`notify-state.fund` 記上次名單）、即將除息＝資料日期後 N 天內的 `exDividendDate`、剛除息／分割＝screener 的 `lastDividend`／`lastSplit` 在上次到這次資料日期之間）＋`fundamentalLines`。篩選器新增事件型條件 `priceCrossUpMa`／`priceCrossDownMa`、`rsiDrop`
- 訊號回測：`lib/signalStats.ts`（`windowAt` 每天只給 `evaluateCondition` 最近 30 根＝和 screener.json 相同、`signalDays` 只算第一天出現、`forwardReturn` 從**隔天收盤**算 5／20 天、基準＝同一批股票每一天、`statVerdict` 20 天平均差 > 1 個百分點才算有差、< 30 次「樣本太少」；只回測日線，週月線與基本面規則列在 `skipped`）→ `scripts/signal-stats.ts`（update-data.yml 在通知前執行，約 2 秒，略過 notify.json 的 exclude；規則＝notify 的 danger／rules＋`BUILTIN_PRESETS`（同名以通知為準））寫 `signal-stats.json`。前端 `components/screener/SignalStatsCard.tsx`（篩選器頁最下方 `<details>`，展開才 `loadSignalStats`；`data.ts` 只 import 型別，避免把篩選器程式帶進首頁）；Discord `notify.ts` 的 `statLines` 附在危險／偏多卡片最後；AI 素材 `tech.ruleHistory`。2026-11 結果：危險訊號之後 20 天大多和平常差不多，死亡交叉、跌破布林下軌反而比平常好（均值回歸）；超賣反彈比平常好
- 賣出（使用者：「我賣出了但是這裡根本沒選項」）：`lib/sell.ts`（`sellHolding` 持股模式扣股數、賣完移除，回傳 `RealizedTrade`（pnl＝股數×（成交價−平均成本）−手續費，原幣）；`SellInput.costTotal` 選填＝這次賣出的總成本（券商用先進先出時填對帳單的投資成本；使用者實際對帳發現差異來自平均成本法 vs 券商 FIFO＋賣出手續費），剩下股數的平均成本＝（總成本−這次成本）÷剩下股數；`sellPreview` 收入／成本／損益／%（表單用和券商「已實現」頁相同的三格）；`sanitizeRealized`（最多 500 筆、新的在前）、`realizedSummary`（台股用最新匯率換美元））＋`components/portfolio/SellForm.tsx`（兩種模式共用，股數預設全部、成交價預設現價、即時顯示損益、開啟時捲到表單）＋`RealizedCard.tsx`（持股模式才顯示，可刪除記錯的紀錄、不會加回股數）。HoldingsTable 的 `onSell`（範例持股不顯示）；交易紀錄模式按賣出＝新增一筆 sell 交易
- 投資組合：`lib/portfolio.ts`（`computePortfolio`、`toUsd`、`stopStatus`、`sanitizeHoldings`、`parseImport`／`buildExport`、`sampleHoldings`）、`lib/portfolioStore.ts`（讀 localStorage，分析頁共用）、`pages/PortfolioPage.tsx`、`components/portfolio/`
- 多語系（加碼 C-2）：`lib/i18n.ts`（`t(中文原文, [參數])` 依 `{0}{1}` 代入、`getLang`／`setLang`／`useLang`、`locale()` 給數字與圖表日期格式）、`lib/i18n-en.ts` 英文對照表（key = 中文原文，查不到就顯示中文）。**模組最上層的常數不能呼叫 t()**（載入時就決定了），要在顯示的地方 `t(常數)`；`i18n.test.ts` 會檢查所有 `t("…")`、條件名稱、分類名稱都有英文。App 用 `key={lang}` 讓切換語言時整個畫面重建；`data.ts` 的 `localizeName` 在英文模式把 `name` 換成設定檔的 `nameEn`。E2E 固定 `locale: "zh-TW"`，英文版在 `e2e/i18n.spec.ts`（用英文瀏覽器打開每一頁、確認沒有中文殘留）。少數依語言不同的格式直接判斷 `getLang()`：市值單位（兆億／T B）、K 線週期按鈕（日週月／D W M）、漲跌色按鈕（漲跌／▲▼）
- 交易紀錄（加碼 C）：`lib/transactions.ts`（`buildLedger` 移動平均成本法、`positionsToHoldings`、`xirr` 牛頓＋二分、`positionStats`、`totals` 台股每筆依當天 `fxAt` 匯率換美元、`sanitizeTransactions`、`sampleTransactions`）、`components/portfolio/TransactionsPanel.tsx`／`TransactionForm.tsx`；`portfolioStore.loadHoldings()` 依 `portfolio:mode` 回傳交易計算出的持股（分析頁共用），交易模式下 `portfolio:holdings` 只當「類型／停利停損」設定用（HoldingForm `metaOnly`）
- **未來一年預期**（使用者：「機器人的地方也要有未來預期報酬、預期夏普值」）：`lib/outlook.ts`（`outlook(μ, σ, rf)`：夏普值、90% 範圍（對數常態 N(ln(1+μ)−σ²/2, σ²)，和目標試算同公式）、一年賠錢機率 `normCdf`）＋`components/allocation/OutlookCard.tsx`（放在「建議」步驟權重比較上面、不收起來；列：我的組合（現在）／Black–Litterman 建議／市值權重（`ref` 參考列，不參加「夏普值最高」的結論：均衡假設＋前視偏誤）；一定顯示「這是假設不是保證」）。績效報告的基準也算夏普值
- **核心／衛星／現金**（使用者的架構：衛星自己操盤＋核心照目標比例＋現金避險；使用者：「幫我看好核心的比例，衛星和現金我自己操盤」）：`lib/buckets.ts`（`bucketValues` 核心＝type core、衛星＝type short、現金＝避險現金；`bucketMix`；`bucketSync` 投資組合 `shortCapPct`＝衛星÷（核心＋衛星）；`splitEtf` 依 quoteType 分 ETF／個股／不知道；`coreTarget` 再平衡用的目標：衛星持有且沒有核心部位的股票拿掉、其他按比例調成 100%（否則衛星的 NVDA 會被當 0 股一直叫使用者買））＋`lib/bucketStore.ts`（避險現金 `allocation:bucketCash` 台幣，**和再平衡的 `cashUsd`（等著投入核心的錢）分開**，再平衡不會花掉它；`loadBucketCashTwd` 第一次讀時把第一版寫在再平衡 cashUsd 的錢搬過來並把再平衡的 cashUsd／同步來的 cashTargetPct 歸零）＋`components/allocation/BucketCard.tsx`（配置分頁最上面、index 讀到才顯示；**只有衛星超過上限是警告**，核心與現金只顯示和參考值差多少；現金輸入框一直顯示；目標收在「調整目標比例」，存時同步 `portfolio:settings` 的短線上限）。RebalanceView 用 `coreTarget` 後的目標，提示被排除的衛星股票並有一鍵「從目標拿掉」按鈕（`onSaveTarget`，使用者覺得回配置頁重存步驟太多）；建議「新買」（核心 0 股）的股票在建議交易下方有「拿掉 X」按鈕（`dropFromTarget`；使用者的衛星股票可能沒標成短線或已賣掉，`coreTarget` 抓不到）。AllocSettings 加 `etfOnly`：AllocationPage 先用 `allTickers` 讀價格，再排除個股得到 `tickers`（不知道類型的保留、剩不到 2 檔不排除）
- **配置頁「一步一步」導覽**（預設；`allocation:mode` = guide｜all）：`lib/allocGuide.ts`（`GUIDE_STEPS` 7 步：問卷／資產／建議／對照／壓測／回測／完成；只有問卷必填，`canGoTo`／`clampStep`／`initialStep` 問卷做過直接從「建議」開始）。AllocationPage 把畫面拆成 `quizView`／`assetsView`／`recommendView`／`compareView`／`stressView`／`backtestView`／`targetView`，兩種模式共用同一批區塊；導覽模式 StressTestCard／WalkForwardCard 傳 `defaultOpen` 直接展開。E2E：`e2e/alloc-guide.spec.ts`；`allocation.spec.ts` 用 beforeEach 切成「全部顯示」
- 資產配置（`#/allocation`，從 managemoney. 儲存庫的 Flask「智能理財機器人」搬過來，全部在瀏覽器算；入口在投資組合頁「🧭 資產配置」，`navActive` 亮「組合」）：`lib/riskProfile.ts`（KYC 5 題計分 0–2 保守／3–4 穩健／5 激進、`analyzeBehavior` 關鍵字判斷心態（害怕類 → 降成保守）、`PROFILE_LAMBDA` 10／5／2）、`lib/linalg.ts`（反矩陣、Jacobi 特徵值，不加套件）、`lib/robo.ts`（`alignCloses`＝pandas concat→ffill→dropna、`estimate` 年化報酬與樣本共變異數、`MARKET_CAP`（2023 年底，和原版一致）＋`capFor`（加入的個股用基本面市值、ETF 由使用者填）、`blackLitterman`（Π=δΣw_mkt、Ω=(1−c)/c·τPΣPᵀ、δ 2.5、τ 0.05、絕對觀點 Q 要扣 rf）、`meanVarianceOpt`（投影梯度，步長用最大特徵值，和原版同步驟）、`efficientFrontier`（λ 10^2.3→10^-0.7 共 25 點、暖啟動）、`summarize`、`runAllocation`、`allocationInsights`）、`lib/allocationStore.ts`（localStorage 讀回來的 sanitize）、`pages/AllocationPage.tsx`＋`components/allocation/`（RiskForm、ViewsEditor、WeightsBars（市值 s1／MVO s2／BL s3）、AllocFrontier（標籤自動避開重疊；`.alloc-frontier` 限寬 760px，否則 viewBox 放大字會很大）、TargetEditor）。價格用各檔日線（台股用 `convertToUsd` 換美元），估計期近 3／5 年，無風險利率用 index.json 的 riskFree（沒有就 2%）。**和 Python 比對**：`scripts/robo_reference.py <managemoney./api/index.py>` 把 Flask／plotly／yfinance 換成空殼、直接載入原本的程式，用 data 分支最近 500 天價格產生 `src/lib/__fixtures__/robo-reference.json`；`robo.test.ts` 比對估計 1e-12、BL 1e-9（Ω 原版只輸出 6 位小數）、權重 1e-4、前緣 1e-6；`riskProfile.test.ts` 比對 analyze_nlp。蒙地卡羅、rebalance_plan、交易日誌的基準也已產生（第二、三階段用）
- 再平衡（`#/allocation/rebalance`，資產配置頁的第二個分頁；route.symbol = "rebalance"）：`lib/rebalance.ts`（只算**核心**持股，短線不納入；台股用最新匯率換美元；`tradeFee`：美股 ETF 每筆 3 美元、個股 0.08%、台股 0.1425%×折扣（最低 1 元台幣）＋賣出交易稅 ETF 0.1%／個股 0.3%；`bandOf`／`driftStatus`：絕對 ±5 個百分點或相對 ±25% 任一超過＝偏離、±10＝緊急；`planRebalance`：① 新資金（每月投入＋累積現金）從最低於目標的開始補滿（整股捨去、手續費也從現金付）② 完整模式才在「還有超出區間」時賣出：超出區間的超配先賣回目標，錢不夠再從其他超配的賣（超配最多的先），再買回超出區間的低配 ③ 單筆手續費 > 金額 0.5% 不交易（skipped reason fee，累積到下次）④ `mergeTrades` 同一檔合併；有交易到的資產不列 skipped；`portfolioStats`（現金視為無風險）、`adviseRebalance`（手續費佔總資產 > 0.1% 且波動降低 < 0.25 個百分點 → skip；緊急一定 go）、`nextCheckDate`（每月／每季，月底不跳月）、`sanitizeRebalanceSettings`／`sanitizeHistory`、`applyTradesToHoldings`（平均成本含手續費）／`tradesToTransactions`（原幣）、`currentDrift`、`legacyRebalancePlan`（原本 Python 的方案 A／B，和 fixture 比對；畫面上用方案 A 的筆數與手續費做對照））、`lib/rebalanceBacktest.ts`（`runBacktest`／`compareStrategies`：每月／每季／門檻（每月檢查）／只用新資金，四種的新資金都用同一個「買最低於目標」規則、差別只在何時賣；日曆型把區間設 0 強制調回目標；時間加權報酬、波動、最大回撤、交易次數、手續費、平均最大偏離；`bestValue`：年化差 0.3 個百分點內選交易最少的）。元件 `components/allocation/RebalanceView.tsx`（緊急紅色提醒 `.reb-alert`、偏離表、建議交易、成本效益、「我已照這個建議下單」→ 紀錄＋剩下的現金存成 cashUsd，可勾選寫回持股／交易紀錄（範例持股不行））、`RebalanceSettingsForm`、`HistoryCard`、`BacktestCard`（展開才算）、`useUsdPrices`（配置與再平衡共用的價格讀取）、`RebalanceAlert`（投資組合頁：非範例持股且超過緊急門檻才出現）。買賣標籤不用紅綠（避免和漲跌色混淆）
- **再平衡政策升級（課程「再平衡規則」框架：什麼時候檢查 × 什麼條件觸發 × 觸發後交易到哪裡）**：settings 新增 `rule`（hybrid 混合式＝定期檢查越界才交易（預設）／threshold 門檻式＝隨時檢查／calendar 日曆式＝到檢查日調回目標、`band` 視為 0）、`destination`（target／edge＝容忍帶邊緣×0.9 留餘裕（整股捨去後才不會又越線）／partial＝補 `partialPct`% 差距；只用在完整再平衡的越界資產，新資金一律補到目標）、`cashTargetPct`（其他資產目標 ×（1−現金目標））、`spreadBpsEtf`／`spreadBpsStock`（價差＋滑價）、`impactCoef`（平方根衝擊 k×日波動×√(金額÷日均成交金額)×金額）。`tradeCost` 回傳 fee／spread／impact；`planRebalance(…, existingCashUsd)` 權重分母含累積現金（現金也是資產）、回傳 cashBefore／cashAfter、targets、buysUsd／sellsUsd、`turnoverOneWay`＝（買＋賣）÷2÷總值、`turnoverTwoWay`、`totalCost`、`costBps`；最低交易規則用全部成本；`currentDrift(…, cashUsd)`；`bandRange`；`liquidityStats`（近 20 天日波動與日均成交金額，成交量 0 略過；`useUsdPrices` 的 `stats`）；紀錄的 trade 可填 `fillPriceUsd`，`realizedSlippage` 算實際 vs 模型 bps（之後資料夠才訓練成本模型，ML 不能沒資料硬做）。`rebalance.test.ts` 用課程例子（60/40、股票 +25%：賣 6,000、單邊 5.22%、雙邊 10.43%、10 bps → 1.04 bps；65.22% 在 ±5 個百分點越線、±10% 相對不越線）驗證。回測 `SPECS` 9 種（日曆每月／每季、混合×3 目的地、門檻（每天檢查）×3、只用新資金），新增 costs／turnover／emergencyDays，`bestValue` 依全部成本。畫面：`PolicyCard`「我的再平衡政策」、偏離表加現金列與合計、區間顯示範圍、計畫表加「價差＋衝擊」與週轉率／bps、混合式未到檢查日提醒、HistoryCard 填實際成交價
- 目標試算（`#/allocation/goal`）：`lib/goal.ts`（`monteCarloGoal`：和原本 monte_carlo_goal 同公式，月對數報酬 N((ln(1+μ)−σ²/2)/12, σ²/12)、5,000 次、FV 對每月投入線性 → 反推 50／75／90% 所需月投入；亂數 `rng`（mulberry32）＋`normals`（Box–Muller）固定種子 7；`percentile` 同 numpy 線性內插；`assumptions` 目標配置的 BL 後驗／市場均衡／歷史三種 μ、σ）。`goal.test.ts`：σ = 0 和 Python 精確一致（1e-9），一般情況機率差 < 2 個百分點、所需月投入與百分位終值差 < 3%（實際 0.46 個百分點、0.1～0.5%）。元件 `GoalView`（起始金額預設＝核心持股市值換台幣、每月投入預設＝再平衡頁設定、手續費預設＝美股 ETF 一筆×匯率）、`GoalChart`（10～90 百分位帶＋中位數＋本金虛線＋目標線，十字線讀數；`fmtTwdShort` 中文萬／億、英文 K／M）
- **資料正確性與偏誤（課程「公司行動」「四大偏誤」）**：
  - 公司行動：Python `indicators.corporate_events` → 個股檔 `events`（splits／dividends）；`data_io.recent_splits` → index.json 的 `splits`（近 3 年）；`fetch_data` 另存 `public/data/long/<代號>.json`（約 10 年收盤 `{time,close}`）；基本面加 `totalAssets`（ETF 規模）。前端 `lib/corporateActions.ts`：`priceOnlyCloses`（從還原價格推回不含息的價格，交易日誌比 VOO 用）、`splitsToReview`／`applySplit`（持股模式提醒，`portfolio:splitsHandled` 記已處理）、`adjustForSplits`（交易紀錄模式只在計算時調整，存的紀錄不變；PortfolioPage、TransactionsPanel、`portfolioStore.loadHoldings(splits)`、分析／再平衡／目標試算／交易日誌都要傳 `splitsOf(index)`）、`staleTickers`（同幣別落後 > 7 平日 → 可能下市，保留最後價格）。`components/portfolio/CorporateActionsNotice.tsx`；投資組合頁有報酬口徑說明
  - 偏誤：`lib/biases.ts`（`BIAS_CHECKS` 四個功能 × 四項，文字用 t() 顯示，`biases.test.ts` 檢查英文）＋`components/BiasChecklist.tsx`；`lib/outOfSample.ts`（`perfMetrics`＝Python `perf_metrics`、`buyHoldReturns`、`outOfSample` 前 60% 訓練／後 40% 測試，`oosVerdict` 把表格變成一句結論（規則同 `wfAdvice`：BL／MVO／等權重取樣本外夏普最高、差 < 0.1 選等權重、市值權重不列入；點名樣本內→外掉最多的方法），fixture 的 `perf` 由 `robo_reference.py` 產生）＋`components/allocation/OosCard.tsx`（展開才算；圖：`OosDumbbell`「練習 vs 考試」並排長條（淡＝樣本內、實＝樣本外年化；原本的啞鈴圖使用者看不懂）＋`testCum` 累積報酬線圖，表格收在「看詳細數字」）；`signalStats.ts` 加 `welch`、`normCdf`、`benjaminiHochberg`，規則有 `test {t,p,pAdj,significant}`、檔案有 `tested`
  - 滾動回測（老師要求「機器人算的要回測」）：`lib/walkForward.ts`（`walkForward`：每 63 天只用之前 windowDays 天估計 → `decide` 算四種權重與各自相信的預期報酬（BL 後驗／MVO 與等權重用歷史平均／市值用 Π）→ 買進持有到下一季、換倉扣 `costBps`×Σ|Δw| → 和之後 `horizonDays`（252）天實際比：`forecast` 的 predRet／realRet／retMae／retCorr／predVol／realVol／volMae；`assetRankCorr` 資產排名 Spearman；`wfConclusions` 由數字產生結論，最好的是市值權重時要加前視偏誤警告；`wfAdvice` 把回測變成建議：BL／MVO／等權重裡樣本外夏普最高的，和等權重差 < `WF_TIE_SHARPE`（0.1）就選等權重，市值權重不列入（前視偏誤））＋`components/allocation/WalkForwardCard.tsx`（使用者覺得「看完不知道要做什麼」→ 最上面是「結論與建議」三步：① 建議的配置＋一鍵存成目標配置（TargetSource 新增 `equal`）② 預期報酬的歷史誤差、連到目標試算 ③ 預測波動與回測最大跌幅；圖表與表格收在「看詳細數字」；展開才讀 10 年資料並計算，估計窗 3／5 年；放在配置結果的白話重點下面）。2026-12 結果：報酬誤差 17～66 個百分點、MVO 預測與實際負相關；波動誤差 2～7 個百分點
  - **資產配置和我的投資組合聯動**（使用者：「在投資組合裡卻沒有和我的組合聯動，只叫我買什麼賣什麼」）：`lib/myPortfolio.ts`（`heldWeights` 持股→權重：有核心持股只算核心（和再平衡一致），台股用最新匯率換美元、同代號合併、沒報價列 missing；`alignToUniverse` 清單外持股拿掉再調成 100%、回報 outside／outsideWeight；`biggestGaps` 差 ≥ 1 個百分點的前 3 名）。AllocSettings 加 `universe`（auto＝有自己的持股就用持股、否則原本 10 檔／default／holdings；範例持股不算）；AllocationPage 用 `loadHoldings(splitsOf(index))`，權重比較第一條是「我的組合」（`--s4`）、效率前緣加「我的組合」點、配置摘要加一列（預期報酬用 BL 後驗，和 BL 同一套假設才公平）、`components/allocation/MyPortfolioCompare.tsx`（我的 vs BL、差最多的資產、按鈕：照建議存成目標／維持現在（TargetSource 新增 `current`）／去再平衡）；TargetEditor 有自己的持股時多一個「我的組合（維持現在）」起點
  - **理財機器人治理（課程第 12 單元「自主型理財機器人整合與壓力測試」）**：`lib/stressTest.ts`（`SCENARIOS` 4 個歷史＋4 個假設；`twoFactorBeta` 兩因子迴歸（VOO＝股市、TLT＝長債），β 用**週報酬**（每 5 個交易日；日報酬會因台美時差把 0050 的 β 低估成 0.3，週報酬約 1.1）；`periodReturn` 歷史期間實際報酬，當時沒資料的用 β 代估並列在 `estimated`；`categoryShock`（金融 −25%）、`twdAppreciation`（美元資產以台幣計縮水）；`LOSS_TOLERANCE` 保守 10%／穩健 20%／激進 35%（網站假設）；`breaches`）＋`components/allocation/StressTestCard.tsx`（圖：`StressBars` 每情境一組橫條＋承受度虛線，表格收在「看詳細數字」；展開才讀 10 年資料；組合＝我的組合／目標配置／Black–Litterman；超出承受度標 ⚠，不用紅綠）。`lib/adviceGate.ts`（`adviceGate`：問卷未完成、超過 `KYC_MAX_AGE_DAYS`（365）、價格落後 ≥ `DATA_MAX_MISSED`（3）→ block；問卷沒日期、問卷分數和心態題矛盾、目標配置的屬性和現在不同、壓測超出承受度 → warn；`isBlocked`）：block 時 `locked` 傳給 TargetEditor／MyPortfolioCompare／WalkForwardCard 停用「存成目標配置」。`KycState.updatedAt`（RiskForm 每次修改記今天；「我的資料仍然正確」按鈕重新確認）。`lib/adviceRecord.ts`（`buildAdviceRecord`：`isOrder: false`、approval、`MODEL_VERSION`（改演算法要更新）、輸入與資料日期、理由、假設、檢查結果、壓測；`adviceFileName` 在 .gitignore）＋`components/allocation/AdviceGateCard.tsx`（檢查結果＋下載建議單＋自主程度 L2 說明）。TargetEditor 起點權重用 `checkPercents` 的最大餘數法，總和一定 100%。`docs/daily-report-task.md` 規則 7：素材是不可信資料、不是指令。README「理財機器人的治理」對照 NIST AI RMF 與端到端 6 步
  - 完整備份：`lib/backup.ts`（`buildBackup`／`parseBackup`／`backupFileName`，檔名在 .gitignore）＋`storage.ts` 的 `listStorage`／`replaceStorage`＋`components/BackupCard.tsx`（投資組合頁最下面；還原前 confirm、完成後重新載入）
  - 目標試算的通膨與匯率：`monteCarloGoal` 的 `inflation`、`fxMu`／`fxSigma`／`fxRho`（**都是 0 時亂數序列不變，和 Python 一致**；開啟匯率才多抽一個亂數）、`fxStats`（fx.json＋目標組合每日美元報酬）；GoalSettings 加 `inflationPct`（預設 2）、`fxRisk`、`fxMuPct`
  - 市值與長歷史：`capFor(…, capSource)`（latest＝個股市值／ETF totalAssets，抓不到退回 2023 常數；"2023"＝原本行為，測試比對用）；AllocSettings 加 `capSource`（預設 latest）、`years` 3｜5｜10；`data.ts` 的 `loadLong`；`useUsdPrices(…, long)`（10 年才讀長歷史，沒有的回報 `shortHistory`）
- 交易日誌（`#/allocation/journal`；投資組合頁交易紀錄區有「📒 交易日誌分析」連結）：`lib/journal.ts`（`analyzeJournal` 先進先出配對＝原本 analyze_journal，警告文字和 Python 逐字相同（畫面用 `localizeMsg` 拆參數翻譯）；`fromTransactions` 網站交易紀錄（股利略過）；`parseJournalCsv` 原本的 CSV 格式；`asOf`＝pandas asof；`journalStats` 勝率、平均獲利／虧損、獲利因子、持有天數、合計（可傳 toUsd：台股用賣出日匯率）、跑贏同期 VOO 比例）。和網站交易紀錄的「移動平均成本」已實現損益不同，畫面有說明
- 資料健康（`#/health`，頁尾連結，`navActive` 亮「市場」）：`lib/health.ts`（`sanitizeRuns`（只接受 GitHub Actions 網址）、`taipeiDate`、`dailyTimeline` 台灣日期分組、一天有一次成功就算成功、`none`＝沒執行、`healthSummary`（有執行的天裡成功比例、紀錄開始後沒執行的天數、連續成功、常失敗的股票、步驟失敗次數）、`tickerIssues`、`latestLag`、`latestVerdict`）＋`pages/HealthPage.tsx`；`data.ts` 的 `loadRuns`（沒有檔 → 空陣列）／`loadStatus`。狀態顏色不用紅綠（成功＝主色、部分失敗＝琥珀、失敗＝深灰實心），每格都有符號；自動修正的小問題收在 details；英文模式不顯示 Python 寫的中文原因
- 定期定額回測（`#/dca`，市場總覽入口卡片＋頁尾）：`lib/dca.ts`（`buyIndices` 每月指定日、假日延到下一交易日、延過下個扣款日就跳過；`dcaFee` 金額×費率、最低 minFee；`runDca` 用 long/<代號>.json 還原價、美股買進用當天 `fxAt` 匯率、市值每天換回台幣、`xirr`、`worstPct`／`worstDate` 帳面報酬最低、`maxDrawdownPct`、`lumpSumValue`、`fxApprox`；`commonStart`／`clampStart`／`defaultStart` 10 年前；`sanitizeDca`）＋`pages/DcaPage.tsx`＋`components/dca/DcaChart.tsx`（X 軸用日期（台美交易日不同）、線尾直接標代號、窄螢幕 ≤480px 換小畫布讓字變大）。預設比較 0050.TW 與 VOO
- **績效報告**（`#/report`，老師要求「這段時間報酬多少、alpha 多少、賺不賺」；入口在投資組合頁「📄 績效報告」，`navActive` 亮「組合」）：`lib/perfReport.ts`（`buildReport`：用交易紀錄＋每天收盤重建每天的帳戶市值（美元，台股依當天 `fx.json` 匯率）→ 賺賠＝期末−期初−買進＋賣出＋股利、時間加權報酬 TWR（每天（市值−當天投入）÷昨天市值−1 連乘）、XIRR、波動、夏普、最大回撤、同樣的錢同樣時間買基準、每檔貢獻、期間每筆賣出的已實現（`realizedBySale` 移動平均成本）；`alphaBeta` 用**週報酬**迴歸（台美時差，和壓力測試同理由），附 alpha 的 t 值，< 8 週不算；起始日自動調到第一筆交易或資料開始（`clampedStart`）；交易紀錄模式用 `priceOnlyCloses`（股利另記，避免重複），持股模式用還原價格並假設股數不變（`approx`）、`portfolio:realized` 另列；沒有自己的資料用 `sampleTransactions` 並標範例；`reportVerdicts` 白話結論、`reportMarkdown`／`reportFileName`（`performance-report-*.md` 在 .gitignore）；`periodRange` 本月／今年／3、6 個月／1、3 年／全部／自訂）＋`pages/ReportPage.tsx`（結論、6 張數字卡、累積報酬圖 `LabLineChart`、詳細表格；列印用 `@media print` 只印報告）。基準 VOO／0050.TW；日線只有約 5 年
- 組合分析：`lib/analytics.ts`（`convertToUsd`、`alignSeries`、`analyze`、`maxSharpe`、`buyAndHold`、`backtestStats`）、`pages/AnalysisPage.tsx`、`components/analysis/`
- 趨勢外推：`lib/trend.ts`（線性回歸、`nextTradingDays`、`backtestAccuracy`）。**`NYSE_HOLIDAYS` 寫死到 2027 年，每年要補下一年**

### 測試
- 單元測試：`src/lib/*.test.ts`（Vitest，`npm test`，只跑 src）。`selfcheck.test.ts` 讀真實 `public/data`：VOO 對自己 Beta／相關＝1、每檔日期遞增無週末（沒有資料時自動跳過）
- E2E：`e2e/*.spec.ts`（Playwright 1.63，`npm run test:e2e`，自動啟動 `vite preview`；desktop 專案跑沒標 `@mobile` 的、mobile 專案只跑 `@mobile`）
- Playwright 預設 `serviceWorkers: "block"`（SW 會繞過 page.route 的模擬）；只有 `pwa.spec.ts` 用 `test.use({ serviceWorkers: "allow" })` 測離線
- E2E 用 `trackErrors(page)` 收集錯誤，結尾 `expectNoErrors()`；測試不可依賴每天變動的價格數值，只檢查結構與邏輯
- ⚠️ Playwright 上傳檔案（`setInputFiles`）要用純英文路徑（例如 `mkdtempSync(join(tmpdir(), ...))`）；`testInfo.outputPath()` 的資料夾名稱含中文與「：」「→」，上傳會靜靜失敗

## 資料格式

- `public/data/<代號>.json`：`{symbol,name,currency,sample,lastDate,lastClose,changePct,daily,weekly,monthly,fundamentals?,events?}`（fundamentals 見 `types.ts` 的 `Fundamentals`），每個週期為欄位導向物件：`time,open,high,low,close,volume,ma10,ma20,ma50,ma200,rsi,macd,signal,hist,bbUpper,bbMiddle,bbLower`。日線保留最近 1260 筆（指標先用完整 10 年算再截斷），週／月線保留全部。
- `public/data/index.json`：`{generatedAt,sample,fx:{USDTWD},riskFree,categories:[...],tickers:[{symbol,name,currency,category,lastDate,lastClose,changePct,sample,spark:[最近 30 天收盤]}]}`（riskFree 為年化小數，抓不到沿用上次）
- `public/data/screener.json`：`{generatedAt,bars:30,tickers:[{symbol,name,currency,category,lastDate,lastClose,changePct,daily,weekly,monthly,fundamentals?:{pe,forwardPe,pb,dividendYield,high52w,low52w,high52wPrev,low52wPrev,exDividendDate,lastDividendValue,quoteType},lastDividend?:{date,amount},lastSplit?:{date,ratio},liveBase?:{close,sum10,sum20,sum50,sum200,sumSq20,avgGain,avgLoss,ema12,ema26,signal}}]}`（liveBase 由 `indicators.live_base()` 用完整歷史算、6 位小數，盤中預估用），每週期只有 time/close/volume/ma*/rsi/macd/signal/hist/bb* 的最近 30 筆
- `public/data/ml.json`／`ml-vol.json`：ML 實驗室結果（見 `lib/ml.ts` 的 `MlData`／`MlVolData`）
- `public/data/signal-stats.json`：`SignalStatsFile`（`lib/signalStats.ts`）：`{generatedAt,from,to,tickers,baseline:{h5,h20},rules:[{name,group:danger|bullish|preset,events,symbols,h5,h20,lastDate}],skipped}`，`h5`／`h20` = `{n,avg,win}`（%）
- `public/data/fx.json`：`{USDTWD:{time,close}}`；沒有時分析頁用最新匯率近似並提示
- `public/data/runs.json`：每次資料更新的紀錄（見上方「留痕」）；`long/<代號>.json`：約 10 年收盤 `{time,close}`（資產配置、定期定額用）

### localStorage key（都有 `stockdash:` 前綴）
- 投資組合：`portfolio:realized`（持股模式的已實現損益 `RealizedTrade[]`）、`portfolio:holdings`、`portfolio:settings`、`portfolio:isSample`（沒有 holdings key 時顯示範例持股）、`portfolio:mode`（holdings｜transactions）、`portfolio:transactions`（`[{id,date,symbol,type:buy|sell|dividend,shares,price,fee,amount}]`）
- 篩選器：`screener:current`（目前條件＋AND/OR＋分類範圍 `category`）、`screener:presets`（我的組合）
- 分析：`analysis:period`、`analysis:source`
- 介面：`lang`（zh｜en）、`overlays`（含 ma10/20/50/200、bb、macd、rsi）、`showTrend`、`redUp`、`theme`、`watchlist:collapsed`、`market:period`
- 畫圖：`drawings:<代號>:<daily|weekly|monthly>`（`[{id,type:"hline",price}|{id,type:"trend",p1:{time,price},p2}]`，最多 50 條）
- 公司行動：`portfolio:splitsHandled`（代號 → 已處理的分割日期）
- 資產配置：`allocation:buckets`（{core, sat, cash} 百分比，總和 100）、`allocation:bucketCash`（避險現金，台幣）、`allocation:mode`（guide｜all 顯示方式）、`allocation:kyc`（{answers, texts, updatedAt}）、`allocation:views`（最多 3 個 BL 觀點）、`allocation:settings`（{extra 加入的資產, caps ETF 規模（十億美元）, years 3|5|10, capSource latest|2023, universe auto|default|holdings, etfOnly}）、`allocation:target`（{weights 代號→0～1, source bl|mvo|market|manual, profile, savedAt}）。**個人資料，只在 localStorage，不可寫進 repo 或送到伺服器**
- 目標試算：`allocation:goal`（GoalSettings：label、target、years、initial／monthly（null＝用持股／再平衡設定）、assumption bl|equilibrium|historical|manual、muPct、sigmaPct、feePerMonth、fxCostPct）；交易日誌：`allocation:journal`（匯入的 CSV 原文）
- 再平衡：`allocation:rebalance`（RebalanceSettings：mode、contribution＋幣別、cashUsd、absPct／relPct／overrides、emergencyPct、minTradeFeePct、costThresholdPct、minImprovePct、frequency、fees）、`allocation:history`（RebalanceRecord[]，最多 200 筆）
- 績效報告：`report:settings`（preset、start、end、bench）
- 定期定額：`dca:settings`（monthly、day、start、feePct、minFee）
- 價格提醒：`alerts:list`（`[{id,symbol,kind,value,repeat,createdAt,ackDate,disabled}]`）

## 視覺設計（改版後，使用者選定）

- 主色紫藍：按鈕底色 `--accent-strong`（#585bef）；文字／連結／選中狀態用 `--accent`（淺色 #585bef、深色 #818cf8）。2026-11 為了 Lighthouse 無障礙（小字對比 4.5:1）從 #6366f1 調深一點；`--text-3` 淺色 #6b6f7d、深色 #878b9b
- 深淺色兩套都要維護（`styles.css` 有三處：`:root`、`prefers-color-scheme: dark`、`[data-theme="dark"]`，後兩處內容相同，改一處要同步另一處）；中性灰不帶暖調
- 字體：蘋果裝置優先用系統字（San Francisco／蘋方），其他裝置英文與標題 Manrope、數字 Inter（`.num` 或 `var(--font-mono)`，等寬數字），用 `@fontsource-variable` 打包，不用 CDN；中文用系統字體
- **蘋果風質感**（使用者：「原本的配色就很好，但想要蘋果的高級感」，styles.css 最後的區塊）：顏色不變；卡片不畫框線（底色＋柔和陰影分層）、圓角 20px、粗體最多 700、卡片小標題 13px 淡色、報價大數字細字、按鈕與分段選擇是膠囊形、摘要數字用 `cqi` 跟著格子寬度縮放；辦公室頁（styles.css 最後）：場景標籤與 HUD 用毛玻璃（`backdrop-filter`）、主管重點與週報卡片無框線＋陰影、小標題淡色；主管重點是「眉標＋大標題＋細線分隔」；頁首按鈕無框、搜尋框是灰色膠囊、頁尾淡色小字；**iOS 設計語言**（第三輪）：深色主題純黑底＋`#1c1c1e`／`#2c2c2e` 分層卡片、選中狀態＝灰色軌道（`--fill`）上浮起的白色膠囊（`.segmented`、`.alloc-tabs`，紫色只留給主要按鈕）、字重整體 600、表單與小標籤無框灰底、桌機頁首黏在上方毛玻璃、手機底部導覽毛玻璃（頁首 z-index 25：彈出面板不能放在會建立層疊環境的容器裡，否則會被頁首蓋住）；所有彈出面板（`.sheet`：辦公室報告／週報、價格提醒）是 iOS 分組清單（面板底色＝頁面底色、裡面每塊用 `--row` 色的無框圓角列（`.report-fold`、`.alert-form`、`.alert-item`）、股票標籤淡灰底只有數字上色、手機面板上方拖曳條）。**標題、按鈕、連結不加裝飾 emoji**（⚠️ ✓ ✕ ★ ✅ ❌ 這類狀態符號可以）
- 均線顏色刻意避開紫色（MA10 黃、MA20 橘、MA50 天藍、MA200 粉），以免和主色混淆
- 密度中等：卡片圓角 20px、內距 16～18px、基準字級 14.5px；不要回到太擠（小字＋細線）或太空的設計
- 看盤頁：報價標頭 → K 線（MACD／RSI 預設收起來，`overlays.macd`／`overlays.rsi`）→「現在的狀態」卡片（`lib/signals.ts`）→ 未來 5 天波動預測 → 基本面 → 趨勢外推
- 手機：頁首分頁改成底部導覽列（`BottomNav`，z-index 要高於圖表），觀察清單是一排可滑動的卡片，工具列左右滑動不換行
- 頁首快速搜尋按 `/` 聚焦、Enter 跳到該股票

## 慣例

- 預設紅漲綠跌（台灣習慣），可切換；任何「漲／跌／偏多／偏空」的顏色都要跟著 `redUp` 設定。
- 台股 `currency: "TWD"`；任何跨幣別加總（市值、權重、報酬）前都要換成美元（最新值用 `fx.USDTWD`，歷史用 `fx.json`）。
- 年化：日報酬 × 252、波動 × √252；無風險利率是年化小數。
- 不加資料庫；唯一的後端是 Vercel 函式 `api/*`（只代查 Finnhub）。金鑰一律放環境變數：Vercel `FINNHUB_API_KEY`、GitHub Secrets `DISCORD_WEBHOOK_URL`、`FINNHUB_API_KEY`。新套件盡量少。
- 第三方腳本若需 CDN，版本要固定。

## 開發路線

- [x] 第一階段：資料管線、日週月 K 線、MA10/20/50/200、RSI(14)、MACD(12,26,9)、布林(20,2)
- [x] 第二階段 指標篩選器
- [x] 第三階段 投資組合
- [x] 第四階段 組合分析＋短期趨勢外推
- [x] 優化：README 截圖與徽章、E2E 測試進 CI、程式碼分割、資料過期提醒
- [x] 全站改版：紫藍主色、深淺色、K 線指標收合、白話狀態卡、手機底部導覽、快速搜尋
- [x] 市場總覽首頁、價格提醒
- [x] 加碼 A：多檔走勢比較、效率前緣圖、PWA（離線瀏覽）
- [x] 加碼 B：K 線畫圖工具、基本面資料
- [x] 加碼 C-1：交易紀錄制投資組合（已實現損益、股利、XIRR）
- [x] 加碼 C-2：英文版
- [x] 篩選器新條件（均線交叉、成交量）、每日篩選通知（Discord，使用者選的管道）
- [x] 今日總覽首頁（Finnhub 即時報價／新聞／財報）、Discord 加新聞、資料備援
- [x] ML 實驗室 ①② 波動度預測、漲跌方向實驗
- [x] ML 實驗室 ③ 市場狀態分群
- [x] 資料品質：自動修正小問題＋status.json；資料搬到 data 分支（main 不再每天變大）
- [x] AI 投研辦公室 第一階段（像素辦公室＋範例報告）、第二階段（每日報告的素材、發布、檢查工具與任務說明；排程由使用者在 Claude Code 建立）
- [x] README 辦公室動圖＋架構圖、辦公室氣氛跟著市場狀態、訊號回測（篩選器／Discord／AI 報告）
- [x] 人物偶爾說話、台灣時間天色、效能與無障礙（Lighthouse 手機 94／100／100／100、桌機全 100）、Discord AI 主管重點、AI 週報
- [x] 資產配置 第一階段（風險屬性問卷、Black–Litterman、MVO、效率前緣、目標配置；和原本 Python 版比對）；觀察清單加 TLT、VWO（51 檔）
- [x] 資產配置 第二階段：再平衡（核心持股、只用新資金／完整、國泰複委託手續費、容忍區間、成本控制、紀錄、四種方式回測、投資組合頁緊急提醒）
- [x] 再平衡政策升級：規則（日曆／混合／門檻）、目的地（目標／邊界／部分）、現金權重、價差與衝擊成本、週轉率、政策摘要、9 種政策回測、實際成交價紀錄
- [x] 資產配置 第三階段：蒙地卡羅目標試算、交易日誌分析（先進先出配對）；managemoney. 的功能已全部搬完（原本網址先保留，使用者之後決定要不要關）
- [x] 資料正確性：公司行動（分割、股利口徑、下市／併購）、四大偏誤（樣本外驗證、多重檢定校正、偏誤檢查表）、完整備份還原、目標試算通膨與匯率、最新市值與 10 年歷史
- [x] 資產配置滾動回測（機器人的預測 vs 實際）、和我的投資組合聯動、持股「賣出」與已實現損益、壓力測試＋建議前檢查＋可審查建議單（課程第 12 單元）
- [x] 資料健康頁（每次更新留痕 runs.json）、定期定額回測
- [x] 組合分析自我檢查（VOO 對自己 = 1）、資料品質防護；觀察清單擴充到 49 檔＋分類＋搜尋＋篩選器分類範圍

### 已知事實（不要當成 bug 重查）
- 手機版（≤860px）只有持股表的 `.table-scroll` 是 `overflow: visible`（`:has(.holdings-table)`，持股表要變卡片）；其他寬表格一律可左右滑動
- BRK-B 在 2026 年和 VOO 的日報酬幾乎不連動（近 1 年 Beta≈0.08、相關≈0.07；2022 年 0.76／0.81；5 年日報酬 Beta≈0.58）。已確認日期對齊與計算正確，是資料本身的結果

### 之後可做（使用者尚未決定）
- （目前沒有）

### 舊作業（reference/old_streamlit_app.py，尚未取得）要修正的點：全部完成
1. RSI 用 Wilder（ewm alpha=1/14） 2. 新增布林通道 3. 台股先換美元 4. 「AI 預測」→「短期趨勢外推」＋歷史準確度 5. 回測從起始日買進持有 6. 預設持倉改範例資料

## 常用指令

```bash
npm run dev            # 開發
npm test               # 單元測試
npm run build          # 打包
npm run test:e2e       # E2E（要先 build）
python scripts/test_indicators.py
python scripts/generate_sample_data.py   # 會覆蓋本機 public/data
npm run data:pull      # 下載 data 分支的真實資料
```
