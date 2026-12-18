// 資產配置「🔮 未來一年預期」：預期報酬、波動、夏普值、一年後大概範圍、賠錢機率。
// 計算在 src/lib/outlook.ts；預期報酬與波動用配置頁已算好的 Black–Litterman 假設（和配置摘要一致）。

import Note from "../Note";
import { t } from "../../lib/i18n";
import { outlook } from "../../lib/outlook";

interface Row {
  label: string;
  ret: number;
  vol: number;
  /** 只當參考、不參加「哪個最好」的結論（市值權重：模型的均衡假設，而且用了現在的市值＝前視偏誤） */
  ref?: boolean;
}

interface Props {
  rows: Row[];
  rf: number;
}

const pct = (v: number, d = 1, signed = false) => `${signed && v > 0 ? "+" : ""}${(v * 100).toFixed(d)}%`;

export default function OutlookCard({ rows, rf }: Props) {
  const data = rows.map((r) => ({ ...r, o: outlook(r.ret, r.vol, rf) }));
  // 一句結論：夏普值最高的是哪一個（參考列不算）
  const best = data.filter((r) => !r.ref).reduce<(typeof data)[number] | null>((a, b) => (b.o.sharpe !== null && (a === null || a.o.sharpe === null || b.o.sharpe > a.o.sharpe) ? b : a), null);
  return (
    <div className="alloc-outlook">
      <h3 className="alloc-sub">{t("🔮 未來一年預期")}</h3>
      {best && data.filter((r) => !r.ref).length > 1 && <p className="small">{t("預期夏普值最高的是「{0}」：每承擔一樣的風險，預期拿到的報酬最多。", [best.label])}</p>}
      <div className="alloc-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t("組合")}</th>
              <th className="num">{t("預期年報酬")}</th>
              <th className="num">{t("預期波動")}</th>
              <th className="num">{t("預期夏普值")}</th>
              <th className="num">{t("一年後大概範圍")}</th>
              <th className="num">{t("一年後賠錢機率")}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.label}>
                <td>{r.label}{r.ref && <span className="muted small"> {t("（參考）")}</span>}</td>
                <td className="num">{pct(r.o.ret, 1, true)}</td>
                <td className="num">{pct(r.o.vol)}</td>
                <td className="num">{r.o.sharpe === null ? "—" : r.o.sharpe.toFixed(2)}</td>
                <td className="num">{pct(r.o.low, 0, true)} ～ {pct(r.o.high, 0, true)}</td>
                <td className="num">{pct(r.o.lossProb, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="warn-text small">{t("⚠️ 這是用過去資料估的假設，不是保證；滾動回測顯示預期報酬的誤差很大，波動（風險）比較準。")}</p>
      <Note>
        {t("預期年報酬與波動用 Black–Litterman 的假設（和「配置摘要」相同）。夏普值 =（預期報酬 − 無風險利率 {0}）÷ 波動，股市長期大約 0.3～0.5。市值權重只當參考：它的預期報酬是模型的均衡假設，而且用了現在的市值（前視偏誤），所以不列入比較。「一年後大概範圍」是 90% 區間：假設對數報酬是常態分布，10 年裡大概有 9 年會落在這個範圍；真實市場偶爾會跌得比這更多（例如 2008、2020）。", [pct(rf, 2)])}
      </Note>
    </div>
  );
}
