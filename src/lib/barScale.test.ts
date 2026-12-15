import { describe, expect, it } from "vitest";
import { barScale, barSpan } from "./barScale";

describe("barScale", () => {
  it("全部是負的（虧損）：0 在最右邊、最小值左邊留白", () => {
    const s = barScale([-0.3, -0.1]);
    expect(s.zero).toBe(100);
    expect(s.pos(-0.3)).toBeGreaterThan(0);
    expect(s.pos(-0.3)).toBeLessThan(10);
  });

  it("有正有負：0 在中間某處，數值越大越右邊", () => {
    const s = barScale([-0.2, 0.2]);
    expect(s.zero).toBeCloseTo(50);
    expect(s.pos(0.1)).toBeGreaterThan(s.zero);
  });

  it("extra（承受度的線）也要在範圍內", () => {
    const s = barScale([-0.05], [-0.35]);
    expect(s.pos(-0.35)).toBeGreaterThanOrEqual(0);
    expect(s.pos(-0.35)).toBeLessThan(s.pos(-0.05));
  });

  it("全部是 0、NaN 不會壞掉，位置限制在 0～100", () => {
    const s = barScale([0, Number.NaN]);
    expect(Number.isFinite(s.zero)).toBe(true);
    expect(s.pos(99)).toBe(100);
    expect(s.pos(-99)).toBe(0);
  });

  it("barSpan：負的往左、正的往右，寬度就是到 0 的距離", () => {
    const s = barScale([-0.2, 0.2], [], 0);
    expect(barSpan(s, -0.2)).toEqual({ left: 0, width: 50 });
    const r = barSpan(s, 0.1);
    expect(r.left).toBeCloseTo(50);
    expect(r.width).toBeCloseTo(25);
  });
});
