// localStorage 小工具：讀寫都包在 try/catch 裡。
// 無痕模式或瀏覽器封鎖儲存空間時會丟錯，這時就用預設值，網頁照常運作。

import { useEffect, useState } from "react";

const PREFIX = "stockdash:";

export function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    const parsed = JSON.parse(raw) as T;
    // 如果預設值是物件，就和讀到的值合併（之後新增設定欄位時，舊的存檔也能用）
    if (isPlainObject(fallback) && isPlainObject(parsed)) return { ...fallback, ...parsed };
    return parsed;
  } catch {
    return fallback;
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function writeStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* 寫不進去就算了，不影響畫面 */
  }
}

/** 像 useState 一樣用，但會自動存到 localStorage */
export function useStoredState<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => readStorage(key, fallback));
  useEffect(() => {
    writeStorage(key, value);
  }, [key, value]);
  return [value, setValue] as const;
}

/** 列出這個網站存的所有資料（去掉前綴的 key → 原始 JSON 字串）；完整備份用 */
export function listStorage(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) out[k.slice(PREFIX.length)] = localStorage.getItem(k) ?? "";
    }
  } catch {
    /* 讀不到就當作沒有資料 */
  }
  return out;
}

/** 用備份整個取代這個網站的資料（備份裡沒有的 key 會刪掉）；成功回傳 true */
export function replaceStorage(data: Record<string, string>): boolean {
  try {
    for (const k of Object.keys(listStorage())) if (!(k in data)) localStorage.removeItem(PREFIX + k);
    for (const [k, v] of Object.entries(data)) localStorage.setItem(PREFIX + k, v);
    return true;
  } catch {
    return false;
  }
}
