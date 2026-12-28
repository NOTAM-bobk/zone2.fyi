"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { activityFilesQueryKey } from "@/hooks/use-activity-files";
import { ApiClientError, apiJson } from "@/lib/api-client";
import { ACTIVITY_FILE_LIBRARY_MAX_BYTES } from "@/lib/activity-files/upload-rules";
import type { ActivityFileSummary } from "@/lib/activity-files/types";
import type { ActivityVisibility } from "@/lib/activity-visibility";
import {
  EMPTY_ARCHIVE_STATE,
  MAX_ARCHIVE_CSV_BYTES,
  MAX_ARCHIVE_ZIP_BYTES,
  STRAVA_ARCHIVE_STORAGE_KEY,
  StravaArchiveError,
  extractArchiveFile,
  isUploadableArchiveFileName,
  mergeArchiveActivities,
  parseStravaArchiveFile,
  parseStravaArchiveState,
  removeArchiveActivities,
  serializeStravaArchiveState,
  setArchiveVisibility,
  type ArchiveFileCandidate,
  type ParsedStravaArchive,
  type StravaArchiveState,
} from "@/lib/strava-archive";

let cachedRaw: string | null | undefined;
let cachedState: StravaArchiveState = EMPTY_ARCHIVE_STATE;
let storageUnavailable = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

function getSnapshot(): StravaArchiveState {
  if (storageUnavailable) return cachedState;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STRAVA_ARCHIVE_STORAGE_KEY);
  } catch {
    storageUnavailable = true;
    return cachedState;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedState = parseStravaArchiveState(raw);
  }
  return cachedState;
}

function getServerSnapshot(): StravaArchiveState {
  return EMPTY_ARCHIVE_STATE;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== STRAVA_ARCHIVE_STORAGE_KEY) return;
    cachedRaw = undefined;
    notify();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Save the archive on this device. Throws a plain Error when storage is full. */
function writeState(next: StravaArchiveState): void {
  const raw = serializeStravaArchiveState(next);
  try {
    window.localStorage.setItem(STRAVA_ARCHIVE_STORAGE_KEY, raw);
    storageUnavailable = false;
  } catch {
    throw new Error(
      "Could not save the archive in this browser. Browser storage may be full. Remove some imported activities, then try again.",
    );
  }
  cachedState = next;
  cachedRaw = raw;
  notify();
}

export type ArchiveImportSummary = {
  fileName: string;
  parsedCount: number;
  added: number;
  updated: number;
  total: number;
  fileCount: number;
  matchedFileCount: number;
  warnings: string[];
};

export type ArchiveImportState =
  | { status: "idle" }
  | { status: "reading"; fileName: string }
  | { status: "done"; summary: ArchiveImportSummary }
  | { status: "error"; message: string };

export type ArchiveUploadState =
  | { status: "idle" }
  | {
      status: "uploading";
      total: number;
      done: number;
      failed: number;
      skipped: number;
      currentName: string | null;
      note: string | null;
    }
  | {
      status: "done";
      total: number;
      done: number;
      failed: number;
      skipped: number;
      message: string;
    }
  | {
      status: "error";
      total: number;
      done: number;
      failed: number;
      skipped: number;
      message: string;
    };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function errorMessage(caught: unknown, fallback: string): string {
  if (caught instanceof StravaArchiveError) return caught.message;
  if (caught instanceof Error && caught.message) return caught.message;
  return fallback;
}

function validateChosenArchiveFile(file: File): string | null {
  const lower = file.name.trim().toLowerCase();
  if (!lower.endsWith(".zip") && !lower.endsWith(".csv")) {
    return "Choose the Strava export ZIP file or its activities.csv file.";
  }
  if (file.size <= 0) return "This file is empty.";
  const max = lower.endsWith(".csv") ? MAX_ARCHIVE_CSV_BYTES : MAX_ARCHIVE_ZIP_BYTES;
  if (file.size > max) {
    return lower.endsWith(".csv")
      ? "activities.csv is larger than 25 MB. Import the full Strava export ZIP instead."
      : "This ZIP file is larger than 150 MB. Import only activities.csv or a smaller export.";
  }
  return null;
}

/** Upload one file to the existing Activity files library. */
async function uploadOneArchiveFile(
  fileName: string,
  bytes: Uint8Array,
): Promise<void> {
  let succeeded = false;
  for (let attempt = 0; attempt < 3 && !succeeded; attempt += 1) {
    const form = new FormData();
    form.append(
      "file",
      new File([new Uint8Array(bytes)], fileName, {
        type: "application/octet-stream",
      }),
      fileName,
    );
    try {
      await apiJson<{ file: ActivityFileSummary }>("/api/activity-files", {
        method: "POST",
        body: form,
      });
      succeeded = true;
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        error.status === 429 &&
        attempt < 2
      ) {
        const waitSeconds = Math.max(
          1,
          Math.min(60, error.retryAfterSeconds ?? 20),
        );
        await sleep(waitSeconds * 1_000);
        continue;
      }
      throw error;
    }
  }
}

/**
 * Import a Strava export ZIP or activities.csv, save the rows on this device,
 * change their visibility, and upload matched activity files to the file
 * library when storage is available.
 */
export function useStravaArchive() {
  const queryClient = useQueryClient();
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [parsed, setParsed] = useState<ParsedStravaArchive | null>(null);
  const [importState, setImportState] = useState<ArchiveImportState>({
    status: "idle",
  });
  const [uploadState, setUploadState] = useState<ArchiveUploadState>({
    status: "idle",
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const importingRef = useRef(false);

  const importFile = useCallback(async (file: File) => {
    if (importingRef.current) return;
    setActionError(null);
    setUploadState({ status: "idle" });
    const fileError = validateChosenArchiveFile(file);
    if (fileError) {
      setParsed(null);
      setImportState({ status: "error", message: fileError });
      return;
    }
    importingRef.current = true;
    setImportState({ status: "reading", fileName: file.name });
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await parseStravaArchiveFile(file.name, bytes);
      const merged = mergeArchiveActivities(
        getSnapshot(),
        result.activities,
        new Date().toISOString(),
      );
      writeState(merged.state);
      setParsed(result);
      const summary: ArchiveImportSummary = {
        fileName: file.name,
        parsedCount: result.activities.length,
        added: merged.added,
        updated: merged.updated,
        total: merged.total,
        fileCount: result.files.length,
        matchedFileCount: result.matchedFileCount,
        warnings: result.warnings,
      };
      setImportState({ status: "done", summary });
    } catch (caught) {
      setParsed(null);
      setImportState({
        status: "error",
        message: errorMessage(
          caught,
          "Could not read this archive file. Check that it is the Strava export ZIP or activities.csv.",
        ),
      });
    } finally {
      importingRef.current = false;
    }
  }, []);

  const setVisibility = useCallback(
    (activityId: string, visibility: ActivityVisibility) => {
      setActionError(null);
      try {
        writeState(
          setArchiveVisibility(
            getSnapshot(),
            activityId,
            visibility,
            new Date().toISOString(),
          ),
        );
      } catch (caught) {
        setActionError(errorMessage(caught, "Could not save the visibility."));
      }
    },
    [],
  );

  const removeActivities = useCallback((ids: readonly string[]) => {
    setActionError(null);
    try {
      writeState(
        removeArchiveActivities(getSnapshot(), ids, new Date().toISOString()),
      );
    } catch (caught) {
      setActionError(errorMessage(caught, "Could not remove the archive items."));
    }
  }, []);

  const clearArchive = useCallback(() => {
    setActionError(null);
    try {
      writeState({
        version: 1,
        activities: [],
        updatedAt: new Date().toISOString(),
      });
      setParsed(null);
      setImportState({ status: "idle" });
      setUploadState({ status: "idle" });
    } catch (caught) {
      setActionError(errorMessage(caught, "Could not clear the archive."));
    }
  }, []);

  const uploadFiles = useCallback(
    async (candidates: readonly ArchiveFileCandidate[]) => {
      if (!parsed || !parsed.zipBytes) {
        setUploadState({
          status: "error",
          total: 0,
          done: 0,
          failed: 0,
          skipped: 0,
          message: "Import the Strava export ZIP to upload activity files.",
        });
        return;
      }
      const eligible = candidates.filter(
        (candidate) =>
          isUploadableArchiveFileName(candidate.name) &&
          candidate.size > 0 &&
          candidate.size <= ACTIVITY_FILE_LIBRARY_MAX_BYTES,
      );
      const skipped = candidates.length - eligible.length;
      if (eligible.length === 0) {
        setUploadState({
          status: "error",
          total: 0,
          done: 0,
          failed: 0,
          skipped,
          message:
            skipped > 0
              ? "None of these files can be uploaded. Files must be FIT, GPX, or TCX and 15 MB or smaller."
              : "There are no activity files to upload.",
        });
        return;
      }

      cancelRef.current = false;
      let done = 0;
      let failed = 0;
      setUploadState({
        status: "uploading",
        total: eligible.length,
        done: 0,
        failed: 0,
        skipped,
        currentName: eligible[0]?.name ?? null,
        note: null,
      });

      for (const candidate of eligible) {
        if (cancelRef.current) break;
        setUploadState({
          status: "uploading",
          total: eligible.length,
          done,
          failed,
          skipped,
          currentName: candidate.name,
          note: null,
        });
        try {
          const bytes = await extractArchiveFile(parsed, candidate);
          await uploadOneArchiveFile(candidate.name, bytes);
          done += 1;
        } catch (caught) {
          failed += 1;
          const message =
            caught instanceof ApiClientError
              ? caught.message
              : errorMessage(caught, `${candidate.name} could not be uploaded.`);
          void queryClient.invalidateQueries({
            queryKey: activityFilesQueryKey(),
            exact: true,
          });
          setUploadState({
            status: "error",
            total: eligible.length,
            done,
            failed,
            skipped,
            message:
              done > 0
                ? `Uploaded ${done} of ${eligible.length} files. ${message}`
                : message,
          });
          return;
        }
      }

      void queryClient.invalidateQueries({
        queryKey: activityFilesQueryKey(),
        exact: true,
      });
      const stopped = cancelRef.current;
      setUploadState({
        status: "done",
        total: eligible.length,
        done,
        failed,
        skipped,
        message: stopped
          ? `Stopped after uploading ${done} file${done === 1 ? "" : "s"}.`
          : `Uploaded ${done} file${done === 1 ? "" : "s"} to Activity files.${
              skipped > 0
                ? ` ${skipped} file${skipped === 1 ? " was" : "s were"} skipped.`
                : ""
            }`,
      });
    },
    [parsed, queryClient],
  );

  const cancelUpload = useCallback(() => {
    cancelRef.current = true;
  }, []);

  return {
    state,
    parsed,
    importState,
    uploadState,
    actionError,
    importFile,
    setVisibility,
    removeActivities,
    clearArchive,
    uploadFiles,
    cancelUpload,
  };
}
