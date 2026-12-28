import { describe, expect, it } from "vitest";
import type { ActivityStreams } from "@/lib/intervals/types";
import {
  STREAM_OVERRIDES_MAX,
  applyCsvToStreams,
  describeStreamOverride,
  detectCsvDelimiter,
  formatFieldList,
  parseStreamCsv,
  parseStreamOverrides,
  removeStreamOverride,
  resolveEffectiveStreams,
  serializeStreamOverrides,
  splitCsvCells,
  summarizeStreams,
  upsertStreamOverride,
  type StreamOverride,
} from "@/lib/stream-csv";

function makeStreams(length: number): ActivityStreams {
  const time = Array.from({ length }, (_, index) => index);
  return {
    originalLength: length,
    time,
    distance: Array.from({ length }, (_, index) => index * 3),
    watts: Array.from({ length }, () => 200),
    heartrate: Array.from({ length }, (_, index) => 140 + (index % 5)),
    speed: Array.from({ length }, () => 3),
    cadence: Array.from({ length }, () => 88),
    altitude: new Array<number | null>(length).fill(10),
    temp: new Array<number | null>(length).fill(20),
    latitude: new Array<number | null>(length).fill(null),
    longitude: new Array<number | null>(length).fill(null),
  };
}

describe("CSV splitting and delimiters", () => {
  it("detects comma, semicolon, and tab delimiters", () => {
    expect(detectCsvDelimiter("time,watts\n0,200")).toBe(",");
    expect(detectCsvDelimiter("time;watts\n0;200")).toBe(";");
    expect(detectCsvDelimiter("time\twatts\n0\t200")).toBe("\t");
    // Commas inside quoted headers do not count.
    expect(detectCsvDelimiter('"time, s";watts\n0;200')).toBe(";");
  });

  it("splits quoted cells with commas, escaped quotes, and CRLF", () => {
    const rows = splitCsvCells('name,note\r\n"Ride, easy","said ""hi"""\r\n', ",");
    expect(rows).toEqual([
      ["name", "note"],
      ["Ride, easy", 'said "hi"'],
    ]);
  });
});

describe("parseStreamCsv", () => {
  it("maps header aliases and parses numeric values", () => {
    const result = parseStreamCsv(
      "Time (s);Power (W);Heart Rate (bpm);Cadence;Elevation (m);Temp (C);Latitude;Longitude\n0;210;142;90;12;21.5;52.1;-1.2\n1;215;;91;12.4;21.5;;\n",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.delimiter).toBe(";");
    expect(result.data.columns).toEqual([
      "time",
      "watts",
      "heartrate",
      "cadence",
      "altitude",
      "temp",
      "latitude",
      "longitude",
    ]);
    expect(result.data.rowCount).toBe(2);
    expect(result.data.rows[0]).toMatchObject({
      time: 0,
      watts: 210,
      heartrate: 142,
      cadence: 90,
      altitude: 12,
      temp: 21.5,
      latitude: 52.1,
      longitude: -1.2,
    });
    expect(result.data.rows[1]).toMatchObject({
      time: 1,
      watts: 215,
      heartrate: null,
      cadence: 91,
      latitude: null,
    });
    expect(result.data.warnings).toEqual([]);
  });

  it("accepts a BOM, tabs, blank lines, and extra unknown columns", () => {
    const result = parseStreamCsv(
      "\uFEFFtime\twatts\tname\tnotes\n0\t200\tRide\tEasy\n\n1\t205\tRide\tSteady\n",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.rowCount).toBe(2);
    expect(result.data.rows[1]?.watts).toBe(205);
    expect(
      result.data.warnings.some((warning) =>
        warning.includes("Ignored unknown columns"),
      ),
    ).toBe(true);
  });

  it("warns about invalid values and out-of-range coordinates", () => {
    const result = parseStreamCsv(
      "time,watts,lat,lon\n0,abc,95,10\n1,200,45,200\n",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.rows[0]).toMatchObject({
      watts: null,
      latitude: null,
      longitude: 10,
    });
    expect(result.data.rows[1]).toMatchObject({
      watts: 200,
      latitude: 45,
      longitude: null,
    });
    expect(result.data.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it("rejects empty files, unknown headers, and missing data rows", () => {
    expect(parseStreamCsv("   ").ok).toBe(false);
    const unknown = parseStreamCsv("foo,bar\n1,2\n");
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error).toContain("No recognized stream columns");
    const headerOnly = parseStreamCsv("time,watts\n");
    expect(headerOnly.ok).toBe(false);
    if (!headerOnly.ok) expect(headerOnly.error).toContain("no data rows");
  });

  it("rejects oversized CSV text", () => {
    const huge = `time,watts\n0,${"1".repeat(2_000_010)}`;
    const result = parseStreamCsv(huge);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("too large");
  });
});

describe("applyCsvToStreams", () => {
  it("merges by time without touching other fields", () => {
    const base = makeStreams(10);
    const parsed = parseStreamCsv("time,watts\n2,260\n4,270\n");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const result = applyCsvToStreams(base, parsed.data, { mode: "merge" });
    expect(result.matchedSamples).toBe(2);
    expect(result.updatedFields).toEqual(["watts"]);
    expect(result.streams.watts[2]).toBe(260);
    expect(result.streams.watts[4]).toBe(270);
    expect(result.streams.watts[3]).toBe(200);
    // Heart rate and distance stay as they were.
    expect(result.streams.heartrate).toEqual(base.heartrate);
    expect(result.streams.distance).toEqual(base.distance);
    expect(result.streams.originalLength).toBe(10);
  });

  it("aligns time rows to the nearest sample within tolerance", () => {
    const base = makeStreams(5);
    base.time = [0, 2, 4, 6, 8];
    const parsed = parseStreamCsv("time,heartrate\n2.4,150\n5.8,155\n");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const result = applyCsvToStreams(base, parsed.data, { mode: "merge" });
    expect(result.matchedSamples).toBe(2);
    // Samples 2 and 8 are too far from any CSV time; they stay unchanged.
    expect(result.streams.heartrate).toEqual([140, 150, 142, 155, 144]);
  });

  it("warns and changes nothing when no time rows match", () => {
    const base = makeStreams(4);
    const parsed = parseStreamCsv("time,watts\n5000,300\n");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const result = applyCsvToStreams(base, parsed.data, { mode: "merge" });
    expect(result.matchedSamples).toBe(0);
    expect(result.updatedFields).toEqual([]);
    expect(result.streams.watts).toEqual(base.watts);
    expect(result.warnings[0]).toContain("No CSV rows matched");
  });

  it("merges by index when there is no time column", () => {
    const base = makeStreams(4);
    const parsed = parseStreamCsv("watts,cadence\n250,95\n255,\n");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const result = applyCsvToStreams(base, parsed.data, { mode: "merge" });
    expect(result.matchedSamples).toBe(2);
    expect(result.updatedFields).toEqual(["watts", "cadence"]);
    expect(result.streams.watts.slice(0, 3)).toEqual([250, 255, 200]);
    expect(result.streams.cadence.slice(0, 2)).toEqual([95, 88]);
  });

  it("warns about extra rows in index merge mode", () => {
    const base = makeStreams(2);
    const parsed = parseStreamCsv("watts\n210\n220\n230\n240\n");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const result = applyCsvToStreams(base, parsed.data, { mode: "merge" });
    expect(result.streams.watts).toEqual([210, 220]);
    expect(result.warnings[0]).toContain("2 CSV rows are beyond");
  });

  it("replaces streams with CSV data and fills gaps", () => {
    const base = makeStreams(4);
    const parsed = parseStreamCsv(
      "time,watts,heartrate,lat,lon\n0,300,150,52.1,4.3\n2,,152,52.2,4.4\n5,310,,,\n",
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const result = applyCsvToStreams(base, parsed.data, { mode: "replace" });
    expect(result.matchedSamples).toBe(3);
    expect(result.streams.originalLength).toBe(3);
    expect(result.streams.time).toEqual([0, 2, 5]);
    expect(result.streams.watts).toEqual([300, null, 310]);
    expect(result.streams.heartrate).toEqual([150, 152, null]);
    expect(result.streams.latitude).toEqual([52.1, 52.2, null]);
    expect(result.streams.longitude).toEqual([4.3, 4.4, null]);
    expect(result.streams.distance).toEqual([null, null, null]);
    expect(result.streams.altitude).toEqual([null, null, null]);
    expect(result.updatedFields).toEqual([
      "time",
      "watts",
      "heartrate",
      "latitude",
      "longitude",
    ]);
  });

  it("fills missing time values in replace mode", () => {
    const parsed = parseStreamCsv("time,watts\n,200\n4,210\n,220\n");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const result = applyCsvToStreams(null, parsed.data, { mode: "merge" });
    expect(result.streams.time).toEqual([3, 4, 5]);
    expect(result.warnings[0]).toContain("no stream data");
  });

  it("uses index time when replacing without a time column", () => {
    const parsed = parseStreamCsv("heartrate\n141\n142\n143\n");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const result = applyCsvToStreams(makeStreams(2), parsed.data, {
      mode: "replace",
    });
    expect(result.streams.time).toEqual([0, 1, 2]);
    expect(result.streams.originalLength).toBe(3);
    expect(result.updatedFields).toEqual(["heartrate"]);
  });
});

describe("summaries and field labels", () => {
  it("counts usable samples per field", () => {
    const streams = makeStreams(5);
    streams.watts[1] = null;
    streams.heartrate[2] = null;
    streams.latitude[0] = 52;
    const summary = summarizeStreams(streams);
    expect(summary.samples).toBe(5);
    const count = (key: string) =>
      summary.fields.find((field) => field.key === key)?.count;
    expect(count("watts")).toBe(4);
    expect(count("heartrate")).toBe(4);
    expect(count("latitude")).toBe(1);
    expect(count("longitude")).toBe(0);
    expect(summarizeStreams(null)).toEqual({ samples: 0, fields: [] });
  });

  it("formats field lists in plain words", () => {
    expect(formatFieldList(["watts"])).toBe("power");
    expect(formatFieldList(["watts", "heartrate"])).toBe("power and heart rate");
    expect(formatFieldList(["time", "watts", "heartrate"])).toBe(
      "time, power, and heart rate",
    );
    expect(formatFieldList([])).toBe("no fields");
  });
});

describe("override storage", () => {
  function entry(activityId: string, updatedAt = "2026-12-28T10:00:00.000Z"): StreamOverride {
    return {
      activityId,
      fields: ["watts", "heartrate"],
      streams: makeStreams(3),
      updatedAt,
    };
  }

  it("round-trips serialized overrides and drops bad entries", () => {
    const list = [entry("a"), entry("b")];
    const raw = serializeStreamOverrides(list);
    expect(parseStreamOverrides(raw)).toHaveLength(2);
    expect(parseStreamOverrides(raw)[0]?.activityId).toBe("a");
    expect(parseStreamOverrides("not json")).toEqual([]);
    expect(parseStreamOverrides(null)).toEqual([]);

    const mixed = JSON.stringify({
      version: 1,
      entries: [
        { activityId: "", streams: {}, updatedAt: "" },
        entry("c"),
        { ...entry("d"), streams: { ...makeStreams(2), time: [0, "x"] } },
        { ...entry("c"), updatedAt: "2026-12-29T00:00:00.000Z" },
      ],
    });
    const parsed = parseStreamOverrides(mixed);
    expect(parsed.map((item) => item.activityId)).toEqual(["c"]);
    expect(parsed[0]?.updatedAt).toBe("2026-12-28T10:00:00.000Z");
  });

  it("upserts newest first and keeps the cap", () => {
    let list: StreamOverride[] = [];
    for (let index = 0; index < STREAM_OVERRIDES_MAX + 3; index += 1) {
      list = upsertStreamOverride(list, entry(`activity-${index}`));
    }
    expect(list).toHaveLength(STREAM_OVERRIDES_MAX);
    expect(list[0]?.activityId).toBe(
      `activity-${STREAM_OVERRIDES_MAX + 2}`,
    );
    expect(list.some((item) => item.activityId === "activity-0")).toBe(false);

    const updated = upsertStreamOverride(list, entry("activity-10", "2026-12-30T00:00:00.000Z"));
    expect(updated).toHaveLength(STREAM_OVERRIDES_MAX);
    expect(updated[0]?.activityId).toBe("activity-10");
    expect(updated[0]?.updatedAt).toBe("2026-12-30T00:00:00.000Z");
    expect(
      updated.filter((item) => item.activityId === "activity-10"),
    ).toHaveLength(1);
  });

  it("removes one override and resolves effective streams", () => {
    const list = [entry("a"), entry("b")];
    expect(removeStreamOverride(list, "a").map((item) => item.activityId)).toEqual([
      "b",
    ]);
    expect(removeStreamOverride(list, "missing")).toEqual(list);
    expect(resolveEffectiveStreams(makeStreams(2), null)?.time).toEqual([0, 1]);
    expect(resolveEffectiveStreams(makeStreams(2), entry("a"))?.time).toEqual([
      0, 1, 2,
    ]);
    expect(resolveEffectiveStreams(null, entry("a"))?.originalLength).toBe(3);
    expect(describeStreamOverride(entry("a"))).toBe(
      "power and heart rate · 3 samples",
    );
  });
});
