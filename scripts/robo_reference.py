"""
產生「智能理財機器人」的比對基準：python scripts/robo_reference.py <managemoney./api/index.py 的路徑>

為什麼要這樣做？資產配置的計算從原本的 Python（managemoney. 儲存庫的 Flask 程式）改寫成 TypeScript，
要證明兩邊算出來一樣。這個腳本直接載入「原封不動的」api/index.py（只把 Flask、plotly、yfinance
換成空殼，因為這裡不需要網頁和抓資料），用 data 分支上的價格跑原本的函式，結果寫成
src/lib/__fixtures__/robo-reference.json，TS 的測試（robo.test.ts）拿同樣的輸入算一次來比對。

只有公開的價格資料與範例數字（範例持股、範例交易日誌），沒有任何個人資料。
需要先 npm run data:pull 下載資料。
"""
import importlib.util
import json
import sys
import types
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
OUT = ROOT / "src" / "lib" / "__fixtures__" / "robo-reference.json"
DAYS = 500  # 比對用最近 500 個交易日（測試資料不要太大）


def stub_modules():
    """api/index.py 一開頭會 import flask、plotly、yfinance：放空殼進去，原本的計算函式照樣可以用"""
    flask = types.ModuleType("flask")

    class Flask:
        def __init__(self, *a, **k):
            pass

        def route(self, *a, **k):
            return lambda f: f

    flask.Flask = Flask
    flask.request = None
    flask.render_template_string = lambda *a, **k: ""
    flask.Response = object
    plotly = types.ModuleType("plotly")
    go = types.ModuleType("plotly.graph_objects")
    plotly.graph_objects = go
    sys.modules.update({"flask": flask, "plotly": plotly, "plotly.graph_objects": go, "yfinance": types.ModuleType("yfinance")})


def load(path):
    stub_modules()
    spec = importlib.util.spec_from_file_location("robo", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    # 格式化函式改成回傳數字，rebalance_plan 的結果才能比對（原本回傳 "US$ 1,234" 這種字串）
    mod.usd = lambda x: float(x)
    mod.pct = lambda x, d=2: float(x)
    return mod


def lst(a):
    return [float(x) for x in np.asarray(a).ravel()]


def main():
    mod = load(sys.argv[1])
    tickers = mod.TICKERS
    series = {}
    for t in tickers:
        d = json.loads((DATA / f"{t}.json").read_text())["daily"]
        series[t] = pd.Series(d["close"], index=pd.to_datetime(d["time"]), dtype=float)
    # 和原本 get_mpt_data 一樣：合併 → 向前補值 → 去掉有缺的列
    price = pd.concat(series, axis=1).ffill().dropna().iloc[-DAYS:]
    rets = price.pct_change().dropna()
    ann_ret = (rets.mean() * 252).values
    ann_cov = (rets.cov() * 252).values

    cap = np.array([mod.MARKET_CAP.get(t, 1) for t in tickers], dtype=float)
    w_mkt = cap / cap.sum()
    view_sets = {
        "default": [dict(v) for v in mod.DEFAULT_VIEWS],
        "none": [],
        "absOnly": [{"on": True, "type": "abs", "a": "GLD", "b": "VOO", "q": 8.0, "c": 90}],
    }
    bl = {}
    for name, views in view_sets.items():
        pi, mu_bl, cov_bl, vt = mod.black_litterman(ann_cov, w_mkt, views, tickers)
        bl[name] = {
            "views": views, "pi": lst(pi), "muBl": lst(mu_bl), "covBl": lst(cov_bl),
            "omega": [float(v["omega"]) for v in vt if "omega" in v],
            "wBl": {str(lam): lst(mod.mean_variance_opt(mu_bl, cov_bl, lam)) for lam in (2.0, 5.0, 10.0)},
            "frontier": [lst(p) for p in mod.efficient_frontier(mu_bl, cov_bl)],
        }
    mu_ex = ann_ret - mod.RF
    mvo = {str(lam): lst(mod.mean_variance_opt(mu_ex, ann_cov, lam)) for lam in (2.0, 5.0, 10.0)}

    # 蒙地卡羅：用穩健型 BL 組合的報酬與波動；另外一組 σ = 0 可以和公式解精確比對
    w = np.array(bl["default"]["wBl"]["5.0"])
    mu_p = float(w @ np.array(bl["default"]["muBl"]) + mod.RF)
    sig_p = float(np.sqrt(w @ np.array(bl["default"]["covBl"]).reshape(len(tickers), -1) @ w))
    mc_args = dict(initial_twd=300000, monthly_twd=10000, target_twd=3000000, years=5, fee_twd_per_month=3 * 31.5, fx_cost=0.001)
    mc = mod.monte_carlo_goal(mu_p, sig_p, **mc_args)
    mc0 = mod.monte_carlo_goal(0.06, 0.0, **mc_args)
    # 第二組：目標設在大約一半機率達成的地方（第一組的目標太高，達成機率是 0，比不出差別）
    mc2_args = dict(initial_twd=500000, monthly_twd=20000, target_twd=1900000, years=5, fee_twd_per_month=3 * 31.5, fx_cost=0.001)
    mc2 = mod.monte_carlo_goal(0.08, 0.15, **mc2_args)
    pick = lambda m: {"prob": m["prob"], "req": {str(k): float(v) for k, v in m["req"].items()}, "p50Final": float(m["pct_paths"][1][-1]), "p10Final": float(m["pct_paths"][0][-1]), "p90Final": float(m["pct_paths"][2][-1])}

    holdings = {"VOO": 12000, "QQQ": 3000, "TLT": 2500, "GLD": 1500, "NVDA": 4000}
    reb = mod.rebalance_plan(holdings, w, tickers, 1000.0, 3.0)

    trades, open_pos, warns = mod.analyze_journal(pd.read_csv(__import__("io").StringIO(mod.SAMPLE_JOURNAL)))
    journal = [{"ticker": r.ticker, "buy": f"{r.buy:%Y-%m-%d}", "sell": f"{r.sell:%Y-%m-%d}", "shares": float(r.shares), "cost": float(r.cost),
                "px": float(r.px), "pnl": float(r.pnl), "ret": float(r.ret), "days": int(r.days)} for r in trades.itertuples()]

    # 樣本外績效（原本的 perf_metrics）：後 40% 的日子買進持有，比對 BL 與等權重
    split = int(len(price) * 0.6)
    test = price.iloc[split:]
    perf = []
    for w_ in (w, np.ones(len(tickers)) / len(tickers)):
        nav = (test[tickers] / test[tickers].iloc[0]) @ w_
        m = mod.perf_metrics(nav.pct_change().dropna())
        perf.append({"w": lst(w_), "m": {k: float(m[k]) for k in ("cum", "ann", "vol", "sharpe", "sortino", "mdd", "worst_year")} | {"worstYearLabel": int(m["worst_year_label"])}})

    texts = [("我會很擔心，可能會賣掉", "", ""), ("", "覺得是加碼的機會", ""), ("", "", "朋友賺比較多我會換股票"), ("維持紀律", "還好", "不影響我"), ("", "", "")]
    out = {
        "_說明": "scripts/robo_reference.py 用原本的 Python 程式（managemoney. 的 api/index.py）產生，robo.test.ts 用來比對 TypeScript 版的結果",
        "tickers": tickers, "rf": mod.RF, "tau": mod.TAU, "delta": mod.DELTA_MKT, "marketCap": mod.MARKET_CAP,
        "dates": [d.strftime("%Y-%m-%d") for d in price.index], "closes": {t: lst(price[t]) for t in tickers},
        "annRet": lst(ann_ret), "annCov": lst(ann_cov), "wMkt": lst(w_mkt),
        "mvo": mvo, "mvoFrontier": [lst(p) for p in mod.efficient_frontier(mu_ex, ann_cov)], "bl": bl,
        "monteCarlo": {"args": mc_args, "mu": mu_p, "sigma": sig_p, "result": pick(mc), "zeroVol": pick(mc0), "mid": {"args": mc2_args, "mu": 0.08, "sigma": 0.15, "result": pick(mc2)}},
        "rebalance": {"holdings": holdings, "weights": lst(w), "contrib": 1000.0, "fee": 3.0,
                      "rows": [{k: r[k] for k in ("t", "cur", "cur_w", "tgt_w", "buy_a", "buy_b", "after")} for r in reb["rows"]]},
        "journal": {"csv": mod.SAMPLE_JOURNAL, "trades": journal, "open": {k: float(v) for k, v in open_pos.items()}, "warnings": warns},
        "perf": {"split": split, "cases": perf},
        "nlp": [{"in": list(t), "out": list(mod.analyze_nlp(*t))} for t in texts],
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n")
    print(f"寫入 {OUT.relative_to(ROOT)}：{len(price)} 天、{price.index[0]:%Y-%m-%d} ～ {price.index[-1]:%Y-%m-%d}")


if __name__ == "__main__":
    main()
