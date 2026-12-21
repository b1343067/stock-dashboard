// 簡報模式（上台 demo 用）：
// - 每一步自動換到該頁、捲到重點區塊，四周變暗只留那一塊（聚光燈）
// - 下方卡片的那一句話就是講稿，照念就好
// - ← → 或簡報筆（PageUp／PageDown）換頁，Esc 離開；網頁本身照樣可以點（聚光燈不擋滑鼠）
// 步驟內容與按鍵判斷是 lib/tour.ts 的純函式；這裡只負責顯示。

import { useCallback, useEffect, useRef, useState } from "react";
import { applyTourAction, clampStep, tourKey, TOUR_STEPS, type TourAction } from "../lib/tour";
import { t } from "../lib/i18n";

interface Props {
  /** 觀察清單檔數（講稿裡的 {0}）；還沒讀到 index 時是 0 */
  tickerCount: number;
  onClose: () => void;
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const PAD = 8; // 聚光燈比區塊大一點，邊緣不會貼著內容

function sameBox(a: Box | null, b: Box): boolean {
  return !!a && Math.abs(a.top - b.top) < 1 && Math.abs(a.left - b.left) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;
}

function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export default function DemoTour({ tickerCount, onClose }: Props) {
  const [step, setStep] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const s = TOUR_STEPS[clampStep(step)];
  const total = TOUR_STEPS.length;
  const cover = !s.selector;
  const count = tickerCount > 0 ? String(tickerCount) : "50";

  const act = useCallback(
    (a: TourAction) => {
      const n = applyTourAction(step, a, total);
      if (n === null) onClose();
      else setStep(n);
    },
    [step, total, onClose],
  );

  // 換到這一步的頁面（只在換步時做一次；看盤頁自己把 #//daily 改成第一檔不會再被改回來）
  useEffect(() => {
    if (window.location.hash !== s.href) window.location.hash = s.href;
  }, [s.href, step]);

  // 找要框的區塊：頁面是按需載入的，區塊可能晚一點才出現 → 每 150ms 找一次，
  // 同時跟著版面變化（圖表載入、捲動）更新聚光燈位置
  useEffect(() => {
    setBox(null);
    if (!s.selector) return;
    const selector = s.selector;
    const started = Date.now();
    let scrolled = false;
    const tick = () => {
      const el = document.querySelector(selector);
      if (!el) return;
      // App 換頁時會捲回最上面，等一下再捲，才不會被它蓋掉
      if (!scrolled && Date.now() - started > 300) {
        scrolled = true;
        const r = el.getBoundingClientRect();
        const cardH = cardRef.current?.offsetHeight ?? 160;
        const avail = window.innerHeight - cardH - 32; // 下方講稿卡片擋住的部分不算
        const topGap = Math.max(76, (avail - r.height) / 2); // 桌機頁首約 60px
        window.scrollTo({ top: Math.max(0, r.top + window.scrollY - topGap), behavior: reducedMotion() ? "auto" : "smooth" });
      }
      const r = el.getBoundingClientRect();
      const next = { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
      setBox((prev) => (sameBox(prev, next) ? prev : next));
    };
    tick();
    const id = window.setInterval(tick, 150);
    window.addEventListener("scroll", tick, { passive: true });
    window.addEventListener("resize", tick);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("scroll", tick);
      window.removeEventListener("resize", tick);
    };
  }, [s.selector, step]);

  // 鍵盤：方向鍵、簡報筆、Esc（正在輸入框打字時只接 Esc）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      const a = tourKey(e.key, typing);
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      act(a);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [act]);

  // 一打開就把焦點放在「下一步」，簡報筆、鍵盤都能直接用
  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
  }, []);

  const last = step === total - 1;
  const text = t(s.text, [count]);

  return (
    <div className={`tour${cover ? " tour-cover" : ""}`}>
      {cover ? (
        <div className="tour-dim" aria-hidden="true" />
      ) : box ? (
        <div className="tour-spot" aria-hidden="true" style={{ top: box.top, left: box.left, width: box.width, height: box.height }} />
      ) : (
        <div className="tour-dim tour-dim-light" aria-hidden="true" />
      )}

      <div ref={cardRef} className="tour-card" role="region" aria-label={t("簡報模式")}>
        <div className="tour-top">
          <span className="tour-count num">
            {step + 1} / {total}
          </span>
          <div className="tour-dots" aria-hidden="true">
            {TOUR_STEPS.map((_, i) => (
              <i key={i} className={i === step ? "on" : i < step ? "done" : ""} />
            ))}
          </div>
          <button type="button" className="tour-x" onClick={onClose} aria-label={t("離開簡報模式")}>
            ✕
          </button>
        </div>
        <h2 className="tour-title">{t(s.title)}</h2>
        <p className="tour-text" aria-live="polite">
          {text}
        </p>
        {step === 0 && (
          <div className="tour-stats">
            <div>
              <b className="num">{count}</b>
              <span>{t("檔台美股")}</span>
            </div>
            <div>
              <b>5</b>
              <span>{t("位 AI 分析師")}</span>
            </div>
            <div>
              <b>0</b>
              <span>{t("筆持股上傳")}</span>
            </div>
          </div>
        )}
        <div className="tour-nav">
          <span className="tour-keys small">{t("← → 換頁・Esc 離開")}</span>
          {step > 0 && (
            <button type="button" className="btn-ghost" onClick={() => act("prev")}>
              {t("上一步")}
            </button>
          )}
          <button ref={nextRef} type="button" className="btn-primary" onClick={() => act("next")}>
            {step === 0 ? t("開始") : last ? t("結束簡報") : t("下一步")}
          </button>
        </div>
      </div>
    </div>
  );
}
