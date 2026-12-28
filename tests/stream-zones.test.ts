import { describe, expect, it } from "vitest";
import type { ActivityStreams } from "@/lib/intervals/types";
import {
  DEFAULT_ZONE_ANCHORS,
  MAX_ZONE_ANCHORS,
  MAX_ZONE_SETS,
  STREAM_ZONE_META,
  STREAM_ZONE_STORAGE_KEY,
  STREAM_ZONE_STREAMS,
  buildZonePrescription,
  computeZoneTime,
  convertZoneValueForDisplay,
  createStreamZoneId,
  customZoneTargetFromSet,
  customZoneTargetLabel,
  defaultZoneName,
  formatPaceSeconds,
  formatZoneAnchorValue,
  normalizeZoneNames,
  parseCustomZoneTarget,
  parseStreamZones,
  parseZoneAnchorValue,
  serializeCustomZoneTarget,
  removeStreamZone,
  serializeStreamZones,
  streamHasValues,
  streamValuesForSet,
  upsertStreamZone,
  validateZoneSetInput,
  zoneAtValue,
  zoneBandAt,
  zoneCount,
  zoneDisplayUnit,
  zoneIndexForValue,
  zoneNameAt,
  zoneRangeLabel,
  zoneRawTarget,
  zoneSetMatchesSport,
  type StreamZoneSet,
} from "@/lib/stream-zones";

function makeSet(overrides: Partial<StreamZoneSet> = {}): StreamZoneSet {
  return {
    id: "sz-test",
    name: "Power bands",
    stream: "watts",
    sport: "all",
    anchors: [150, 200, 250],
    zoneNames: ["Recovery", "Endurance", "Tempo", "Threshold"],
    updatedAt: "2026-12-28T10:00:00.000Z",
    ...overrides,
  };
}

function makeStreams(
  overrides: Partial<ActivityStreams> = {},
): ActivityStreams {
  const empty = Array.from({ length: 4 }, () => null);
  return {
    originalLength: 4,
    time: [0, 1, 2, 3],
    distance: [...empty],
    watts: [...empty],
    heartrate: [...empty],
    speed: [...empty],
    cadence: [...empty],
    altitude: [...empty],
    temp: [...empty],
    latitude: [...empty],
    longitude: [...empty],
    ...overrides,
  };
}

describe("stream zone validation", () => {
  it("accepts a valid set and pads zone names", () => {
    const result = validateZoneSetInput({
      name: "  Climb bands ",
      stream: "altitude",
      sport: "ride",
      anchors: ["0", "500", "1000"],
      zoneNames: ["Valley"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.name).toBe("Climb bands");
    expect(result.value.anchors).toEqual([0, 500, 1000]);
    expect(result.value.zoneNames).toEqual([
      "Valley",
      defaultZoneName(1),
      defaultZoneName(2),
      defaultZoneName(3),
    ]);
  });

  it("parses decimal anchors with a comma", () => {
    const result = validateZoneSetInput({
      name: "Easy",
      stream: "temp",
      sport: "all",
      anchors: ["-5,5", "0", "12.5"],
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.anchors).toEqual([-5.5, 0, 12.5]);
  });

  it("requires a name with a length limit", () => {
    const blank = validateZoneSetInput({
      name: "   ",
      stream: "watts",
      sport: "all",
      anchors: [100],
    });
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.errors.name).toMatch(/Enter a name/);

    const long = validateZoneSetInput({
      name: "x".repeat(61),
      stream: "watts",
      sport: "all",
      anchors: [100],
    });
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.errors.name).toMatch(/60 characters/);
  });

  it("rejects missing, non-numeric, duplicate, and decreasing anchors", () => {
    const base = {
      name: "Test",
      stream: "watts" as const,
      sport: "all" as const,
    };
    const none = validateZoneSetInput({ ...base, anchors: [] });
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.errors.anchors).toMatch(/at least one/);

    const bad = validateZoneSetInput({ ...base, anchors: ["100", "abc"] });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.anchors).toMatch(/Anchor 2 must be a number/);

    const duplicate = validateZoneSetInput({ ...base, anchors: [100, 100] });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.errors.anchors).toMatch(/higher/);

    const decreasing = validateZoneSetInput({ ...base, anchors: [200, 150] });
    expect(decreasing.ok).toBe(false);
    if (!decreasing.ok) expect(decreasing.errors.anchors).toMatch(/higher/);
  });

  it("caps anchors at the maximum", () => {
    const many = Array.from({ length: MAX_ZONE_ANCHORS + 1 }, (_, i) => i * 10);
    const result = validateZoneSetInput({
      name: "Too many",
      stream: "watts",
      sport: "all",
      anchors: many,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.anchors).toMatch(/up to 12/);
  });

  it("rejects zone names longer than 24 characters", () => {
    const result = validateZoneSetInput({
      name: "Names",
      stream: "watts",
      sport: "all",
      anchors: [100],
      zoneNames: ["x".repeat(25), ""],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.zoneNames).toMatch(/24 characters/);
  });

  it("normalizes names by padding and trimming to 24 characters", () => {
    expect(normalizeZoneNames(3, [" A ", null, undefined])).toEqual([
      "A",
      "Zone 2",
      "Zone 3",
    ]);
    expect(normalizeZoneNames(1, ["x".repeat(40)])).toEqual(["x".repeat(24)]);
  });
});

describe("stored zone sets", () => {
  it("returns an empty list for missing or broken data", () => {
    expect(parseStreamZones(null)).toEqual([]);
    expect(parseStreamZones("not json")).toEqual([]);
    expect(parseStreamZones("{}")).toEqual([]);
    expect(parseStreamZones('[{"id":"x"}]')).toEqual([]);
  });

  it("drops invalid rows, fixes names, and dedupes ids", () => {
    const raw = JSON.stringify([
      makeSet({ id: "a" }),
      makeSet({ id: "b", anchors: [300, 200] }),
      { ...makeSet({ id: "c" }), stream: "bogus" },
      makeSet({ id: "a", name: "Duplicate" }),
      { ...makeSet({ id: "d" }), zoneNames: [] },
    ]);
    const parsed = parseStreamZones(raw);
    expect(parsed.map((set) => set.id)).toEqual(["a", "d"]);
    expect(parsed[0]!.name).toBe("Power bands");
    expect(parsed[1]!.zoneNames).toEqual([
      "Zone 1",
      "Zone 2",
      "Zone 3",
      "Zone 4",
    ]);
  });

  it("caps stored sets at the maximum", () => {
    const raw = JSON.stringify(
      Array.from({ length: MAX_ZONE_SETS + 5 }, (_, index) =>
        makeSet({ id: `set-${index}` }),
      ),
    );
    expect(parseStreamZones(raw)).toHaveLength(MAX_ZONE_SETS);
  });

  it("round-trips through serialization and upserts newest first", () => {
    const first = makeSet({ id: "one" });
    const second = makeSet({ id: "two", name: "Second" });
    const roundTrip = parseStreamZones(serializeStreamZones([first, second]));
    expect(roundTrip).toEqual([first, second]);

    const updated = { ...first, name: "Updated" };
    const upserted = upsertStreamZone([first, second], updated);
    expect(upserted.map((set) => set.id)).toEqual(["one", "two"]);
    expect(upserted[0]!.name).toBe("Updated");

    const added = upsertStreamZone([first, second], makeSet({ id: "three" }));
    expect(added.map((set) => set.id)).toEqual(["three", "one", "two"]);
  });

  it("caps sets when adding beyond the maximum", () => {
    const existing = Array.from({ length: MAX_ZONE_SETS }, (_, index) =>
      makeSet({ id: `set-${index}` }),
    );
    const next = upsertStreamZone(existing, makeSet({ id: "new" }));
    expect(next).toHaveLength(MAX_ZONE_SETS);
    expect(next[0]!.id).toBe("new");
  });

  it("removes a set by id without touching the rest", () => {
    const sets = [makeSet({ id: "a" }), makeSet({ id: "b" })];
    expect(removeStreamZone(sets, "a").map((set) => set.id)).toEqual(["b"]);
    expect(removeStreamZone(sets, "missing")).toEqual(sets);
  });

  it("builds ids and keeps the storage key stable", () => {
    expect(createStreamZoneId(new Date(1_700_000_000_000))).toMatch(
      /^sz-[a-z0-9]+-[a-z0-9]+$/,
    );
    expect(STREAM_ZONE_STORAGE_KEY).toBe("splitline:stream-zones:v1");
  });
});

describe("zone bands", () => {
  const set = makeSet();

  it("counts zones as anchors plus one", () => {
    expect(zoneCount(set)).toBe(4);
    expect(zoneCount({ anchors: [10] })).toBe(2);
  });

  it("places values in lower-inclusive bands", () => {
    expect(zoneIndexForValue(set, 100)).toBe(0);
    expect(zoneIndexForValue(set, 149.9)).toBe(0);
    expect(zoneIndexForValue(set, 150)).toBe(1);
    expect(zoneIndexForValue(set, 199.9)).toBe(1);
    expect(zoneIndexForValue(set, 250)).toBe(3);
    expect(zoneIndexForValue(set, 999)).toBe(3);
    expect(zoneIndexForValue(set, Number.NaN)).toBeNull();
  });

  it("returns open-ended first and last bands and clamps index", () => {
    expect(zoneBandAt(set, 0)).toEqual({
      index: 0,
      name: "Recovery",
      min: null,
      max: 150,
    });
    expect(zoneBandAt(set, 3)).toEqual({
      index: 3,
      name: "Threshold",
      min: 250,
      max: null,
    });
    expect(zoneBandAt(set, 99).index).toBe(3);
    expect(zoneBandAt(set, -5).index).toBe(0);
  });

  it("uses custom names or falls back to Zone N", () => {
    expect(zoneNameAt(set, 2)).toBe("Tempo");
    expect(zoneNameAt(makeSet({ zoneNames: [] }), 1)).toBe("Zone 2");
    expect(zoneAtValue(set, 180)?.name).toBe("Endurance");
    expect(zoneAtValue(set, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("formats range labels with open ends and decimals", () => {
    const decimals = makeSet({ anchors: [99.5, 150.25] });
    expect(zoneRangeLabel(decimals, 0)).toBe("< 99.5 W");
    expect(zoneRangeLabel(decimals, 1)).toBe("99.5–150.3 W");
    expect(zoneRangeLabel(decimals, 2)).toBe("≥ 150.3 W");
    expect(zoneRangeLabel(set, 1)).toBe("150–200 W");
  });

  it("converts display units for imperial readers", () => {
    const altitude = makeSet({ stream: "altitude", anchors: [500, 1000] });
    expect(zoneRangeLabel(altitude, 0, "imperial")).toBe("< 1640.4 ft");
    expect(zoneRangeLabel(altitude, 1, "metric")).toBe("500–1000 m");
    const speed = makeSet({ stream: "speed", anchors: [10, 20] });
    expect(zoneRangeLabel(speed, 1, "imperial")).toBe("6.2–12.4 mph");
    expect(zoneDisplayUnit("temp", "imperial")).toBe("°F");
    expect(zoneDisplayUnit("watts", "imperial")).toBe("W");
    expect(convertZoneValueForDisplay("temp", 20, "imperial")).toBeCloseTo(68);
    expect(convertZoneValueForDisplay("speed", 16, "imperial")).toBeCloseTo(
      9.9419,
      3,
    );
    expect(convertZoneValueForDisplay("altitude", 1000, "imperial")).toBeCloseTo(
      3280.84,
      1,
    );
    expect(convertZoneValueForDisplay("watts", 250, "imperial")).toBe(250);
  });

  it("builds workout prescription text", () => {
    expect(buildZonePrescription(set, 2)).toBe("Z3 200–250 W");
    const hr = makeSet({ stream: "heartrate", anchors: [120, 140] });
    expect(buildZonePrescription(hr, 0)).toBe("Z1 < 120 bpm");
    expect(buildZonePrescription(hr, 2)).toBe("Z3 ≥ 140 bpm");
  });

  it("returns raw stream targets and converts speed back to m/s", () => {
    const speed = makeSet({ stream: "speed", anchors: [10, 20] });
    expect(zoneRawTarget(speed, 0)).toEqual({
      min: null,
      max: 10 / 3.6,
      label: "Z1 < 10 km/h",
    });
    const target = zoneRawTarget(speed, 1);
    expect(target.min).toBeCloseTo(10 / 3.6);
    expect(target.max).toBeCloseTo(20 / 3.6);
    expect(zoneRawTarget(set, 1)).toEqual({
      min: 150,
      max: 200,
      label: "Z2 150–200 W",
    });
  });
});

describe("time in zones", () => {
  it("splits sample time by zone and skips null samples", () => {
    const set = makeSet();
    const summary = computeZoneTime(
      [100, 160, 170, 220, null],
      [0, 1, 2, 3, 4],
      set,
    );
    expect(summary.totalSeconds).toBe(4);
    expect(summary.buckets.map((bucket) => bucket.seconds)).toEqual([1, 2, 1, 0]);
    expect(summary.buckets.map((bucket) => bucket.name)).toEqual([
      "Recovery",
      "Endurance",
      "Tempo",
      "Threshold",
    ]);
    expect(summary.buckets[1]!.percent).toBe(50);
  });

  it("buckets speed values given in km/h", () => {
    const speed = makeSet({ stream: "speed", anchors: [10, 20], zoneNames: [] });
    const summary = computeZoneTime([8, 15, 25], null, speed);
    expect(summary.totalSeconds).toBe(3);
    expect(summary.buckets.map((bucket) => bucket.seconds)).toEqual([1, 1, 1]);
  });

  it("uses time gaps, caps long gaps at 30 s, and defaults when time is missing", () => {
    const set = makeSet();
    const summary = computeZoneTime([160, 160, 220], [0, 100, 101], set);
    expect(summary.buckets[1]!.seconds).toBe(31);
    expect(summary.buckets[2]!.seconds).toBe(1);

    const uneven = computeZoneTime([100, 220, 220], [0, 5, 12], set);
    expect(uneven.buckets[0]!.seconds).toBe(5);
    // The middle sample runs 7 s to the next one; the last sample repeats the
    // previous 7 s gap because the recording stops there.
    expect(uneven.buckets[2]!.seconds).toBe(14);
  });

  it("handles streams with no usable samples", () => {
    const summary = computeZoneTime([null, null], [0, 1], makeSet());
    expect(summary.totalSeconds).toBe(0);
    expect(summary.buckets.every((bucket) => bucket.percent === 0)).toBe(true);
  });

  it("handles cadence and temperature bands", () => {
    const cadence = makeSet({
      stream: "cadence",
      anchors: [80, 90],
      zoneNames: [],
    });
    expect(computeZoneTime([75, 85, 95], null, cadence).buckets.map((b) => b.seconds)).toEqual(
      [1, 1, 1],
    );
    const temp = makeSet({ stream: "temp", anchors: [0, 15], zoneNames: [] });
    expect(computeZoneTime([-5, 10, 20], null, temp).buckets.map((b) => b.seconds)).toEqual(
      [1, 1, 1],
    );
  });
});

describe("stream and sport helpers", () => {
  it("matches zone sets to sport groups", () => {
    expect(zoneSetMatchesSport({ sport: "all" }, "run")).toBe(true);
    expect(zoneSetMatchesSport({ sport: "ride" }, "ride")).toBe(true);
    expect(zoneSetMatchesSport({ sport: "ride" }, "run")).toBe(false);
    expect(zoneSetMatchesSport({ sport: "other" }, "strength")).toBe(true);
    expect(zoneSetMatchesSport({ sport: "other" }, "walk")).toBe(true);
    expect(zoneSetMatchesSport({ sport: "other" }, "run")).toBe(false);
  });

  it("reads the right raw stream arrays", () => {
    const streams = makeStreams({
      watts: [100, 200, null, 300],
      temp: [1, 2, 3, 4],
    });
    expect(streamValuesForSet(streams, "watts")).toEqual([100, 200, null, 300]);
    expect(streamValuesForSet(streams, "temp")).toEqual([1, 2, 3, 4]);
    expect(
      streamValuesForSet(
        makeStreams({ speed: [2, 4, null, 6] }),
        "speed",
      ),
    ).toEqual([7.2, 14.4, null, 21.6]);
    expect(streamHasValues([null, null])).toBe(false);
    expect(streamHasValues([null, 0])).toBe(true);
  });
});

describe("pace and derived stream zones", () => {
  it("parses and formats pace anchors as min/km text", () => {
    expect(parseZoneAnchorValue("pace", "5:30")).toBe(330);
    expect(parseZoneAnchorValue("pace", " 4:05 ")).toBe(245);
    expect(parseZoneAnchorValue("pace", "4:75")).toBeNull();
    expect(parseZoneAnchorValue("pace", "530")).toBeNull();
    expect(parseZoneAnchorValue("watts", "250")).toBe(250);
    expect(parseZoneAnchorValue("watts", "abc")).toBeNull();
    expect(formatZoneAnchorValue("pace", 330)).toBe("5:30");
    expect(formatZoneAnchorValue("watts", 250.5)).toBe("250.5");
    expect(formatPaceSeconds(3_725)).toBe("1:02:05");
    expect(convertZoneValueForDisplay("distance", 10, "imperial")).toBeCloseTo(
      6.2137,
      3,
    );
    expect(zoneDisplayUnit("distance", "imperial")).toBe("mi");
    expect(
      zoneRangeLabel(
        { stream: "distance", anchors: [5, 10], zoneNames: [] },
        1,
        "imperial",
      ),
    ).toBe("3.1–6.2 mi");
  });

  it("validates pace anchors fastest first and converts them to seconds", () => {
    const valid = validateZoneSetInput({
      name: "Run pace",
      stream: "pace",
      sport: "run",
      anchors: ["5:00", "5:30", "6:00"],
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) expect(valid.value.anchors).toEqual([300, 330, 360]);

    const reversed = validateZoneSetInput({
      name: "Run pace",
      stream: "pace",
      sport: "run",
      anchors: ["6:00", "5:30"],
    });
    expect(reversed.ok).toBe(false);
    if (!reversed.ok) expect(reversed.errors.anchors).toContain("slower");
  });

  it("reverses pace bands so zone 1 is the slowest", () => {
    const pace = makeSet({
      stream: "pace",
      anchors: [300, 330, 360, 390],
      zoneNames: [],
    });
    expect(zoneCount(pace)).toBe(5);
    expect(zoneBandAt(pace, 0)).toMatchObject({ min: 390, max: null });
    expect(zoneBandAt(pace, 2)).toMatchObject({ min: 330, max: 360 });
    expect(zoneBandAt(pace, 4)).toMatchObject({ min: null, max: 300 });
    expect(buildZonePrescription(pace, 0)).toBe("Z1 ≥ 6:30 min/km");
    expect(buildZonePrescription(pace, 4)).toBe("Z5 < 5:00 min/km");
    expect(zoneIndexForValue(pace, 420)).toBe(0);
    expect(zoneIndexForValue(pace, 350)).toBe(2);
    expect(zoneIndexForValue(pace, 300)).toBe(3);
    expect(zoneIndexForValue(pace, 290)).toBe(4);
    expect(zoneRangeLabel(pace, 2, "imperial")).toBe("8:51–9:39 min/mi");
  });

  it("computes distance, pace, stride, gradient, and climb values in anchor units", () => {
    expect(
      streamValuesForSet(
        makeStreams({ distance: [0, 1000, 5000, 10000] }),
        "distance",
      ),
    ).toEqual([0, 1, 5, 10]);

    const pace = streamValuesForSet(
      makeStreams({ speed: [2.5, 3, null, null] }),
      "pace",
    );
    expect(pace[0]).toBeCloseTo(400);
    expect(pace[1]).toBeCloseTo(333.33, 1);
    expect(pace[2]).toBeNull();

    const stride = streamValuesForSet(
      makeStreams({ speed: [3, 3, null, null], cadence: [180, 170, 180, null] }),
      "stride",
    );
    expect(stride[0]).toBeCloseTo(1);
    expect(stride[1]).toBeCloseTo(1.06, 2);
    expect(stride[2]).toBeNull();

    const hills = makeStreams({
      time: [0, 1, 2, 3],
      distance: [0, 10, 20, 30],
      altitude: [100, 102, 104, 106],
    });
    const gradient = streamValuesForSet(hills, "gradient");
    const climb = streamValuesForSet(hills, "climb");
    expect(gradient[0]).toBeNull();
    expect(gradient[1]).toBeCloseTo(20);
    expect(climb[1]).toBeCloseTo(7200);
  });
});

describe("custom zone workout targets", () => {
  it("copies a zone band into a portable target and round-trips it", () => {
    const target = customZoneTargetFromSet(makeSet(), 1);
    expect(target).toEqual({
      type: "custom_zone",
      setId: "sz-test",
      setName: "Power bands",
      stream: "watts",
      zoneIndex: 1,
      zoneName: "Endurance",
      zoneCount: 4,
      min: 150,
      max: 200,
    });
    const raw = serializeCustomZoneTarget(target);
    expect(parseCustomZoneTarget(raw)).toEqual(target);
    expect(customZoneTargetLabel(target)).toBe("Z2 150–200 W");

    const pace = makeSet({
      stream: "pace",
      anchors: [300, 330, 360, 390],
      zoneNames: [],
    });
    const paceTarget = customZoneTargetFromSet(pace, 4);
    expect(paceTarget).toMatchObject({
      zoneIndex: 4,
      zoneCount: 5,
      min: null,
      max: 300,
    });
    expect(customZoneTargetLabel(paceTarget)).toBe("Z5 < 5:00 min/km");
  });

  it("rejects broken or incomplete saved targets", () => {
    expect(parseCustomZoneTarget("")).toBeNull();
    expect(parseCustomZoneTarget("not json")).toBeNull();
    expect(
      parseCustomZoneTarget(JSON.stringify({ type: "custom_zone" })),
    ).toBeNull();
    const valid = serializeCustomZoneTarget(customZoneTargetFromSet(makeSet(), 0));
    expect(parseCustomZoneTarget(valid.replace('"zoneCount":4', '"zoneCount":1'))).toBeNull();
  });

  it("lists every stream choice with valid starter anchors", () => {
    expect(STREAM_ZONE_STREAMS).toHaveLength(11);
    expect(STREAM_ZONE_STREAMS).toEqual(
      expect.arrayContaining(["pace", "gradient", "climb", "stride", "distance"]),
    );
    for (const stream of STREAM_ZONE_STREAMS) {
      expect(STREAM_ZONE_META[stream].label.length).toBeGreaterThan(0);
      const anchors = DEFAULT_ZONE_ANCHORS[stream];
      expect(anchors.length).toBeGreaterThanOrEqual(1);
      expect(
        anchors.every((value, index) => index === 0 || value > anchors[index - 1]!),
      ).toBe(true);
    }
  });
});
