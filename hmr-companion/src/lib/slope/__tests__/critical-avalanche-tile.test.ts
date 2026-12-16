import { describe, expect, it } from "vitest";
import {
  aspectMaskFromList,
  decodeCriticalRulesParam,
  encodeCriticalRulesParam,
  extractCriticalRulesFromBulletin,
  renderCriticalAvalancheTile,
  summarizeCriticalRules,
} from "../critical-avalanche-tile";

function planeGrid(size: number, baseEle: number, dzPerRowM: number, dzPerColM: number): Float32Array {
  const W = size + 2;
  const g = new Float32Array(W * W);
  for (let r = 0; r < W; r++) {
    for (let c = 0; c < W; c++) {
      g[r * W + c] = baseEle + r * dzPerRowM + c * dzPerColM;
    }
  }
  return g;
}

describe("critical-avalanche-tile", () => {
  it("extracts rules from EAWS problems and round-trips URL encoding", () => {
    const rules = extractCriticalRulesFromBulletin({
      maxDanger: 2,
      problems: [
        {
          type: "persistent_weak_layers",
          label: "Strati deboli persistenti",
          aspects: ["N", "NE", "NW"],
          elevation: { lower: "2200", upper: null },
          size: 2,
          period: "all_day",
          comment: null,
        },
      ],
      ratings: [],
    });
    expect(rules).toHaveLength(1);
    expect(rules[0].minEleM).toBe(2200);
    const encoded = encodeCriticalRulesParam(rules);
    const decoded = decodeCriticalRulesParam(encoded);
    expect(decoded).toEqual(rules);
    expect(summarizeCriticalRules(decoded)).toContain(">2200 m");
    expect(summarizeCriticalRules(decoded)).toContain("N, NE, NO");
  });

  it("colors ONLY slopes matching elevation + aspect + >=30°", () => {
    // size=16 a z14 (~105 m/px): +80 m/riga (quota scende andando a Nord) => versante Nord ~37°
    const northSteepHigh = planeGrid(16, 2300, 80, 0);
    const northSteepLow = planeGrid(16, 500, 80, 0);
    const southSteepHigh = planeGrid(16, 3500, -80, 0);
    const rules = [{ aspectMask: aspectMaskFromList(["N", "NE", "NW"]), minEleM: 2200, maxEleM: null, danger: 2 }];

    expect(renderCriticalAvalancheTile(northSteepHigh, 14, 5800, rules, 16, 1, 30).any).toBe(true);
    expect(renderCriticalAvalancheTile(northSteepLow, 14, 5800, rules, 16, 1, 30).any).toBe(false);
    expect(renderCriticalAvalancheTile(southSteepHigh, 14, 5800, rules, 16, 1, 30).any).toBe(false);
  });
});
