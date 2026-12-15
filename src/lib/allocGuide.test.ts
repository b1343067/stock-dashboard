import { describe, expect, it } from "vitest";
import { canGoTo, clampStep, GUIDE_STEPS, initialStep, stepReady } from "./allocGuide";

const done = { kycDone: true };
const notDone = { kycDone: false };

describe("allocGuide", () => {
  it("步驟順序：問卷第一、完成最後，id 不重複", () => {
    expect(GUIDE_STEPS[0].id).toBe("quiz");
    expect(GUIDE_STEPS[GUIDE_STEPS.length - 1].id).toBe("save");
    expect(new Set(GUIDE_STEPS.map((s) => s.id)).size).toBe(GUIDE_STEPS.length);
  });

  it("只有問卷是必填", () => {
    expect(stepReady(0, notDone)).toBe(false);
    expect(stepReady(0, done)).toBe(true);
    for (let i = 1; i < GUIDE_STEPS.length; i++) expect(stepReady(i, notDone)).toBe(true);
  });

  it("問卷沒填完不能跳到後面", () => {
    expect(canGoTo(0, notDone)).toBe(true);
    expect(canGoTo(1, notDone)).toBe(false);
    expect(canGoTo(6, notDone)).toBe(false);
    expect(canGoTo(6, done)).toBe(true);
    expect(canGoTo(-1, done)).toBe(false);
    expect(canGoTo(GUIDE_STEPS.length, done)).toBe(false);
  });

  it("clampStep：超出範圍、非數字、問卷被清空都會退回合法的一步", () => {
    expect(clampStep(99, done)).toBe(GUIDE_STEPS.length - 1);
    expect(clampStep(-3, done)).toBe(0);
    expect(clampStep(Number.NaN, done)).toBe(0);
    expect(clampStep(2.7, done)).toBe(2);
    expect(clampStep(4, notDone)).toBe(0);
  });

  it("一打開：問卷沒做完從問卷開始，做完了直接看建議", () => {
    expect(initialStep(notDone)).toBe(0);
    expect(GUIDE_STEPS[initialStep(done)].id).toBe("advice");
  });
});
