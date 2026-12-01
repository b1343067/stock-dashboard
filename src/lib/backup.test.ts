import { describe, expect, it } from "vitest";
import { backupFileName, buildBackup, parseBackup } from "./backup";

describe("完整備份", () => {
  const raw = { "portfolio:holdings": '[{"symbol":"VOO","shares":1}]', theme: '"dark"', broken: "{oops" };
  const now = new Date("2026-12-01T03:00:00Z");
  it("備份 → 還原，內容一樣；壞掉的值略過", () => {
    const b = buildBackup(raw, now);
    expect(Object.keys(b.data)).toEqual(["portfolio:holdings", "theme"]);
    const r = parseBackup(JSON.stringify(b));
    expect("error" in r).toBe(false);
    if ("error" in r) return;
    expect(r.count).toBe(2);
    expect(JSON.parse(r.data["portfolio:holdings"])).toEqual([{ symbol: "VOO", shares: 1 }]);
    expect(r.data.theme).toBe('"dark"');
    expect(r.exportedAt).toBe("2026-12-01T03:00:00.000Z");
  });
  it("不是備份檔 → 錯誤訊息", () => {
    expect(parseBackup("not json")).toEqual({ error: "檔案不是 JSON 格式。" });
    expect("error" in parseBackup(JSON.stringify({ holdings: [] }))).toBe(true);
    expect("error" in parseBackup(JSON.stringify({ app: "stockdash", version: 99, data: {} }))).toBe(true);
  });
  it("奇怪的 key 略過", () => {
    const r = parseBackup(JSON.stringify({ app: "stockdash", version: 1, data: { "ok:key": 1, "bad key<script>": 2 } }));
    expect("error" in r ? null : Object.keys(r.data)).toEqual(["ok:key"]);
  });
  it("檔名", () => expect(backupFileName(new Date(2026, 11, 1))).toBe("stockdash-backup-2026-12-01.json"));
});
