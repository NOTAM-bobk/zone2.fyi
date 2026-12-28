import { describe, expect, it } from "vitest";
import {
  EMPTY_ARCHIVE_STATE,
  MAX_ARCHIVE_ACTIVITIES,
  StravaArchiveError,
  archiveExportFilename,
  buildArchiveCsv,
  buildArchiveJson,
  extractArchiveFile,
  extractZipEntry,
  filterArchiveActivities,
  mergeArchiveActivities,
  normalizeStravaSport,
  parseArchiveDate,
  parseArchiveDuration,
  parseCsvText,
  parseStravaActivitiesCsv,
  parseStravaArchiveFile,
  parseStravaArchiveState,
  parseStravaArchiveZip,
  readZipDirectory,
  removeArchiveActivities,
  serializeStravaArchiveState,
  setArchiveVisibility,
  sortArchiveActivities,
  type ParsedArchiveActivity,
  type StravaArchiveState,
} from "@/lib/strava-archive";

/* -------------------------------------------------------------------------- */
/* Tiny ZIP writer for tests (stored and deflate entries)                     */
/* -------------------------------------------------------------------------- */

type TestZipEntry = {
  name: string;
  data?: Uint8Array;
  compressed?: Uint8Array;
  method?: 0 | 8;
  flags?: number;
};

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function buildZip(entries: TestZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const method = entry.method ?? 0;
    const payload = entry.compressed ?? entry.data ?? new Uint8Array();
    const uncompressedSize = entry.data?.byteLength ?? payload.byteLength;
    const flags = entry.flags ?? 0;

    const local = new Uint8Array(30 + name.byteLength);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, flags, true);
    localView.setUint16(8, method, true);
    localView.setUint32(18, payload.byteLength, true);
    localView.setUint32(22, uncompressedSize, true);
    localView.setUint16(26, name.byteLength, true);
    local.set(name, 30);

    const centralHeader = new Uint8Array(46 + name.byteLength);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, flags, true);
    centralView.setUint16(10, method, true);
    centralView.setUint32(20, payload.byteLength, true);
    centralView.setUint32(24, uncompressedSize, true);
    centralView.setUint16(28, name.byteLength, true);
    centralView.setUint32(42, offset, true);
    centralHeader.set(name, 46);

    parts.push(local, payload);
    central.push(centralHeader);
    offset += local.byteLength + payload.byteLength;
  }

  const centralBytes = concat(central);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralBytes.byteLength, true);
  eocdView.setUint32(16, offset, true);

  return concat([...parts, centralBytes, eocd]);
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(data)])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const CSV_TEXT = [
  "Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Max Heart Rate,Relative Effort,Commute,Filename,Average Heart Rate,Moving Time,Activity Private Note",
  '1001,"Jan 5, 2024, 7:30:00 AM","Morning run, easy","Run","Felt ""great"", relaxed",0:45:30,10000.0,165,54,false,activities/1001.fit.gz,142,0:44:10,"Note with',
  'a new line"',
  '1002,2024-01-06T08:15:00Z,Commute ride,"E-Bike Ride",,0:20:00,6500,140,18,true,activities/1002.fit.gz,120,0:19:30,',
  '1001,"Jan 5, 2024, 7:30:00 AM",Duplicate row,"Run",,0:45:30,10000,165,54,false,,142,0:44:10,',
  '1003,"Feb 2, 2024, 6:00:00 PM",Trail adventure,"Trail Run",,1:30:00,15000,,,false,,,1:28:00,',
].join("\r\n");

function parsedRow(overrides: Partial<ParsedArchiveActivity> = {}): ParsedArchiveActivity {
  return {
    id: "a1",
    name: "Morning run",
    sport: "Run",
    activityType: "Run",
    startedAt: "2024-01-05T07:30:00.000Z",
    startDateLocal: "2024-01-05T07:30:00",
    distanceMeters: 10_000,
    movingTimeSeconds: 2_700,
    elapsedTimeSeconds: 2_800,
    averageHeartRate: 142,
    maxHeartRate: 165,
    relativeEffort: 54,
    commute: false,
    description: null,
    privateNote: null,
    filename: "activities/a1.fit.gz",
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* CSV parsing and export mapping                                             */
/* -------------------------------------------------------------------------- */

describe("parseCsvText", () => {
  it("handles quoted fields, escaped quotes, and embedded newlines", () => {
    const rows = parseCsvText(CSV_TEXT);
    expect(rows).toHaveLength(5);
    expect(rows[1]).toHaveLength(14);
    expect(rows[1]![2]).toBe("Morning run, easy");
    expect(rows[1]![4]).toBe('Felt "great", relaxed');
    expect(rows[1]![13]).toBe("Note with\na new line");
    expect(rows[3]![2]).toBe("Duplicate row");
  });

  it("handles BOM and semicolon separators", () => {
    const rows = parseCsvText("\uFEFFname;distance\nRun;5000\n\n");
    expect(rows).toEqual([
      ["name", "distance"],
      ["Run", "5000"],
    ]);
  });

  it("handles tab separators", () => {
    const rows = parseCsvText("a\tb\n1\t2\n");
    expect(rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

describe("parseStravaActivitiesCsv", () => {
  it("maps Strava columns and skips duplicate activity rows", () => {
    const result = parseStravaActivitiesCsv(CSV_TEXT);
    expect(result.activities).toHaveLength(3);
    expect(result.skipped).toBe(1);
    const [first, second, third] = result.activities as [
      ParsedArchiveActivity,
      ParsedArchiveActivity,
      ParsedArchiveActivity,
    ];
    expect(first.id).toBe("1001");
    expect(first.name).toBe("Morning run, easy");
    expect(first.sport).toBe("Run");
    expect(first.activityType).toBe("Run");
    expect(first.description).toBe('Felt "great", relaxed');
    expect(first.distanceMeters).toBe(10_000);
    expect(first.elapsedTimeSeconds).toBe(2_730);
    expect(first.movingTimeSeconds).toBe(2_650);
    expect(first.averageHeartRate).toBe(142);
    expect(first.maxHeartRate).toBe(165);
    expect(first.relativeEffort).toBe(54);
    expect(first.commute).toBe(false);
    expect(first.filename).toBe("activities/1001.fit.gz");
    expect(first.startDateLocal).toBe("2024-01-05T07:30:00");
    expect(first.privateNote).toBe("Note with\na new line");

    expect(second.id).toBe("1002");
    expect(second.sport).toBe("EBikeRide");
    expect(second.commute).toBe(true);
    expect(second.startedAt).toBe("2024-01-06T08:15:00.000Z");
    expect(second.movingTimeSeconds).toBe(1_170);

    expect(third.id).toBe("1003");
    expect(third.sport).toBe("TrailRun");
    expect(third.averageHeartRate).toBeNull();
    expect(third.relativeEffort).toBeNull();
    expect(third.movingTimeSeconds).toBe(5_280);
  });

  it("accepts a valid CSV without an Activity ID column", () => {
    const csv = [
      "Activity Date,Activity Name,Activity Type,Distance,Elapsed Time",
      "2024-03-01T07:00:00Z,Lunch run,Run,8000,0:40:00",
      "2024-03-02T07:00:00Z,Lunch run,Run,8200,0:41:00",
    ].join("\n");
    const result = parseStravaActivitiesCsv(csv);
    expect(result.activities).toHaveLength(2);
    expect(result.activities[0]!.id).not.toBe(result.activities[1]!.id);
    expect(result.activities[0]!.id.startsWith("archive-")).toBe(true);
    expect(result.activities[0]!.distanceMeters).toBe(8_000);
  });

  it("rejects a CSV that is not a Strava activities export", () => {
    expect(() => parseStravaActivitiesCsv("foo,bar\n1,2\n")).toThrowError(
      /does not look like a Strava activities export/,
    );
    expect(() => parseStravaActivitiesCsv("")).toThrowError(/empty/);
  });
});

describe("parsing helpers", () => {
  it("parses durations in h:mm:ss, m:ss, and seconds", () => {
    expect(parseArchiveDuration("1:02:03")).toBe(3_723);
    expect(parseArchiveDuration("45:12")).toBe(2_712);
    expect(parseArchiveDuration("2,700.4")).toBe(2_700);
    expect(parseArchiveDuration("0:45:30")).toBe(2_730);
    expect(parseArchiveDuration("")).toBeNull();
    expect(parseArchiveDuration("nope")).toBeNull();
    expect(parseArchiveDuration("-5:00")).toBeNull();
  });

  it("parses ISO, space-separated, and month-name dates", () => {
    const iso = parseArchiveDate("2024-01-06T08:15:00Z");
    expect(iso.startedAt).toBe("2024-01-06T08:15:00.000Z");
    expect(iso.startDateLocal).toMatch(/^\d{4}-\d{2}-\d{2}T08:15:00$/);

    const spaced = parseArchiveDate("2024-01-05 16:12:34");
    expect(spaced.startedAt).not.toBeNull();
    expect(spaced.startDateLocal).toBe("2024-01-05T16:12:34");

    const named = parseArchiveDate("Jan 5, 2024, 4:12:34 PM");
    expect(named.startDateLocal).toBe("2024-01-05T16:12:34");

    expect(parseArchiveDate("not a date")).toEqual({
      startedAt: null,
      startDateLocal: null,
    });
  });

  it("maps Strava sport names to app sport types", () => {
    expect(normalizeStravaSport("Trail Run")).toBe("TrailRun");
    expect(normalizeStravaSport("Gravel Ride")).toBe("GravelRide");
    expect(normalizeStravaSport("High Intensity Interval Training")).toBe("Workout");
    expect(normalizeStravaSport("Weight Training")).toBe("WeightTraining");
    expect(normalizeStravaSport("")).toBe("Other");
    expect(normalizeStravaSport("Stand Up Paddling")).toBe("StandUpPaddling");
  });
});

/* -------------------------------------------------------------------------- */
/* ZIP reader                                                                 */
/* -------------------------------------------------------------------------- */

describe("ZIP reader", () => {
  it("reads stored entries and extracts their bytes", async () => {
    const encoder = new TextEncoder();
    const zip = buildZip([
      { name: "activities.csv", data: encoder.encode("a,b\n1,2\n") },
      { name: "activities/1001.fit.gz", data: new Uint8Array([1, 2, 3, 4]) },
      { name: "folder/", data: new Uint8Array() },
    ]);
    const directory = readZipDirectory(zip);
    expect(directory.entries.map((entry) => entry.path)).toEqual([
      "activities.csv",
      "activities/1001.fit.gz",
    ]);
    const fileEntry = directory.entries[1]!;
    const bytes = await extractZipEntry(zip, fileEntry);
    expect([...bytes]).toEqual([1, 2, 3, 4]);
  });

  it("extracts deflate-compressed entries", async () => {
    const encoder = new TextEncoder();
    const text = encoder.encode("Activity ID,Activity Name\n1,Deflated run\n");
    const compressed = await deflateRaw(text);
    const zip = buildZip([
      { name: "activities.csv", data: text, compressed, method: 8 },
    ]);
    const directory = readZipDirectory(zip);
    expect(directory.entries[0]!.method).toBe(8);
    const bytes = await extractZipEntry(zip, directory.entries[0]!);
    expect(new TextDecoder().decode(bytes)).toBe(
      "Activity ID,Activity Name\n1,Deflated run\n",
    );
  });

  it("skips password-protected and unsafe paths and reports them", () => {
    const zip = buildZip([
      { name: "../evil.fit", data: new Uint8Array([1]) },
      { name: "activities/secret.fit", data: new Uint8Array([1]), flags: 1 },
      { name: "activities/ok.fit", data: new Uint8Array([2]) },
    ]);
    const directory = readZipDirectory(zip);
    expect(directory.entries.map((entry) => entry.path)).toEqual([
      "activities/ok.fit",
    ]);
    expect(directory.warnings.join(" ")).toMatch(/password-protected/);
  });

  it("rejects ZIP64 archives and junk files gracefully", () => {
    const zip = buildZip([{ name: "a.txt", data: new Uint8Array([1]) }]);
    zip[zip.byteLength - 22 + 10] = 0xff;
    zip[zip.byteLength - 22 + 11] = 0xff;
    try {
      readZipDirectory(zip);
      throw new Error("expected a ZIP64 error");
    } catch (error) {
      expect(error).toBeInstanceOf(StravaArchiveError);
      expect((error as StravaArchiveError).code).toBe("zip64");
    }
    expect(() => readZipDirectory(new Uint8Array([1, 2, 3]))).toThrowError(
      /not a valid ZIP/,
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Archive parsing                                                            */
/* -------------------------------------------------------------------------- */

describe("parseStravaArchiveZip and parseStravaArchiveFile", () => {
  it("reads activities.csv and matches activity files inside the ZIP", async () => {
    const encoder = new TextEncoder();
    const csvBytes = encoder.encode(CSV_TEXT);
    const fitBytes = new Uint8Array([10, 20, 30]);
    const zip = buildZip([
      { name: "activities.csv", data: csvBytes },
      { name: "activities/1001.fit.gz", data: fitBytes },
      { name: "activities/1002.fit.gz", data: new Uint8Array([9]) },
      { name: "activities/unmatched.gpx", data: new Uint8Array([8]) },
      { name: "media/photo.jpg", data: new Uint8Array([7]) },
    ]);
    const parsed = await parseStravaArchiveZip(zip);
    expect(parsed.activities).toHaveLength(3);
    expect(parsed.files.map((file) => file.name)).toEqual([
      "1001.fit.gz",
      "1002.fit.gz",
      "unmatched.gpx",
    ]);
    expect(parsed.files[0]!.activityId).toBe("1001");
    expect(parsed.files[1]!.activityId).toBe("1002");
    expect(parsed.files[2]!.activityId).toBeNull();
    expect(parsed.matchedFileCount).toBe(2);
    const extracted = await extractArchiveFile(parsed, parsed.files[0]!);
    expect([...extracted]).toEqual([10, 20, 30]);
  });

  it("matches files named after the activity id when the CSV has no filename", async () => {
    const encoder = new TextEncoder();
    const zip = buildZip([
      {
        name: "activities.csv",
        data: encoder.encode(
          "Activity ID,Activity Name,Activity Type,Activity Date\n555,Evening ride,Ride,2024-04-01T18:00:00Z\n",
        ),
      },
      { name: "activities/555.gpx", data: encoder.encode("<gpx/>") },
    ]);
    const parsed = await parseStravaArchiveZip(zip);
    expect(parsed.files).toHaveLength(1);
    expect(parsed.files[0]!.activityId).toBe("555");
    expect(parsed.matchedFileCount).toBe(1);
  });

  it("rejects a ZIP without a CSV file", async () => {
    const zip = buildZip([{ name: "readme.txt", data: new Uint8Array([1]) }]);
    await expect(parseStravaArchiveZip(zip)).rejects.toMatchObject({
      code: "no_activities",
    });
  });

  it("accepts a plain activities.csv file and rejects other files", async () => {
    const csv = new TextEncoder().encode(CSV_TEXT);
    const parsed = await parseStravaArchiveFile("activities.csv", csv);
    expect(parsed.activities).toHaveLength(3);
    expect(parsed.files).toEqual([]);
    expect(parsed.zipBytes).toBeNull();
    await expect(
      parseStravaArchiveFile("export.tar", new Uint8Array([1])),
    ).rejects.toMatchObject({ code: "unsupported" });
  });
});

/* -------------------------------------------------------------------------- */
/* Storage, visibility, filters, and export                                   */
/* -------------------------------------------------------------------------- */

describe("archive state", () => {
  const now = "2024-06-01T10:00:00.000Z";

  it("merges rows, keeps existing visibility, and updates details", () => {
    const first = mergeArchiveActivities(
      EMPTY_ARCHIVE_STATE,
      [parsedRow(), parsedRow({ id: "a2", startedAt: "2024-02-01T07:00:00.000Z" })],
      now,
    );
    expect(first.added).toBe(2);
    expect(first.updated).toBe(0);
    expect(first.state.activities[0]!.id).toBe("a2");
    expect(first.state.activities[1]!.visibility).toBe("self");

    const shared = setArchiveVisibility(first.state, "a1", "coach", now);
    const second = mergeArchiveActivities(
      shared,
      [parsedRow({ name: "Renamed run", distanceMeters: 10_500 })],
      "2024-07-01T10:00:00.000Z",
    );
    expect(second.added).toBe(0);
    expect(second.updated).toBe(1);
    expect(second.state.activities).toHaveLength(2);
    const updated = second.state.activities.find((row) => row.id === "a1")!;
    expect(updated.name).toBe("Renamed run");
    expect(updated.distanceMeters).toBe(10_500);
    expect(updated.visibility).toBe("coach");
    expect(updated.importedAt).toBe(now);
  });

  it("caps the stored archive at the newest activities", () => {
    const incoming: ParsedArchiveActivity[] = Array.from(
      { length: MAX_ARCHIVE_ACTIVITIES + 5 },
      (_, index) =>
        parsedRow({
          id: `id-${index}`,
          startedAt: new Date(Date.UTC(2020, 0, 1) + index * 86_400_000).toISOString(),
        }),
    );
    const merged = mergeArchiveActivities(EMPTY_ARCHIVE_STATE, incoming, now);
    expect(merged.state.activities).toHaveLength(MAX_ARCHIVE_ACTIVITIES);
    expect(merged.state.activities[0]!.id).toBe(`id-${MAX_ARCHIVE_ACTIVITIES + 4}`);
  });

  it("sets visibility, removes rows, and ignores unknown ids", () => {
    const merged = mergeArchiveActivities(
      EMPTY_ARCHIVE_STATE,
      [parsedRow(), parsedRow({ id: "a2" })],
      now,
    ).state;
    const linked = setArchiveVisibility(merged, "a1", "link", now);
    expect(linked.activities.find((row) => row.id === "a1")!.visibility).toBe("link");
    expect(setArchiveVisibility(merged, "missing", "link", now)).toBe(merged);
    const removed = removeArchiveActivities(linked, ["a1"], now);
    expect(removed.activities.map((row) => row.id)).toEqual(["a2"]);
    expect(removeArchiveActivities(linked, ["missing"], now)).toBe(linked);
  });

  it("sorts newest first and drops bad saved rows without throwing", () => {
    const sorted = sortArchiveActivities([
      { ...parsedRow({ id: "old", startedAt: "2023-01-01T00:00:00.000Z" }), visibility: "self", importedAt: now },
      { ...parsedRow({ id: "none", startedAt: null, startDateLocal: null }), visibility: "self", importedAt: now },
      { ...parsedRow({ id: "new", startedAt: "2024-12-01T00:00:00.000Z" }), visibility: "self", importedAt: now },
    ]);
    expect(sorted.map((row) => row.id)).toEqual(["new", "old", "none"]);

    const state: StravaArchiveState = {
      version: 1,
      activities: [
        { ...parsedRow(), visibility: "coach", importedAt: now },
        { id: "bad", name: "" } as never,
      ],
      updatedAt: now,
    };
    const parsed = parseStravaArchiveState(serializeStravaArchiveState(state));
    expect(parsed.activities).toHaveLength(1);
    expect(parsed.activities[0]!.visibility).toBe("coach");
    expect(parseStravaArchiveState("not json").activities).toEqual([]);
    expect(parseStravaArchiveState(null).activities).toEqual([]);
    expect(parseStravaArchiveState(JSON.stringify({ version: 2 })).activities).toEqual([]);
  });
});

describe("filters and export", () => {
  const now = "2024-06-01T10:00:00.000Z";
  const rows = mergeArchiveActivities(
    EMPTY_ARCHIVE_STATE,
    [
      parsedRow({ id: "r1", name: "Morning run" }),
      parsedRow({
        id: "r2",
        name: "Commute ride",
        sport: "EBikeRide",
        activityType: "E-Bike Ride",
        commute: true,
      }),
      parsedRow({ id: "r3", name: "Pool swim", sport: "Swim", activityType: "Swim" }),
    ],
    now,
  ).state;
  const shared = setArchiveVisibility(rows, "r2", "link", now);

  it("filters by search text and sport group", () => {
    expect(
      filterArchiveActivities(shared.activities, { search: "ride" }).map((row) => row.id),
    ).toEqual(["r2"]);
    expect(
      filterArchiveActivities(shared.activities, { sportGroup: "run" }).map((row) => row.id),
    ).toEqual(["r1"]);
    expect(
      filterArchiveActivities(shared.activities, { sportGroup: "swim", search: "pool" }).map(
        (row) => row.id,
      ),
    ).toEqual(["r3"]);
    expect(filterArchiveActivities(shared.activities)).toHaveLength(3);
  });

  it("builds CSV with headers, escaping, and visibility labels", () => {
    const csv = buildArchiveCsv([
      {
        ...shared.activities.find((row) => row.id === "r2")!,
        name: 'Ride, "fast"',
      },
    ]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toContain("Activity ID,Date,Name,Sport");
    expect(lines[0]).toContain("Visibility");
    expect(lines[1]).toContain('"Ride, ""fast"""');
    expect(lines[1]).toContain("Anyone with link");
    expect(lines[1]).toContain("E-Bike Ride");
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("builds JSON and dated file names", () => {
    const json = JSON.parse(buildArchiveJson(shared.activities)) as {
      source: string;
      count: number;
      activities: StravaArchiveActivity[];
    };
    expect(json.source).toBe("strava-archive");
    expect(json.count).toBe(3);
    expect(json.activities[0]!.visibility).toBeDefined();
    expect(archiveExportFilename("csv", new Date(2024, 0, 9))).toBe(
      "strava-archive-2024-01-09.csv",
    );
    expect(archiveExportFilename("json", new Date(2024, 0, 9))).toBe(
      "strava-archive-2024-01-09.json",
    );
  });
});

type StravaArchiveActivity = StravaArchiveState["activities"][number];
