import { describe, expect, it } from "vitest";
import {
  convertActivityFile,
  defaultConvertTarget,
} from "@/lib/activity-files/convert";
import {
  buildCreatorActivityFromForm,
  CREATOR_SPORTS,
  routeDistanceMeters,
  type CreatorFormValues,
  type CreatorRoutePoint,
} from "@/lib/activity-files/creator";
import {
  ActivityExportError,
  activityFileBaseName,
  formatFileSize,
  hasGpsTrack,
  writeActivityFile,
  writeFitActivity,
  writeGpxActivity,
  writeIcsActivity,
  writeTcxActivity,
  type ExportActivity,
  type ExportPoint,
} from "@/lib/activity-files/export";
import { parseActivityFile } from "@/lib/activity-files/parse";
import { gzipBytes } from "@/lib/activity-files/streams";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const START = Date.UTC(2026, 11, 20, 7, 0, 0);

function fixturePoints(): ExportPoint[] {
  return Array.from({ length: 11 }, (_, index) => ({
    timeMs: START + index * 1_000,
    lat: 40 + index * 0.0001,
    lon: -105 - index * 0.0001,
    altitudeMeters: 1_600 + index,
    distanceMeters: index * 10,
    speedMps: 3,
    heartRate: 140 + index,
    cadence: 85,
    powerWatts: 250,
    temperatureC: 12,
  }));
}

function fixtureActivity(
  overrides: Partial<ExportActivity> = {},
): ExportActivity {
  return {
    title: "Foothills tempo",
    sport: "TrailRun",
    startMs: START,
    localStart: "2026-12-20T07:00:00",
    durationSeconds: 10,
    distanceMeters: 100,
    averageHeartRate: 145,
    maxHeartRate: 150,
    averagePowerWatts: 250,
    maxPowerWatts: 250,
    calories: 30,
    elevationGainMeters: 10,
    notes: null,
    points: fixturePoints(),
    ...overrides,
  };
}

function indoorActivity(): ExportActivity {
  return fixtureActivity({
    points: fixturePoints().map((point) => ({
      ...point,
      lat: null,
      lon: null,
    })),
  });
}

describe("activity file writers", () => {
  it("writes a FIT activity that parses back with records and summary", async () => {
    const bytes = writeFitActivity(fixtureActivity());

    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe(".FIT");
    const parsed = await parseActivityFile({ bytes, fileName: "foothills.fit" });

    expect(parsed.format).toBe("fit");
    expect(parsed.sport).toBe("TrailRun");
    expect(parsed.title).toBe("Morning Trail Run");
    expect(parsed.startedAt).toBe("2026-12-20T07:00:00.000Z");
    expect(parsed.startedAtLocal).toBe("2026-12-20T07:00:00");
    expect(parsed.durationSeconds).toBe(10);
    expect(parsed.distanceMeters).toBe(100);
    expect(parsed.averageHeartRate).toBe(145);
    expect(parsed.maxHeartRate).toBe(150);
    expect(parsed.averagePowerWatts).toBe(250);
    expect(parsed.maxPowerWatts).toBe(250);
    expect(parsed.elevationGainMeters).toBe(10);
    expect(parsed.calories).toBe(30);
    expect(parsed.sampleCount).toBe(11);
    expect(parsed.streams.heartrate[0]).toBe(140);
    expect(parsed.streams.cadence[0]).toBe(85);
    expect(parsed.streams.temp[0]).toBe(12);
    expect(parsed.streams.distance[10]).toBe(100);
    expect(parsed.streams.latitude[0]).toBeCloseTo(40, 5);
    expect(parsed.streams.longitude[10]).toBeCloseTo(-105.001, 5);
  });

  it("maps every creator sport to a readable FIT sport pair", async () => {
    for (const sport of CREATOR_SPORTS) {
      const bytes = writeFitActivity(fixtureActivity({ sport: sport.id }));
      const parsed = await parseActivityFile({
        bytes,
        fileName: `${sport.id}.fit`,
      });
      expect(parsed.sport).toBe(sport.id);
    }
  });

  it("writes GPX with heart rate, cadence, temperature, power, and route", async () => {
    const xml = writeGpxActivity(fixtureActivity());
    const parsed = await parseActivityFile({
      bytes: encoder.encode(xml),
      fileName: "foothills.gpx",
    });

    expect(parsed.format).toBe("gpx");
    expect(parsed.title).toBe("Foothills tempo");
    expect(parsed.sport).toBe("TrailRun");
    expect(parsed.startedAt).toBe("2026-12-20T07:00:00.000Z");
    expect(parsed.durationSeconds).toBe(10);
    expect(parsed.averageHeartRate).toBe(145);
    expect(parsed.maxHeartRate).toBe(150);
    expect(parsed.averagePowerWatts).toBe(250);
    expect(parsed.elevationGainMeters).toBe(10);
    expect(parsed.sampleCount).toBe(11);
    expect(parsed.streams.latitude[0]).toBeCloseTo(40, 5);
    expect(parsed.streams.longitude[10]).toBeCloseTo(-105.001, 5);
    expect(parsed.streams.heartrate[0]).toBe(140);
    expect(parsed.streams.cadence[0]).toBe(85);
    expect(parsed.streams.temp[0]).toBe(12);
  });

  it("refuses to write GPX for an activity without a GPS route", () => {
    const indoor = indoorActivity();
    expect(hasGpsTrack(indoor)).toBe(false);
    try {
      writeGpxActivity(indoor);
      throw new Error("Expected GPX export to fail.");
    } catch (error) {
      expect(error).toBeInstanceOf(ActivityExportError);
      expect((error as ActivityExportError).code).toBe("no_gps");
      expect((error as Error).message).toContain("GPX needs");
    }
  });

  it("writes TCX with laps, trackpoints, and extensions", async () => {
    const xml = writeTcxActivity(fixtureActivity({ sport: "Ride" }));
    const parsed = await parseActivityFile({
      bytes: encoder.encode(xml),
      fileName: "foothills.tcx",
    });

    expect(parsed.format).toBe("tcx");
    expect(parsed.title).toBe("Foothills tempo");
    expect(parsed.sport).toBe("Ride");
    expect(parsed.startedAt).toBe("2026-12-20T07:00:00.000Z");
    expect(parsed.durationSeconds).toBe(10);
    expect(parsed.distanceMeters).toBe(100);
    expect(parsed.calories).toBe(30);
    expect(parsed.averageHeartRate).toBe(145);
    expect(parsed.maxHeartRate).toBe(150);
    expect(parsed.sampleCount).toBe(11);
    expect(parsed.streams.latitude[3]).toBeCloseTo(40.0003, 5);
    expect(parsed.streams.watts[0]).toBe(250);
    expect(parsed.streams.speed[0]).toBe(3);
  });

  it("writes TCX without GPS points for indoor activities", async () => {
    const xml = writeTcxActivity(indoorActivity());
    expect(xml).not.toContain("<Position>");
    const parsed = await parseActivityFile({
      bytes: encoder.encode(xml),
      fileName: "indoor.tcx",
    });
    expect(parsed.sampleCount).toBe(11);
    expect(parsed.streams.latitude.every((value) => value === null)).toBe(true);
  });

  it("writes a calendar file with UTC times, GEO, escaping, and folded lines", () => {
    const ics = writeIcsActivity(
      fixtureActivity({
        distanceMeters: 8_000,
        durationSeconds: 2_700,
        maxHeartRate: 165,
        notes: "Easy, steady; felt good\nSecond line",
      }),
      new Date(Date.UTC(2026, 11, 19, 12, 0, 0)),
    );

    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics).toContain("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n");
    expect(ics).toContain("DTSTAMP:20261219T120000Z");
    expect(ics).toContain("DTSTART:20261220T070000Z");
    expect(ics).toContain("DTEND:20261220T074500Z");
    expect(ics).toContain("SUMMARY:Foothills tempo");
    expect(ics).toContain("GEO:40.000000;-105.000000");

    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("Distance: 8 km");
    expect(unfolded).toContain("Duration: 45:00");
    expect(unfolded).toContain("Average heart rate: 145 bpm");
    expect(unfolded).toContain("Max heart rate: 165 bpm");
    expect(unfolded).toContain(
      "Notes: Easy\\, steady\\; felt good\\nSecond line",
    );
    for (const line of ics.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });
});

describe("activity file conversion", () => {
  it("picks a default output format that fits the source", () => {
    expect(defaultConvertTarget("gpx", true)).toBe("fit");
    expect(defaultConvertTarget("tcx", false)).toBe("fit");
    expect(defaultConvertTarget("fit", true)).toBe("gpx");
    expect(defaultConvertTarget("fit", false)).toBe("tcx");
  });

  it("converts GPX to FIT and back to GPX", async () => {
    const gpxBytes = encoder.encode(writeGpxActivity(fixtureActivity()));
    const toFit = await convertActivityFile({
      bytes: gpxBytes,
      fileName: "foothills.gpx",
    });

    expect(toFit.sourceFormat).toBe("gpx");
    expect(toFit.targetFormat).toBe("fit");
    expect(toFit.fileName).toBe("foothills-tempo-2026-12-20.fit");
    expect(toFit.mimeType).toBe("application/octet-stream");
    expect(toFit.title).toBe("Foothills tempo");
    expect(toFit.sport).toBe("TrailRun");
    expect(toFit.durationSeconds).toBe(10);
    expect(toFit.pointCount).toBe(11);
    expect(toFit.gpsPointCount).toBe(11);
    expect(toFit.fileSizeBytes).toBe(toFit.bytes.byteLength);
    expect(String.fromCharCode(...toFit.bytes.slice(8, 12))).toBe(".FIT");

    const back = await convertActivityFile({
      bytes: toFit.bytes,
      fileName: toFit.fileName,
      target: "gpx",
    });
    expect(back.sourceFormat).toBe("fit");
    expect(back.targetFormat).toBe("gpx");
    expect(back.fileName).toBe("morning-trail-run-2026-12-20.gpx");

    const parsed = await parseActivityFile({
      bytes: back.bytes,
      fileName: back.fileName,
    });
    expect(parsed.format).toBe("gpx");
    expect(parsed.sport).toBe("TrailRun");
    expect(parsed.durationSeconds).toBe(10);
    expect(parsed.sampleCount).toBe(11);
    expect(parsed.averageHeartRate).toBe(145);
    expect(parsed.streams.latitude[0]).toBeCloseTo(40, 4);
    expect(parsed.streams.longitude[10]).toBeCloseTo(-105.001, 4);
  });

  it("converts gzipped GPX to TCX and handles indoor FIT and TCX", async () => {
    const gz = await gzipBytes(encoder.encode(writeGpxActivity(fixtureActivity())));
    const toTcx = await convertActivityFile({
      bytes: gz,
      fileName: "foothills.gpx.gz",
      target: "tcx",
    });
    expect(toTcx.sourceFormat).toBe("gpx");
    expect(toTcx.targetFormat).toBe("tcx");
    expect(toTcx.mimeType).toBe("application/vnd.garmin.tcx+xml");
    expect(toTcx.fileName).toBe("foothills-tempo-2026-12-20.tcx");

    const indoorFit = writeFitActivity(indoorActivity());
    const fromIndoorFit = await convertActivityFile({
      bytes: indoorFit,
      fileName: "indoor.fit",
    });
    expect(fromIndoorFit.sourceFormat).toBe("fit");
    expect(fromIndoorFit.targetFormat).toBe("tcx");
    expect(fromIndoorFit.gpsPointCount).toBe(0);

    const tcxBytes = encoder.encode(writeTcxActivity(indoorActivity()));
    const fromIndoorTcx = await convertActivityFile({
      bytes: tcxBytes,
      fileName: "indoor.tcx",
    });
    expect(fromIndoorTcx.targetFormat).toBe("fit");

    await expect(
      convertActivityFile({
        bytes: tcxBytes,
        fileName: "indoor.tcx",
        target: "gpx",
      }),
    ).rejects.toMatchObject({ code: "no_gps" });
  });

  it("rejects zipped, unsupported, and empty files with user-facing errors", async () => {
    await expect(
      convertActivityFile({
        bytes: encoder.encode("PK zip"),
        fileName: "bundle.zip",
        target: "fit",
      }),
    ).rejects.toMatchObject({
      code: "invalid_file",
      message: expect.stringContaining("Unzip"),
    });

    await expect(
      convertActivityFile({
        bytes: encoder.encode("hello"),
        fileName: "notes.txt",
        target: "fit",
      }),
    ).rejects.toMatchObject({
      code: "invalid_file",
      message: expect.stringContaining("FIT, GPX, or TCX"),
    });

    await expect(
      convertActivityFile({
        bytes: encoder.encode("this is not xml"),
        fileName: "broken.gpx",
        target: "fit",
      }),
    ).rejects.toMatchObject({ code: "invalid_file" });
  });
});

function creatorForm(
  overrides: Partial<CreatorFormValues> = {},
): CreatorFormValues {
  return {
    title: "Sunday long run",
    sport: "Run",
    dateKey: "2026-12-27",
    timeText: "08:30",
    durationText: "45:00",
    distanceText: "8",
    averageHeartRateText: "145",
    maxHeartRateText: "160",
    caloriesText: "520",
    notesText: "Steady loop",
    ...overrides,
  };
}

describe("activity file creator", () => {
  it("builds a steady activity from form details without a route", async () => {
    const result = buildCreatorActivityFromForm(creatorForm(), {
      unitSystem: "metric",
      route: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.dateKey).toBe("2026-12-27");

    const activity = result.activity;
    expect(activity.title).toBe("Sunday long run");
    expect(activity.sport).toBe("Run");
    expect(activity.localStart).toBe("2026-12-27T08:30:00");
    expect(activity.durationSeconds).toBe(2_700);
    expect(activity.distanceMeters).toBe(8_000);
    expect(activity.averageHeartRate).toBe(145);
    expect(activity.maxHeartRate).toBe(160);
    expect(activity.calories).toBe(520);
    expect(activity.notes).toBe("Steady loop");
    expect(hasGpsTrack(activity)).toBe(false);

    const start = new Date(activity.startMs);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(11);
    expect(start.getDate()).toBe(27);
    expect(start.getHours()).toBe(8);
    expect(start.getMinutes()).toBe(30);

    expect(activity.points).toHaveLength(901);
    expect(activity.points[0]).toMatchObject({
      lat: null,
      lon: null,
      distanceMeters: 0,
      speedMps: 2.963,
      heartRate: 145,
    });
    expect(activity.points[900]!.distanceMeters).toBe(8_000);
    expect(activity.points[900]!.timeMs - activity.points[0]!.timeMs).toBe(
      2_700_000,
    );

    const fit = writeActivityFile(activity, "fit", { dateKey: result.dateKey });
    expect(fit.fileName).toBe("sunday-long-run-2026-12-27.fit");
    const parsedFit = await parseActivityFile({
      bytes: fit.bytes,
      fileName: fit.fileName,
    });
    expect(parsedFit.format).toBe("fit");
    expect(parsedFit.sport).toBe("Run");
    expect(parsedFit.durationSeconds).toBe(2_700);
    expect(parsedFit.distanceMeters).toBe(8_000);
    expect(parsedFit.averageHeartRate).toBe(145);
    expect(parsedFit.calories).toBe(520);
    expect(parsedFit.sampleCount).toBe(901);

    const ics = writeActivityFile(activity, "ics", {
      dateKey: result.dateKey,
      now: new Date(Date.UTC(2026, 11, 26, 9, 0, 0)),
    });
    expect(ics.fileName).toBe("sunday-long-run-2026-12-27.ics");
    expect(ics.mimeType).toBe("text/calendar;charset=utf-8");
    const icsText = decoder.decode(ics.bytes);
    expect(icsText).toContain("SUMMARY:Sunday long run");
    expect(icsText).toContain("DTSTART:20261227");
    expect(icsText).toContain("BEGIN:VEVENT");
    expect(icsText).not.toContain("GEO:");
  });

  it("follows a map route and uses its length when distance is empty", async () => {
    const route: CreatorRoutePoint[] = [
      { lat: 40, lon: -105 },
      { lat: 40.001, lon: -105 },
      { lat: 40.001, lon: -105.001 },
    ];
    const length = routeDistanceMeters(route);
    expect(length).toBeGreaterThan(190);
    expect(length).toBeLessThan(200);

    const result = buildCreatorActivityFromForm(
      creatorForm({ distanceText: "", durationText: "1:40" }),
      { unitSystem: "metric", route },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    const activity = result.activity;

    expect(activity.durationSeconds).toBe(100);
    expect(activity.distanceMeters).toBeCloseTo(length, 1);
    expect(hasGpsTrack(activity)).toBe(true);
    expect(activity.points).toHaveLength(101);
    expect(activity.points[0]!.lat).toBeCloseTo(40, 6);
    expect(activity.points[0]!.lon).toBeCloseTo(-105, 6);
    expect(activity.points[100]!.lat).toBeCloseTo(40.001, 6);
    expect(activity.points[100]!.lon).toBeCloseTo(-105.001, 6);

    const cornerIndex = activity.points.findIndex(
      (point) => Math.abs((point.lat ?? 0) - 40.001) < 1e-6,
    );
    expect(cornerIndex).toBeGreaterThan(0);
    const beforeCorner = activity.points[cornerIndex - 1]!;
    const corner = activity.points[cornerIndex]!;
    expect(beforeCorner.lon).toBeCloseTo(-105, 6);
    expect(corner.lon).toBeLessThanOrEqual(-105);
    expect(corner.lon).toBeGreaterThanOrEqual(-105.001);
    expect(activity.points[activity.points.length - 1]!.lat).toBeCloseTo(
      40.001,
      6,
    );

    const gpx = writeActivityFile(activity, "gpx", { dateKey: result.dateKey });
    expect(gpx.fileName).toBe("sunday-long-run-2026-12-27.gpx");
    const parsedGpx = await parseActivityFile({
      bytes: gpx.bytes,
      fileName: gpx.fileName,
    });
    expect(parsedGpx.format).toBe("gpx");
    expect(parsedGpx.title).toBe("Sunday long run");
    expect(parsedGpx.durationSeconds).toBe(100);
    // GPS distance follows the sampled polyline, so a corner chord can cut a
    // few decimetres off the exact route length.
    expect(Math.abs((parsedGpx.distanceMeters ?? 0) - length)).toBeLessThan(1.5);
    expect(parsedGpx.streams.latitude[100]).toBeCloseTo(40.001, 5);

    const fit = writeActivityFile(activity, "fit", { dateKey: result.dateKey });
    const parsedFit = await parseActivityFile({
      bytes: fit.bytes,
      fileName: fit.fileName,
    });
    expect(parsedFit.sampleCount).toBe(101);
    expect(parsedFit.distanceMeters).toBeCloseTo(length, 1);
    expect(parsedFit.streams.latitude[100]).toBeCloseTo(40.001, 5);
  });

  it("converts typed imperial distance to metres", () => {
    const result = buildCreatorActivityFromForm(
      creatorForm({ distanceText: "5" }),
      { unitSystem: "imperial", route: [] },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.activity.distanceMeters).toBeCloseTo(8_046.72, 1);
    }
  });

  it("validates fields with short, specific messages", () => {
    const base = { unitSystem: "metric" as const, route: [] };
    expect(
      buildCreatorActivityFromForm(creatorForm({ title: "   " }), base),
    ).toMatchObject({ ok: false, field: "title", message: "Enter a title." });
    expect(
      buildCreatorActivityFromForm(creatorForm({ sport: "Kite" }), base),
    ).toMatchObject({ ok: false, field: "sport" });
    expect(
      buildCreatorActivityFromForm(creatorForm({ dateKey: "2026-02-30" }), base),
    ).toMatchObject({ ok: false, field: "date" });
    expect(
      buildCreatorActivityFromForm(creatorForm({ timeText: "25:00" }), base),
    ).toMatchObject({ ok: false, field: "time" });
    expect(
      buildCreatorActivityFromForm(creatorForm({ durationText: "soon" }), base),
    ).toMatchObject({ ok: false, field: "duration" });
    expect(
      buildCreatorActivityFromForm(creatorForm({ durationText: "9000:00" }), base),
    ).toMatchObject({ ok: false, field: "duration" });
    expect(
      buildCreatorActivityFromForm(creatorForm({ distanceText: "0" }), base),
    ).toMatchObject({ ok: false, field: "distance" });
    expect(
      buildCreatorActivityFromForm(
        creatorForm({ averageHeartRateText: "20" }),
        base,
      ),
    ).toMatchObject({ ok: false, field: "averageHeartRate" });
    expect(
      buildCreatorActivityFromForm(
        creatorForm({ averageHeartRateText: "170", maxHeartRateText: "150" }),
        base,
      ),
    ).toMatchObject({ ok: false, field: "maxHeartRate" });
    expect(
      buildCreatorActivityFromForm(creatorForm({ caloriesText: "-5" }), base),
    ).toMatchObject({ ok: false, field: "calories" });
    expect(
      buildCreatorActivityFromForm(
        creatorForm({ notesText: "x".repeat(1_001) }),
        base,
      ),
    ).toMatchObject({ ok: false, field: "notes" });

    const minimal = buildCreatorActivityFromForm(
      creatorForm({
        distanceText: "",
        averageHeartRateText: "",
        maxHeartRateText: "",
        caloriesText: "",
        notesText: "",
      }),
      base,
    );
    expect(minimal.ok).toBe(true);
    if (minimal.ok) {
      expect(minimal.activity.distanceMeters).toBeNull();
      expect(minimal.activity.averageHeartRate).toBeNull();
      expect(minimal.activity.maxHeartRate).toBeNull();
      expect(minimal.activity.calories).toBeNull();
      expect(minimal.activity.notes).toBeNull();
    }
  });

  it("keeps route points inside the map limits", () => {
    const route: CreatorRoutePoint[] = Array.from({ length: 600 }, (_, index) => ({
      lat: 40 + index * 0.00001,
      lon: -105,
    }));
    const result = buildCreatorActivityFromForm(creatorForm(), {
      unitSystem: "metric",
      route,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      // 500 route points spread across the route still give the same end points.
      expect(result.activity.points[result.activity.points.length - 1]!.lat).toBeCloseTo(
        40 + 499 * 0.00001,
        5,
      );
    }
  });
});

describe("file naming and size helpers", () => {
  it("makes safe download names and short file sizes", () => {
    expect(activityFileBaseName("Morning Run! 5K", "2026-12-27")).toBe(
      "morning-run-5k-2026-12-27",
    );
    expect(activityFileBaseName("Crème brûlée", "bad")).toBe("creme-brulee");
    expect(activityFileBaseName("   ", "2026-12-27")).toBe(
      "activity-2026-12-27",
    );
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2_048)).toBe("2.0 KB");
    expect(formatFileSize(2_500_000)).toBe("2.4 MB");
  });
});
