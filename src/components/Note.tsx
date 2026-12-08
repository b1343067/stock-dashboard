// 收起來的說明：網站的說明文字很多，一打開整頁都是字會看不懂。
// 平常只顯示一個小小的「ⓘ 說明」，想知道怎麼算的再點開（內容都保留，老師問也找得到）。

import type { ReactNode } from "react";
import { t } from "../lib/i18n";

export default function Note({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <details className="note">
      <summary>{label ?? t("ⓘ 說明")}</summary>
      <div className="hint">{children}</div>
    </details>
  );
}
