import {
  ActivityExportError,
  activityFromParsedFile,
  countGpsPoints,
  EXPORT_FORMATS,
  hasGpsTrack,
  writeActivityFile,
} from "@/lib/activity-files/export";
import { parseActivityFile } from "@/lib/activity-files/parse";
import type { ActivityFileFormat } from "@/lib/activity-files/types";
import { validateActivityFileLibraryFile } from "@/lib/activity-files/upload-rules";

/** Result of converting one activity file, ready to download. */
export type ConvertedActivityFile = {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  sourceFormat: ActivityFileFormat;
  targetFormat: ActivityFileFormat;
  title: string;
  sport: string;
  startedAt: string;
  startedAtLocal: string;
  durationSeconds: number;
  distanceMeters: number | null;
  pointCount: number;
  gpsPointCount: number;
  fileSizeBytes: number;
};

/** Pick an output format that differs from the source and works with its data. */
export function defaultConvertTarget(
  source: ActivityFileFormat,
  gpsTrack: boolean,
): ActivityFileFormat {
  if (source === "fit") return gpsTrack ? "gpx" : "tcx";
  return "fit";
}

/**
 * Read a FIT, GPX, or TCX file (plain or .gz) and write it in another
 * activity format. Runs fully in the browser; uses no network or server.
 */
export async function convertActivityFile(input: {
  bytes: Uint8Array;
  fileName: string;
  target?: ActivityFileFormat | null;
}): Promise<ConvertedActivityFile> {
  const fileError = validateActivityFileLibraryFile({
    name: input.fileName,
    size: input.bytes.byteLength,
  });
  if (fileError) throw new ActivityExportError("invalid_file", fileError);

  const parsed = await parseActivityFile({
    bytes: input.bytes,
    fileName: input.fileName,
  });
  const activity = activityFromParsedFile(parsed);
  const gpsTrack = hasGpsTrack(activity);
  const target =
    input.target ?? defaultConvertTarget(parsed.format, gpsTrack);
  if (!EXPORT_FORMATS.includes(target)) {
    throw new ActivityExportError(
      "invalid_file",
      "Choose FIT, GPX, or TCX as the output format.",
    );
  }

  const written = writeActivityFile(activity, target);
  return {
    bytes: written.bytes,
    fileName: written.fileName,
    mimeType: written.mimeType,
    sourceFormat: parsed.format,
    targetFormat: target,
    title: parsed.title,
    sport: parsed.sport,
    startedAt: parsed.startedAt,
    startedAtLocal: parsed.startedAtLocal,
    durationSeconds: parsed.durationSeconds,
    distanceMeters: parsed.distanceMeters,
    pointCount: parsed.sampleCount,
    gpsPointCount: countGpsPoints(activity.points),
    fileSizeBytes: written.bytes.byteLength,
  };
}
