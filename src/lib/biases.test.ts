import { describe, expect, it } from "vitest";
import { BIAS_CHECKS, BIAS_NAME, BIAS_STATUS_LABEL } from "./biases";
import { EN } from "./i18n-en";

describe("偏誤檢查表", () => {
  it("每個功能都四項齊全、順序固定", () => {
    for (const items of Object.values(BIAS_CHECKS)) expect(items.map((x) => x.key)).toEqual(["lookahead", "survivorship", "leakage", "multiple"]);
  });
  it("每段文字都有英文", () => {
    const all = [...Object.values(BIAS_NAME), ...Object.values(BIAS_STATUS_LABEL), ...Object.values(BIAS_CHECKS).flatMap((x) => x.map((i) => i.text))];
    expect(all.filter((s) => !EN[s])).toEqual([]);
  });
});
