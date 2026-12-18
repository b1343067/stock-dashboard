// 收起來的卡片：平常只顯示一行「標題＋一個重點數字」，點開才看到完整內容。
// 為什麼：使用者覺得每頁字太多、要滑很久（「看盤、投資組合那些不夠簡潔」），
// 次要資訊先收起來，想看的人一點就有；重點數字放在標題旁，不點開也知道結論。

import type { ReactNode } from "react";

interface Props {
  title: ReactNode;
  /** 標題旁的重點（例如 ±3.50%）；沒有就只顯示標題 */
  peek?: ReactNode;
  className?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

export default function FoldCard({ title, peek, className = "", defaultOpen = false, children }: Props) {
  return (
    <details className={`card fold-card ${className}`} open={defaultOpen}>
      <summary>
        <span className="fold-title">{title}</span>
        {peek !== undefined && peek !== null && <span className="fold-peek">{peek}</span>}
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}
