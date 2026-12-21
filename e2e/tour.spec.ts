// 簡報模式（上台 demo）：從辦公室打開、方向鍵一步一步換頁、聚光燈框到區塊、Esc 離開；?demo 直接開始
import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, trackErrors } from "./helpers";

// 辦公室人物會走動，點按鈕時 Playwright 會一直等元素「穩定」→ 關掉動畫
test.use({ reducedMotion: "reduce" });

test("辦公室的「簡報模式」：換頁、聚光燈、Esc 離開", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/");
  await page.getByRole("button", { name: "簡報模式" }).first().click();
  const card = page.getByRole("region", { name: "簡報模式" });
  await expect(card).toContainText("1 / 11");
  await expect(card).toContainText("投資看盤 × AI 投研辦公室");

  // 下一步 → 框住辦公室場景
  await page.keyboard.press("ArrowRight");
  await expect(card).toContainText("2 / 11");
  await expect(page.locator(".tour-spot")).toBeVisible();

  // 再往下到「今日總覽」：網址跟著換
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#\/today$/);
  await expect(page.locator(".tour-spot")).toBeVisible();

  // 上一步回到辦公室
  await page.keyboard.press("ArrowLeft");
  await expect(page).toHaveURL(/#\/office$/);
  await expect(card).toContainText("3 / 11");

  // End 跳到最後、再按下一步 = 結束
  await page.keyboard.press("End");
  await expect(card).toContainText("謝謝大家");
  await page.keyboard.press("ArrowRight");
  await expect(card).toHaveCount(0);

  // 頁尾也能打開，Esc 離開
  await page.getByRole("contentinfo").getByRole("button", { name: "簡報模式" }).click();
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await errs.expectNoErrors();
});

test("網址帶 ?demo 直接進簡報模式；離開後網址不再有 ?demo @mobile", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/?demo#/office");
  const card = page.getByRole("region", { name: "簡報模式" });
  await expect(card).toContainText("1 / 11");
  await expectNoHorizontalScroll(page);
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#\/(\/daily|[^/]+\/daily)$/);
  await expect(page.locator(".tour-spot")).toBeVisible();
  await expectNoHorizontalScroll(page);
  await card.getByRole("button", { name: "離開簡報模式" }).click();
  await expect(card).toHaveCount(0);
  expect(page.url()).not.toContain("demo");
  await errs.expectNoErrors();
});
