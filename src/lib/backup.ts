// 完整備份與還原（純函式，測試在 backup.test.ts）
//
// 為什麼？持股、交易紀錄、問卷、目標配置、再平衡紀錄、提醒、畫線……全部只存在這個瀏覽器（隱私），
// 換電腦或清除瀏覽資料就沒了。投資組合頁原本的「匯出」只有持股與交易，這裡一次備份全部。
// ⚠️ 備份檔只在使用者自己的電腦上產生與讀取，不會上傳到任何地方。

export const BACKUP_APP = "stockdash";
export const BACKUP_VERSION = 1;
/** 備份檔大小上限（localStorage 一般是 5MB） */
export const MAX_BACKUP_BYTES = 5_000_000;

export interface BackupFile {
  app: typeof BACKUP_APP;
  version: number;
  exportedAt: string;
  /** key（不含 stockdash: 前綴）→ 存的值（已解析的 JSON） */
  data: Record<string, unknown>;
}

/** 從 localStorage 的原始字串建立備份；解析不了的值略過（壞掉的資料不要帶到新電腦） */
export function buildBackup(raw: Record<string, string>, now: Date): BackupFile {
  const data: Record<string, unknown> = {};
  for (const k of Object.keys(raw).sort()) {
    try {
      data[k] = JSON.parse(raw[k]);
    } catch {
      /* 略過 */
    }
  }
  return { app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: now.toISOString(), data };
}

/** key 只能是一般的字元（避免奇怪的檔案寫進奇怪的 key） */
const KEY_RE = /^[\w.:\-^=]{1,120}$/;

/**
 * 讀備份檔：檢查格式，回傳要寫回 localStorage 的原始字串。
 * 錯誤訊息是中文原文（顯示時 t()）。各功能讀資料時本來就會再檢查一次（sanitize），這裡只擋明顯不對的檔案。
 */
export function parseBackup(text: string): { data: Record<string, string>; count: number; exportedAt: string } | { error: string } {
  if (text.length > MAX_BACKUP_BYTES) return { error: "檔案太大，不是這個網站的備份檔。" };
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    return { error: "檔案不是 JSON 格式。" };
  }
  const f = obj as Partial<BackupFile>;
  if (!f || typeof f !== "object" || f.app !== BACKUP_APP || typeof f.data !== "object" || f.data === null || Array.isArray(f.data))
    return { error: "這不是本網站的完整備份檔（投資組合的「匯出」檔請用投資組合頁的「匯入」）。" };
  if (typeof f.version !== "number" || f.version > BACKUP_VERSION) return { error: "備份檔的版本比網站新，請先更新網頁再試。" };
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(f.data)) {
    if (!KEY_RE.test(k) || v === undefined) continue;
    data[k] = JSON.stringify(v);
  }
  return { data, count: Object.keys(data).length, exportedAt: typeof f.exportedAt === "string" ? f.exportedAt : "" };
}

/** 備份檔名：stockdash-backup-YYYY-MM-DD.json */
export function backupFileName(now: Date): string {
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return `stockdash-backup-${d}.json`;
}
