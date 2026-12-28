"use client";

import { useState, type FormEvent } from "react";
import { Check, Copy, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { MascotBadge } from "@/components/ui/mascot";
import { inputClassName } from "@/components/ui/secret-input";
import { useStreamZones } from "@/hooks/use-stream-zones";
import {
  DEFAULT_ZONE_ANCHORS,
  MAX_ZONE_ANCHORS,
  MAX_ZONE_LABEL_LENGTH,
  MAX_ZONE_NAME_LENGTH,
  STREAM_ZONE_META,
  STREAM_ZONE_SPORTS,
  STREAM_ZONE_SPORT_LABELS,
  STREAM_ZONE_STREAMS,
  buildZonePrescription,
  defaultZoneName,
  formatZoneAnchorValue,
  parseZoneAnchorValue,
  zoneCount,
  zoneRangeLabel,
  type StreamZoneSet,
  type StreamZoneSport,
  type StreamZoneStream,
  type ZoneInputErrors,
} from "@/lib/stream-zones";
import { cn } from "@/lib/utils";

const ZONE_BG = [
  "zone-bg-1",
  "zone-bg-2",
  "zone-bg-3",
  "zone-bg-4",
  "zone-bg-5",
  "zone-bg-6",
  "zone-bg-7",
] as const;

function zoneColorClass(index: number): string {
  return ZONE_BG[index % ZONE_BG.length]!;
}

function blankZoneNames(count: number): string[] {
  return Array.from({ length: count }, () => "");
}

type Draft = {
  id: string | "new";
  name: string;
  stream: StreamZoneStream;
  sport: StreamZoneSport;
  anchors: string[];
  zoneNames: string[];
};

function draftFromSet(set: StreamZoneSet): Draft {
  return {
    id: set.id,
    name: set.name,
    stream: set.stream,
    sport: set.sport,
    anchors: set.anchors.map((value) => formatZoneAnchorValue(set.stream, value)),
    zoneNames: set.zoneNames.slice(0, zoneCount(set)),
  };
}

function newDraft(): Draft {
  const stream: StreamZoneStream = "watts";
  const anchors = DEFAULT_ZONE_ANCHORS[stream];
  return {
    id: "new",
    name: "",
    stream,
    sport: "all",
    anchors: anchors.map((value) => formatZoneAnchorValue(stream, value)),
    zoneNames: blankZoneNames(anchors.length + 1),
  };
}

/** Preview anchors parsed from draft strings; null when any row is invalid. */
function previewAnchors(draft: Draft): number[] | null {
  const values: number[] = [];
  for (const raw of draft.anchors) {
    const parsed = parseZoneAnchorValue(draft.stream, raw);
    if (parsed === null) return null;
    values.push(parsed);
  }
  return values;
}

function ZoneBar({
  anchors,
  className,
}: {
  anchors: readonly number[];
  className?: string;
}) {
  const count = anchors.length + 1;
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex h-2.5 w-full overflow-hidden rounded-full bg-surface-container",
        className,
      )}
    >
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className={cn("h-full flex-1", zoneColorClass(index))}
        />
      ))}
    </div>
  );
}

function SetCard({
  set,
  onEdit,
  onDelete,
}: {
  set: StreamZoneSet;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [zoneChoice, setZoneChoice] = useState(0);
  const [copied, setCopied] = useState<"ok" | "error" | null>(null);
  const count = zoneCount(set);
  const meta = STREAM_ZONE_META[set.stream];
  const chosenIndex = Math.min(Math.max(0, zoneChoice), count - 1);
  const prescription = buildZonePrescription(set, chosenIndex);

  async function copyPrescription() {
    try {
      await navigator.clipboard.writeText(prescription);
      setCopied("ok");
    } catch {
      setCopied("error");
    }
    window.setTimeout(() => setCopied(null), 2_500);
  }

  return (
    <li className="rounded-2xl border border-outline bg-surface-muted/40 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="break-words text-sm font-semibold text-on-surface">
            {set.name}
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            {meta.label} · {STREAM_ZONE_SPORT_LABELS[set.sport]} ·{" "}
            {count} {count === 1 ? "zone" : "zones"}
          </p>
        </div>
        {!confirming ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={onEdit}
              aria-label={`Edit ${set.name}`}
            >
              <Pencil aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirming(true)}
              aria-label={`Delete ${set.name}`}
            >
              <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              Delete
            </Button>
          </div>
        ) : null}
      </div>

      {confirming ? (
        <div
          role="group"
          aria-label={`Confirm deleting ${set.name}`}
          className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-outline bg-surface px-3.5 py-3"
        >
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted">
            Remove this zone set? Activity time in zones for it will stop
            showing.
          </p>
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              setConfirming(false);
              onDelete();
            }}
          >
            Remove zone set
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setConfirming(false)}
          >
            Keep
          </Button>
        </div>
      ) : null}

      <ZoneBar anchors={set.anchors} className="mt-4" />

      <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
        {Array.from({ length: count }, (_, index) => (
          <li key={index} className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className={cn(
                "size-2.5 shrink-0 rounded-full",
                zoneColorClass(index),
              )}
            />
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-on-surface">
              {set.zoneNames[index]?.trim() || defaultZoneName(index)}
            </span>
            <span className="tnum shrink-0 text-xs text-muted">
              {zoneRangeLabel(set, index)}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-4 border-t border-outline pt-3.5">
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-44">
            <span className="mb-1 block text-xs font-medium text-muted">
              Workout target
            </span>
            <select
              value={chosenIndex}
              onChange={(event) => setZoneChoice(Number(event.target.value))}
              className={inputClassName(false, "h-9 py-0 text-xs")}
            >
              {Array.from({ length: count }, (_, index) => (
                <option key={index} value={index}>
                  {set.zoneNames[index]?.trim() || defaultZoneName(index)} ·{" "}
                  {zoneRangeLabel(set, index)}
                </option>
              ))}
            </select>
          </label>
          <code className="tnum inline-flex h-9 min-w-0 items-center rounded-lg border border-outline bg-surface px-3 text-xs font-medium text-on-surface">
            {prescription}
          </code>
          <Button
            variant="outline"
            size="sm"
            className="h-9"
            onClick={() => void copyPrescription()}
          >
            {copied === "ok" ? (
              <Check aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
            ) : (
              <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
            )}
            {copied === "ok" ? "Copied" : "Copy target"}
          </Button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted" role="status">
          {copied === "ok"
            ? "Copied to the clipboard."
            : copied === "error"
              ? "Could not copy automatically. Select the target text and copy it."
              : "Pick this zone in the workout builder: open Form mode, then choose Custom zone in the step target."}
        </p>
      </div>
    </li>
  );
}

/**
 * Tools panel for custom zones on any activity stream. Athletes name the set,
 * choose the stream and sport, and enter their own anchor values. Saved sets
 * live in this browser and drive time in zones on activity pages.
 */
export function StreamZonesPanel() {
  const { sets, loaded, createZoneSet, updateZoneSet, removeZoneSet } =
    useStreamZones();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<ZoneInputErrors>({});
  const [notice, setNotice] = useState<string | null>(null);

  const draftStreamMeta = draft ? STREAM_ZONE_META[draft.stream] : null;
  const draftAnchors = draft ? previewAnchors(draft) : null;
  const draftZoneCount = draft
    ? Math.min(draft.anchors.length + 1, MAX_ZONE_ANCHORS + 1)
    : 0;
  const validPreview =
    draft !== null &&
    draftAnchors !== null &&
    draftAnchors.length > 0 &&
    draftAnchors.every(
      (value, index) => index === 0 || value > draftAnchors[index - 1]!,
    );
  const previewBarAnchors =
    validPreview && draftAnchors
      ? draftAnchors
      : Array.from(
          { length: Math.max(0, draftZoneCount - 1) },
          (_, index) => index + 1,
        );

  function startCreate() {
    setDraft(newDraft());
    setErrors({});
    setNotice(null);
  }

  function startEdit(set: StreamZoneSet) {
    setDraft(draftFromSet(set));
    setErrors({});
    setNotice(null);
  }

  function closeEditor() {
    setDraft(null);
    setErrors({});
  }

  function updateDraft(patch: Partial<Draft>) {
    if (!draft) return;
    setDraft({ ...draft, ...patch });
    setErrors({});
  }

  function changeStream(stream: StreamZoneStream) {
    if (!draft || draft.stream === stream) return;
    const anchors = DEFAULT_ZONE_ANCHORS[stream];
    setDraft({
      ...draft,
      stream,
      anchors: anchors.map((value) => formatZoneAnchorValue(stream, value)),
      zoneNames: blankZoneNames(anchors.length + 1),
    });
    setErrors({});
  }

  function updateAnchor(index: number, value: string) {
    if (!draft) return;
    const anchors = [...draft.anchors];
    anchors[index] = value;
    setDraft({ ...draft, anchors });
    setErrors({});
  }

  function addAnchor() {
    if (!draft || draft.anchors.length >= MAX_ZONE_ANCHORS) return;
    const anchors = [...draft.anchors, ""];
    setDraft({
      ...draft,
      anchors,
      zoneNames: [...draft.zoneNames, ""].slice(0, anchors.length + 1),
    });
    setErrors({});
  }

  function removeAnchor(index: number) {
    if (!draft || draft.anchors.length <= 1) return;
    const anchors = draft.anchors.filter((_, i) => i !== index);
    setDraft({
      ...draft,
      anchors,
      zoneNames: draft.zoneNames
        .filter((_, i) => i !== index + 1)
        .slice(0, anchors.length + 1),
    });
    setErrors({});
  }

  function updateZoneName(index: number, value: string) {
    if (!draft) return;
    const zoneNames = [...draft.zoneNames];
    zoneNames[index] = value;
    setDraft({ ...draft, zoneNames });
    setErrors({});
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const input = {
      name: draft.name,
      stream: draft.stream,
      sport: draft.sport,
      anchors: draft.anchors,
      zoneNames: draft.zoneNames,
    };
    const result =
      draft.id === "new"
        ? createZoneSet(input)
        : updateZoneSet(draft.id, input);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setDraft(null);
    setErrors({});
    setNotice(
      draft.id === "new"
        ? `Saved “${result.set.name}”. It now shows on matching activity pages.`
        : `Updated “${result.set.name}”.`,
    );
  }

  return (
    <section aria-labelledby="stream-zones-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="stream-zones-heading"
            className="display-title text-[1.35rem] text-on-surface sm:text-[1.5rem]"
          >
            Stream zones
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            Make zones for any recorded or derived stream: power, heart rate,
            pace, speed, cadence, altitude, gradient, climb rate, step length,
            distance, and temperature. Pick the stream, then set your own
            anchor values. Saved zones show time in zones on activities, give
            targets in the workout builder, and set plan targets on Planning.
          </p>
        </div>
        <Button
          size="sm"
          onClick={startCreate}
          disabled={draft !== null || !loaded}
        >
          <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
          New zone set
        </Button>
      </div>

      {notice ? (
        <InlineAlert tone="success">
          <span>{notice}</span>
        </InlineAlert>
      ) : null}

      {draft ? (
        <form
          onSubmit={handleSubmit}
          noValidate
          aria-label={
            draft.id === "new" ? "New stream zone set" : "Edit stream zone set"
          }
          className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="display-title text-xl text-on-surface">
                {draft.id === "new" ? "New zone set" : "Edit zone set"}
              </h3>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
                {draft.stream === "pace"
                  ? "Pace anchors run fastest first, for example 5:00, 5:30, 6:00. Zone 1 is the slowest band and the last zone is the fastest."
                  : "Anchors mark the top of each zone, lowest first. Each anchor adds one more zone on top of the open lowest zone."}
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={closeEditor}
              aria-label="Close zone editor"
            >
              <X aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
              Close
            </Button>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-semibold text-on-surface">
                Name
              </span>
              <input
                type="text"
                value={draft.name}
                onChange={(event) => updateDraft({ name: event.target.value })}
                maxLength={MAX_ZONE_NAME_LENGTH}
                placeholder="e.g. Easy spin power"
                autoComplete="off"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? "stream-zone-name-error" : undefined}
                className={inputClassName(Boolean(errors.name))}
              />
              {errors.name ? (
                <p
                  id="stream-zone-name-error"
                  className="mt-1.5 text-xs font-medium text-error"
                >
                  {errors.name}
                </p>
              ) : null}
            </label>

            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-semibold text-on-surface">
                Stream
              </span>
              <select
                value={draft.stream}
                onChange={(event) =>
                  changeStream(event.target.value as StreamZoneStream)
                }
                className={inputClassName(false)}
              >
                {STREAM_ZONE_STREAMS.map((stream) => (
                  <option key={stream} value={stream}>
                    {STREAM_ZONE_META[stream].label} (
                    {STREAM_ZONE_META[stream].unit})
                  </option>
                ))}
              </select>
            </label>

            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-semibold text-on-surface">
                Sport
              </span>
              <select
                value={draft.sport}
                onChange={(event) =>
                  updateDraft({ sport: event.target.value as StreamZoneSport })
                }
                className={inputClassName(false)}
              >
                {STREAM_ZONE_SPORTS.map((sport) => (
                  <option key={sport} value={sport}>
                    {STREAM_ZONE_SPORT_LABELS[sport]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-5 border-t border-outline pt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h4 className="text-sm font-semibold text-on-surface">
                Anchors ({draftStreamMeta?.unit})
              </h4>
              <p className="text-xs text-muted">{draftStreamMeta?.hint}</p>
            </div>

            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {draft.anchors.map((value, index) => (
                <div key={index} className="flex min-w-0 items-center gap-2">
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">
                      Anchor {index + 1} ({draftStreamMeta?.unit})
                    </span>
                    <input
                      type="text"
                      inputMode={
                        draft.stream === "pace" ? "text" : "decimal"
                      }
                      value={value}
                      onChange={(event) =>
                        updateAnchor(index, event.target.value)
                      }
                      placeholder={
                        draft.stream === "pace" ? "5:30" : `Anchor ${index + 1}`
                      }
                      autoComplete="off"
                      aria-invalid={errors.anchors ? true : undefined}
                      aria-describedby={
                        errors.anchors ? "stream-zone-anchors-error" : undefined
                      }
                      className={cn(
                        inputClassName(Boolean(errors.anchors)),
                        "tnum h-10 py-0",
                      )}
                    />
                  </label>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => removeAnchor(index)}
                    disabled={draft.anchors.length <= 1}
                    aria-label={`Remove anchor ${index + 1}`}
                    title="Remove anchor"
                    className="size-10 shrink-0 text-muted hover:text-on-surface sm:size-9"
                  >
                    <Trash2 aria-hidden="true" className="size-4" strokeWidth={1.8} />
                  </Button>
                </div>
              ))}
            </div>

            {errors.anchors ? (
              <p
                id="stream-zone-anchors-error"
                className="mt-2 text-xs font-medium text-error"
              >
                {errors.anchors}
              </p>
            ) : null}

            <div className="mt-3">
              <Button
                variant="outline"
                size="sm"
                onClick={addAnchor}
                disabled={draft.anchors.length >= MAX_ZONE_ANCHORS}
              >
                <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
                Add anchor
              </Button>
              <span className="ml-3 text-xs text-muted">
                {draft.anchors.length} of {MAX_ZONE_ANCHORS} anchors
              </span>
            </div>
          </div>

          <div className="mt-5 border-t border-outline pt-4">
            <h4 className="text-sm font-semibold text-on-surface">
              Zones and names
            </h4>
            <p className="mt-1 text-xs text-muted">
              Leave a name empty to use the default zone name.
            </p>
            <ZoneBar anchors={previewBarAnchors} className="mt-3" />
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              {Array.from({ length: draftZoneCount }, (_, index) => {
                const pseudoSet =
                  validPreview && draftAnchors
                    ? {
                        stream: draft.stream,
                        anchors: draftAnchors,
                        zoneNames: draft.zoneNames,
                      }
                    : null;
                return (
                  <div
                    key={index}
                    className="flex min-w-0 items-center gap-2.5 rounded-xl border border-outline bg-surface px-3 py-2"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-2.5 shrink-0 rounded-full",
                        zoneColorClass(index),
                      )}
                    />
                    <span className="tnum w-7 shrink-0 text-xs font-semibold text-on-surface">
                      Z{index + 1}
                    </span>
                    <label className="min-w-0 flex-1">
                      <span className="sr-only">Zone {index + 1} name</span>
                      <input
                        type="text"
                        value={draft.zoneNames[index] ?? ""}
                        onChange={(event) =>
                          updateZoneName(index, event.target.value)
                        }
                        maxLength={MAX_ZONE_LABEL_LENGTH}
                        placeholder={defaultZoneName(index)}
                        autoComplete="off"
                        aria-invalid={errors.zoneNames ? true : undefined}
                        aria-describedby={
                          errors.zoneNames
                            ? "stream-zone-names-error"
                            : undefined
                        }
                        className="h-8 w-full min-w-0 rounded-md border-0 bg-transparent px-0 text-xs font-medium text-on-surface placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      />
                    </label>
                    <span className="tnum shrink-0 text-xs text-muted">
                      {pseudoSet ? zoneRangeLabel(pseudoSet, index) : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
            {errors.zoneNames ? (
              <p
                id="stream-zone-names-error"
                className="mt-2 text-xs font-medium text-error"
              >
                {errors.zoneNames}
              </p>
            ) : null}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-outline pt-4">
            <Button type="submit" className="h-10 px-5">
              {draft.id === "new" ? "Save zone set" : "Save changes"}
            </Button>
            <Button variant="ghost" onClick={closeEditor}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {!loaded ? (
        <p className="text-sm text-muted" role="status">
          Loading saved stream zones…
        </p>
      ) : sets.length === 0 && !draft ? (
        <div className="flex flex-col items-center rounded-2xl surface-3d px-5 py-10 text-center shadow-panel sm:px-8">
          <MascotBadge pose="plan" size={64} className="mb-4" />
          <h3 className="display-title text-[1.3rem] text-on-surface">
            No stream zones yet
          </h3>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
            Create a zone set for power, heart rate, pace, gradient, cadence,
            or any other recorded or derived stream. Use any anchor values you
            like, such as cadence bands, grades, or climb rates that matter to
            your training.
          </p>
          <Button className="mt-5" onClick={startCreate} disabled={draft !== null}>
            <Plus aria-hidden="true" className="size-4" strokeWidth={1.9} />
            Create a zone set
          </Button>
        </div>
      ) : sets.length > 0 ? (
        <ul className="grid gap-3">
          {sets.map((set) => (
            <SetCard
              key={set.id}
              set={set}
              onEdit={() => startEdit(set)}
              onDelete={() => {
                removeZoneSet(set.id);
                if (draft?.id === set.id) setDraft(null);
                setNotice(`Removed “${set.name}”.`);
              }}
            />
          ))}
        </ul>
      ) : null}

      <p className="text-xs leading-relaxed text-muted">
        Zone sets are saved in this browser and sync to your account. Time in
        zones uses the recorded samples, so a 1-second activity and a
        smart-recorded activity can differ slightly.
      </p>
    </section>
  );
}
