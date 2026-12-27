import { describe, expect, it } from "vitest";
import { activityEditSchema } from "@/lib/activity-notes";

describe("activityEditSchema effort fields", () => {
  it("keeps accepting name and description only", () => {
    expect(
      activityEditSchema.safeParse({ name: "Morning run", description: "" })
        .success,
    ).toBe(true);
  });

  it("accepts whole effort values and nulls to clear them", () => {
    expect(
      activityEditSchema.safeParse({
        name: "Morning run",
        description: "Steady",
        rpe: 7,
        feel: 2,
        carbsUsedGrams: 240,
        carbsIngestedGrams: 0,
      }).success,
    ).toBe(true);
    expect(
      activityEditSchema.safeParse({
        name: "Morning run",
        description: "",
        rpe: null,
        feel: null,
        carbsUsedGrams: null,
        carbsIngestedGrams: null,
      }).success,
    ).toBe(true);
  });

  it("rejects out-of-range or non-whole effort values", () => {
    const base = { name: "Morning run", description: "" };
    for (const bad of [
      { rpe: 0 },
      { rpe: 11 },
      { rpe: 4.5 },
      { feel: 0 },
      { feel: 6 },
      { feel: 2.5 },
      { carbsUsedGrams: -1 },
      { carbsUsedGrams: 5001 },
      { carbsUsedGrams: 12.5 },
      { carbsIngestedGrams: -5 },
      { carbsIngestedGrams: 5001 },
      { carbsIngestedGrams: "60" },
    ]) {
      expect(
        activityEditSchema.safeParse({ ...base, ...bad }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it("still rejects unknown fields", () => {
    expect(
      activityEditSchema.safeParse({
        name: "Morning run",
        description: "",
        calories: 500,
      }).success,
    ).toBe(false);
  });
});
