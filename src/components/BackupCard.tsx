// 完整備份與還原（計算在 lib/backup.ts）：所有個人資料只存在這個瀏覽器，換電腦前用這裡備份
// 還原會整個取代目前的資料（先問過），完成後重新載入網頁，讓每個頁面重新讀取。

import { useRef, useState } from "react";
import FoldCard from "./FoldCard";
import Note from "./Note";
import { backupFileName, buildBackup, parseBackup } from "../lib/backup";
import { t } from "../lib/i18n";
import { listStorage, replaceStorage } from "../lib/storage";

export default function BackupCard() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);

  const download = () => {
    const now = new Date();
    const b = buildBackup(listStorage(), now);
    const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = backupFileName(now); // 檔名列在 .gitignore，不小心放進專案也不會被 commit
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg({ text: t("已下載備份（{0} 項設定與資料）。", [Object.keys(b.data).length]), error: false });
  };

  const restore = async (f: File) => {
    let text = "";
    try {
      text = await f.text();
    } catch {
      setMsg({ text: t("讀取檔案失敗。"), error: true });
      return;
    }
    const r = parseBackup(text);
    if ("error" in r) {
      setMsg({ text: t(r.error), error: true });
      return;
    }
    if (!window.confirm(t("要用這個備份（{0}，{1} 項）取代這個瀏覽器目前的所有資料嗎？目前的資料會被覆蓋。", [r.exportedAt.slice(0, 10) || "—", r.count]))) return;
    if (!replaceStorage(r.data)) {
      setMsg({ text: t("瀏覽器不允許寫入資料（可能是無痕模式），還原失敗。"), error: true });
      return;
    }
    window.location.reload();
  };

  return (
    // 不常用，平常收成一行（點開才看到按鈕）；有成功／錯誤訊息時自動打開，訊息才看得到
    <FoldCard className="backup-card" title={t("💾 完整備份與還原")} defaultOpen={msg !== null}>
      <p className="muted small">{t("你的資料只存在這個瀏覽器，換電腦前先下載備份。")}</p>
      <Note>{t("持股、交易紀錄、風險問卷、目標配置、再平衡紀錄、價格提醒、畫線、篩選條件與介面設定都只存在這個瀏覽器。換電腦或清除瀏覽資料前，先下載一份備份；在新的瀏覽器按「還原」選這個檔案就能全部搬過去。檔案只在你的電腦上，不會上傳。")}</Note>
      <div className="toolbar">
        <button type="button" className="btn-primary" onClick={download}>
          {t("下載完整備份")}
        </button>
        <button type="button" className="btn-ghost" onClick={() => fileRef.current?.click()}>
          {t("從備份還原")}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          aria-label={t("選擇備份檔")}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void restore(f);
            e.target.value = "";
          }}
        />
      </div>
      {msg && (
        <p className={msg.error ? "error" : "flash"} role="status">
          {msg.text}
        </p>
      )}
    </FoldCard>
  );
}
