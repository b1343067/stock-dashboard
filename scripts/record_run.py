"""
記錄這次資料更新的結果（留痕）
==============================
status.json 每次都會被覆蓋、data 分支也只留一個 commit，所以查不到「過去哪一天失敗過」。
這個腳本在每次更新的最後執行，把這次的摘要加到 public/data/runs.json 的最前面（最多保留 90 次），
網站的「資料健康」頁（#/health）就能看到每一次更新：什麼時候、誰觸發、成功幾檔、哪幾檔失敗、
哪幾檔有自動修正、各步驟（抓資料、ML、訊號回測、新聞、通知）的結果，以及 GitHub Actions 記錄的連結。

只記錄公開資訊（股票代號、日期、步驟結果），沒有任何金鑰或個人資料。

用法（GitHub Actions 會帶環境變數）：python scripts/record_run.py
"""

from __future__ import annotations

import os
import sys
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from data_io import DATA_DIR, INDEX_PATH, STATUS_PATH, read_json, write_json_atomic  # noqa: E402

RUNS_PATH = DATA_DIR / "runs.json"
# 每天最多更新 2～3 次（排程＋備援＋推程式碼），90 次約一個月以上；檔案大約 40 KB
KEEP_RUNS = 90
STEP_NAMES = ("fetch", "ml", "signalStats", "news", "notify")
STEP_VALUES = ("success", "failure", "skipped", "cancelled")


def latest_dates(index: dict | None) -> dict:
    """各幣別（USD／TWD）最新的資料日期：美股和台股收盤時間不同，要分開看。"""
    out: dict[str, str] = {}
    for t in (index or {}).get("tickers", []):
        cur, d = t.get("currency"), t.get("lastDate")
        if cur and d and d > out.get(cur, ""):
            out[cur] = d
    return out


def build_run(status: dict | None, index: dict | None, env: dict, now: datetime) -> dict:
    """
    把這次更新整理成一筆紀錄（純函式，方便測試）。
    env：GitHub Actions 傳進來的環境變數（觸發來源、各步驟結果、開始時間、執行編號）。
    抓資料這一步失敗時，status.json 還是上一次的，不能拿來當這次的結果。
    """
    steps = {}
    for name in STEP_NAMES:
        v = env.get(f"STEP_{name.upper()}", "")
        steps[name] = v if v in STEP_VALUES else "skipped"

    run: dict = {
        "at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": env.get("RUN_SOURCE") or "manual",
        "steps": steps,
    }
    started = env.get("RUN_STARTED", "")
    if started.isdigit():
        run["durationSec"] = max(0, int(now.timestamp()) - int(started))
    repo, run_id = env.get("GITHUB_REPOSITORY"), env.get("GITHUB_RUN_ID")
    if repo and run_id and run_id.isdigit():
        run["runUrl"] = f"https://github.com/{repo}/actions/runs/{run_id}"

    if steps["fetch"] != "success" or not status:
        # 全部失敗（或程式出錯）：網站繼續用前一次的資料
        run.update({"result": "failed", "total": 0, "ok": 0, "failed": [], "incomplete": [], "repaired": []})
        run["latest"] = latest_dates(index)
        return run

    summary = status.get("summary", {})
    tickers = status.get("tickers", {})
    failed = list(summary.get("failed", []))
    incomplete = list(summary.get("incomplete", []))
    run.update({
        # 有任何一檔失敗或最新一天空白 → partial（其他股票照常更新）
        "result": "ok" if not failed and not incomplete else "partial",
        "total": int(summary.get("total", len(tickers))),
        "ok": int(summary.get("ok", 0)),
        "failed": failed,
        "incomplete": incomplete,
        # 只記代號（詳細的修正內容在 status.json，只保留最新一次，避免檔案越來越大）
        "repaired": [s for s, r in tickers.items() if r.get("repaired")],
        "fx": summary.get("fx", "ok"),
        "riskFree": summary.get("riskFree", "ok"),
        "latest": latest_dates(index),
    })
    return run


def append_run(existing: dict | None, run: dict, keep: int = KEEP_RUNS) -> dict:
    """新的放最前面，只保留最近 keep 次；舊檔格式不對就從頭開始（不讓壞檔擋住記錄）。"""
    runs = existing.get("runs") if isinstance(existing, dict) else None
    if not isinstance(runs, list):
        runs = []
    runs = [r for r in runs if isinstance(r, dict)]
    return {"runs": [run, *runs][:keep]}


def main() -> int:
    # 沒有 index.json 代表 public/data 是空的（例如取回 data 分支失敗）：不記錄，避免後面把空資料推上去
    index = read_json(INDEX_PATH)
    if not index:
        print("public/data 沒有 index.json，不記錄這次更新")
        return 1
    run = build_run(read_json(STATUS_PATH), index, dict(os.environ), datetime.now(timezone.utc))
    write_json_atomic(RUNS_PATH, append_run(read_json(RUNS_PATH), run))
    print(f"已記錄這次更新：{run['result']}（成功 {run['ok']}／{run['total']} 檔，步驟 {run['steps']}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
