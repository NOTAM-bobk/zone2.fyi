import { describe, expect, it } from "vitest";
import {
  activityStatEditsSchema,
  applyActivityStatEdits,
  parseActivityStatEdits,
  sameStatEdits,
} from "@/lib/activity-stat-edits";

describe("activity stat edits", () => {
  it("applies edits without changing the original and updates speed", () => {
    const original = {
      id: "a1",
      distanceMeters: 9_000,
      movingTimeSeconds: 3_000,
      averageSpeedMps: 3,
      averageHeartRate: 140,
    };
    const next = applyActivityStatEdits(original, {
      distanceMeters: 10_000,
      averageHeartRate: 150,
    });
    expect(next.distanceMeters).toBe(10_000);
    expect(next.averageHeartRate).toBe(150);
    expect(next.averageSpeedMps).toBeCloseTo(10_000 / 3_000);
    expect(original.distanceMeters).toBe(9_000);
  });

  it("does not add elapsed time to summaries", () => {
    const next = applyActivityStatEdits(
      { id: "a1", movingTimeSeconds: 100 },
      { elapsedTimeSeconds: 200 },
    );
    expect("elapsedTimeSeconds" in next).toBe(false);
  });

  it("rejects bad values and drops invalid stored ones", () => {
    expect(activityStatEditsSchema.safeParse({ averageHeartRate: -1 }).success).toBe(false);
    expect(activityStatEditsSchema.safeParse({ unknown: 1 }).success).toBe(false);
    expect(parseActivityStatEdits({ averageHeartRate: 999, calories: 500 })).toEqual({
      calories: 500,
    });
    expect(parseActivityStatEdits({})).toBeNull();
  });

  it("compares edit sets", () => {
    expect(sameStatEdits(null, {})).toBe(true);
    expect(sameStatEdits({ calories: 1 }, { calories: 2 })).toBe(false);
  });
});
