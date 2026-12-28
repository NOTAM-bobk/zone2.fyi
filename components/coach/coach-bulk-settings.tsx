"use client";

import { useId, useMemo, useState } from "react";
import { Check, LoaderCircle, Plus, Settings2, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { inputClassName } from "@/components/ui/secret-input";
import {
  useCoachAthleteSettings,
  useSaveCoachAthleteSettings,
  type CoachBulkSettingsPatch,
} from "@/hooks/use-coach-groups";
import { ApiClientError } from "@/lib/api-client";
import type {
  CoachAthlete,
  CoachAthleteFeaturesView,
  CoachAthleteSettingsView,
  CoachAthleteZonesView,
  CoachCustomField,
} from "@/lib/coach/types";
import { cn } from "@/lib/utils";

const GROUPS_MIGRATION = "supabase/migrations/20270105000000_coach_groups.sql";

const ZONE_FIELDS: readonly {
  key: keyof CoachAthleteZonesView;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: string;
}[] = [
  { key: "ftpWatts", label: "FTP", unit: "W", min: 50, max: 2_000, step: "1" },
  { key: "lthr", label: "Threshold heart rate", unit: "bpm", min: 100, max: 250, step: "1" },
  { key: "maxHeartRate", label: "Max heart rate", unit: "bpm", min: 100, max: 250, step: "1" },
  { key: "restingHeartRate", label: "Resting heart rate", unit: "bpm", min: 30, max: 100, step: "1" },
  { key: "thresholdPaceMps", label: "Threshold pace", unit: "m/s", min: 1, max: 10, step: "0.01" },
];

const FEATURE_FIELDS: readonly {
  key: keyof CoachAthleteFeaturesView;
  label: string;
  hint: string;
}[] = [
  {
    key: "directMessages",
    label: "Direct messages",
    hint: "Coach and athlete can message each other.",
  },
  {
    key: "activityNotes",
    label: "Activity notes",
    hint: "Shared activity notes and coach notes stay on.",
  },
  {
    key: "calendarPlanning",
    label: "Calendar planning",
    hint: "Coach can add planned activities to the calendar.",
  },
  {
    key: "planSharing",
    label: "Plan sharing",
    hint: "Training plans can be shared with the athlete.",
  },
  {
    key: "groupChat",
    label: "Group chat",
    hint: "Squad and group conversations.",
  },
];

type FeatureChoice = "keep" | "on" | "off";
type FeatureEdit = "on" | "off";

function pageError(caught: unknown, fallback: string): string {
  return caught instanceof Error && caught.message ? caught.message : fallback;
}

function featureChoiceLabel(choice: boolean | undefined): string {
  if (choice === true) return "On";
  if (choice === false) return "Off";
  return "Not set";
}

function FieldRow({
  field,
  index,
  onChange,
  onRemove,
  disabled,
}: {
  field: CoachCustomField;
  index: number;
  onChange: (next: CoachCustomField) => void;
  onRemove: () => void;
  disabled: boolean;
}) {
  const baseId = useId();
  return (
    <div className="grid gap-2 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto]">
      <label className="min-w-0">
        <span className="sr-only">Field {index + 1} name</span>
        <input
          id={`${baseId}-key`}
          type="text"
          value={field.key}
          maxLength={40}
          disabled={disabled}
          placeholder="Field name, e.g. Squad"
          onChange={(event) => onChange({ ...field, key: event.target.value })}
          className={inputClassName(false, "h-10 text-sm sm:h-9")}
        />
      </label>
      <label className="min-w-0">
        <span className="sr-only">Field {index + 1} value</span>
        <input
          id={`${baseId}-value`}
          type="text"
          value={field.value}
          maxLength={200}
          disabled={disabled}
          placeholder="Value"
          onChange={(event) => onChange({ ...field, value: event.target.value })}
          className={inputClassName(false, "h-10 text-sm sm:h-9")}
        />
      </label>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled={disabled}
        onClick={onRemove}
        aria-label={`Remove field ${index + 1}`}
        className="justify-self-end text-muted hover:text-on-surface"
      >
        <Trash2 aria-hidden="true" className="size-4" strokeWidth={1.8} />
      </Button>
    </div>
  );
}

function BulkSettingsForm({
  athletes,
  initial,
  onApplied,
}: {
  athletes: CoachAthlete[];
  /** Saved values for a single selected athlete, or null for several. */
  initial: CoachAthleteSettingsView | null;
  onApplied: (count: number) => void;
}) {
  const save = useSaveCoachAthleteSettings();
  const fieldsId = useId();
  const zonesId = useId();
  const featuresId = useId();
  const [fields, setFields] = useState<CoachCustomField[]>(
    () => initial?.customFields.map((field) => ({ ...field })) ?? [],
  );
  const [fieldsDirty, setFieldsDirty] = useState(false);
  const [zoneEdits, setZoneEdits] = useState<
    Partial<Record<keyof CoachAthleteZonesView, string>>
  >({});
  const [featureEdits, setFeatureEdits] = useState<
    Partial<Record<keyof CoachAthleteFeaturesView, FeatureEdit>>
  >({});
  const [error, setError] = useState<string | null>(null);

  const single = athletes.length === 1 ? athletes[0] : null;

  function changeFields(next: CoachCustomField[]) {
    setFields(next);
    setFieldsDirty(true);
    setError(null);
  }

  function addField() {
    if (fields.length >= 20) {
      setError("Use up to 20 custom fields.");
      return;
    }
    changeFields([...fields, { key: "", value: "" }]);
  }

  function buildPatch(): CoachBulkSettingsPatch | string {
    const patch: CoachBulkSettingsPatch = {};
    if (fieldsDirty) {
      const cleaned = fields.map((field) => ({
        key: field.key.trim(),
        value: field.value.trim(),
      }));
      if (cleaned.some((field) => field.key.length === 0)) {
        return "Enter a name for every custom field, or remove the empty row.";
      }
      const seen = new Set<string>();
      for (const field of cleaned) {
        const lower = field.key.toLowerCase();
        if (seen.has(lower)) {
          return "Custom field names must be unique.";
        }
        seen.add(lower);
      }
      patch.customFields = cleaned;
    }

    const zones: CoachAthleteZonesView = {};
    for (const zone of ZONE_FIELDS) {
      const raw = zoneEdits[zone.key];
      if (raw === undefined) continue;
      const trimmed = raw.trim();
      if (trimmed === "") {
        zones[zone.key] = null;
        continue;
      }
      const value = Number(trimmed);
      if (!Number.isFinite(value) || value < zone.min || value > zone.max) {
        return `${zone.label} must be between ${zone.min} and ${zone.max} ${zone.unit}.`;
      }
      zones[zone.key] = value;
    }
    if (Object.keys(zones).length > 0) patch.zones = zones;

    const features: CoachAthleteFeaturesView = {};
    for (const feature of FEATURE_FIELDS) {
      const edit = featureEdits[feature.key];
      if (edit === undefined) continue;
      features[feature.key] = edit === "on";
    }
    if (Object.keys(features).length > 0) patch.features = features;

    if (
      patch.customFields === undefined &&
      patch.zones === undefined &&
      patch.features === undefined
    ) {
      return "Change at least one setting before applying.";
    }
    return patch;
  }

  const hasChanges =
    fieldsDirty ||
    Object.keys(zoneEdits).length > 0 ||
    Object.keys(featureEdits).length > 0;

  async function handleApply() {
    if (save.isPending) return;
    const patch = buildPatch();
    if (typeof patch === "string") {
      setError(patch);
      return;
    }
    setError(null);
    try {
      await save.mutateAsync({
        athletes: athletes.map((athlete) => athlete.publicId),
        settings: patch,
      });
      onApplied(athletes.length);
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.message) {
        setError(caught.message);
      } else {
        setError(pageError(caught, "Could not save athlete settings. Try again."));
      }
    }
  }

  return (
    <div className="space-y-5">
      <section aria-labelledby={fieldsId}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 id={fieldsId} className="text-sm font-semibold text-on-surface">
              Custom fields
            </h3>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              {single
                ? "Edit the saved fields for this athlete, or leave them untouched to keep them."
                : "Applying replaces the custom fields for every selected athlete. Leave untouched to keep each athlete's fields."}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addField}
            disabled={save.isPending}
          >
            <Plus aria-hidden="true" className="size-3.5" strokeWidth={2} />
            Add field
          </Button>
        </div>
        {fields.length > 0 ? (
          <div className="mt-3 space-y-2">
            {fields.map((field, index) => (
              <FieldRow
                key={index}
                field={field}
                index={index}
                disabled={save.isPending}
                onChange={(next) =>
                  changeFields(
                    fields.map((entry, entryIndex) =>
                      entryIndex === index ? next : entry,
                    ),
                  )
                }
                onRemove={() =>
                  changeFields(fields.filter((_, entryIndex) => entryIndex !== index))
                }
              />
            ))}
          </div>
        ) : (
          <p className="mt-2 rounded-xl border border-dashed border-outline px-3 py-2.5 text-xs text-muted">
            {fieldsDirty
              ? "No custom fields. Applying removes them from the selected athletes."
              : "No custom fields set. Add a field to give athletes labels like squad, category, or season."}
          </p>
        )}
      </section>

      <section aria-labelledby={zonesId} className="border-t border-outline pt-4">
        <h3 id={zonesId} className="text-sm font-semibold text-on-surface">
          Zones
        </h3>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">
          Leave a field blank to keep each athlete&apos;s current value. Type a
          value to set it for all selected athletes, or clear a single
          athlete&apos;s saved value by deleting the text.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {ZONE_FIELDS.map((zone) => {
            const existing = single ? initial?.zones[zone.key] : undefined;
            const value = zoneEdits[zone.key] ?? "";
            return (
              <label key={zone.key} className="min-w-0">
                <span className="mb-1 block text-xs font-medium text-muted">
                  {zone.label} ({zone.unit})
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={zone.min}
                  max={zone.max}
                  step={zone.step}
                  value={value}
                  disabled={save.isPending}
                  placeholder={
                    single && existing !== undefined && existing !== null
                      ? `Keep current: ${existing}`
                      : "Keep current"
                  }
                  onChange={(event) => {
                    setZoneEdits((current) => ({
                      ...current,
                      [zone.key]: event.target.value,
                    }));
                    setError(null);
                  }}
                  className={cn(inputClassName(false), "tnum")}
                />
              </label>
            );
          })}
        </div>
      </section>

      <section aria-labelledby={featuresId} className="border-t border-outline pt-4">
        <h3 id={featuresId} className="text-sm font-semibold text-on-surface">
          Features
        </h3>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">
          Turn features on or off for every selected athlete. Leave a row on
          Keep current to keep each athlete&apos;s own setting.
        </p>
        <div className="mt-3 divide-y divide-outline rounded-xl border border-outline">
          {FEATURE_FIELDS.map((feature) => {
            const existing = single ? initial?.features[feature.key] : undefined;
            const choice: FeatureChoice = featureEdits[feature.key] ?? "keep";
            const selectId = `${featuresId}-${feature.key}`;
            return (
              <div
                key={feature.key}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3"
              >
                <label htmlFor={selectId} className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-on-surface">
                    {feature.label}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                    {feature.hint}
                  </span>
                </label>
                <select
                  id={selectId}
                  value={choice}
                  disabled={save.isPending}
                  onChange={(event) => {
                    const next = event.target.value as FeatureChoice;
                    setFeatureEdits((current) => {
                      const copy = { ...current };
                      if (next === "keep") delete copy[feature.key];
                      else copy[feature.key] = next;
                      return copy;
                    });
                    setError(null);
                  }}
                  className={inputClassName(false, "h-10 w-auto min-w-36 py-0 text-sm sm:h-9")}
                >
                  <option value="keep">
                    Keep current
                    {single ? ` (${featureChoiceLabel(existing)})` : ""}
                  </option>
                  <option value="on">On</option>
                  <option value="off">Off</option>
                </select>
              </div>
            );
          })}
        </div>
      </section>

      {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-outline pt-4">
        <Button
          type="button"
          onClick={() => void handleApply()}
          disabled={!hasChanges || save.isPending}
        >
          {save.isPending ? (
            <LoaderCircle
              aria-hidden="true"
              className="size-4 animate-spin motion-reduce:animate-none"
            />
          ) : (
            <Check aria-hidden="true" className="size-4" strokeWidth={2} />
          )}
          {save.isPending
            ? "Saving..."
            : `Apply to ${athletes.length} ${athletes.length === 1 ? "athlete" : "athletes"}`}
        </Button>
        <p className="text-xs text-muted">
          Only the settings you change are applied.
        </p>
      </div>
    </div>
  );
}

/**
 * Configure several accepted athletes at once: select who to update, then
 * apply custom fields, zones, or feature switches. Unchanged blocks keep each
 * athlete's own saved settings.
 */
export function CoachBulkSettings({
  athletes,
  onClose,
}: {
  athletes: readonly CoachAthlete[];
  onClose: () => void;
}) {
  const headingId = useId();
  const settingsQuery = useCoachAthleteSettings(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const settings = settingsQuery.data?.settings ?? {};
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const selectedAthletes = useMemo(
    () => athletes.filter((athlete) => selectedSet.has(athlete.publicId)),
    [athletes, selectedSet],
  );
  const selectionKey = selectedAthletes
    .map((athlete) => athlete.publicId)
    .sort()
    .join("|");
  const singleInitial =
    selectedAthletes.length === 1
      ? (settings[selectedAthletes[0]!.publicId] ?? null)
      : null;

  function toggle(publicId: string) {
    setNotice(null);
    setSelected((current) =>
      current.includes(publicId)
        ? current.filter((id) => id !== publicId)
        : [...current, publicId],
    );
  }

  const configured = settingsQuery.data?.configured !== false;

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-2xl surface-3d p-4 shadow-panel sm:p-5"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="hidden size-10 shrink-0 place-items-center rounded-xl bg-primary-container text-on-primary-container sm:grid"
        >
          <Settings2 className="size-5" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="display-title text-[1.2rem] text-on-surface">
            Configure several athletes
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            Select athletes, then set custom fields, zones, or feature switches
            for all of them at once. Values you do not change stay as they are
            for each athlete.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClose}
          aria-label="Close bulk athlete settings"
        >
          <X aria-hidden="true" className="size-4" strokeWidth={1.9} />
          Close
        </Button>
      </div>

      {notice ? (
        <p
          role="status"
          className="mt-4 rounded-xl border border-[color-mix(in_oklab,var(--data)_30%,transparent)] bg-data-soft px-3.5 py-2.5 text-sm text-on-surface"
        >
          {notice}
        </p>
      ) : null}

      {settingsQuery.isError ? (
        <InlineAlert tone="error" className="mt-4">
          {pageError(
            settingsQuery.error,
            "Could not load athlete settings. Try again.",
          )}
        </InlineAlert>
      ) : null}

      {!configured ? (
        <InlineAlert tone="info" className="mt-4">
          Saved athlete settings need group storage on this deployment. Run{" "}
          <code className="rounded bg-surface-container px-1.5 py-0.5 font-mono text-[0.72rem]">
            {GROUPS_MIGRATION}
          </code>{" "}
          in the Supabase SQL editor, then reload this page.
        </InlineAlert>
      ) : (
        <>
          <InlineAlert tone="info" className="mt-4">
            Settings are saved for each athlete here, but custom fields, zones,
            and feature switches do not change athlete pages or features yet.
          </InlineAlert>
          <fieldset className="mt-5">
            <legend className="text-sm font-semibold text-on-surface">
              Athletes to update
            </legend>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <p className="text-xs text-muted">
                {selected.length} of {athletes.length} selected
              </p>
              <button
                type="button"
                onClick={() => {
                  setNotice(null);
                  setSelected(athletes.map((athlete) => athlete.publicId));
                }}
                className="rounded-md text-xs font-medium text-secondary underline-offset-4 transition-colors duration-150 hover:text-on-surface hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                Select all
              </button>
              {selected.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setSelected([]);
                  }}
                  className="rounded-md text-xs font-medium text-secondary underline-offset-4 transition-colors duration-150 hover:text-on-surface hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Clear selection
                </button>
              ) : null}
            </div>
            {athletes.length === 0 ? (
              <p className="mt-2 rounded-xl border border-dashed border-outline px-3 py-3 text-xs text-muted">
                Accepted athletes appear here once they accept your coach
                request.
              </p>
            ) : (
              <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {athletes.map((athlete) => {
                  const checked = selectedSet.has(athlete.publicId);
                  return (
                    <li key={athlete.publicId}>
                      <label
                        className={cn(
                          "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 transition-colors duration-150",
                          checked
                            ? "border-primary bg-primary-container/25"
                            : "border-outline bg-surface hover:border-outline-strong hover:bg-surface-muted/60",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(athlete.publicId)}
                          className="size-4 shrink-0 accent-[var(--primary)]"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-on-surface">
                            {athlete.name}
                          </span>
                          <span className="block truncate font-mono text-[0.68rem] text-muted">
                            {athlete.publicId}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </fieldset>

          {selectedAthletes.length > 0 ? (
            <div className="mt-5 border-t border-outline pt-5">
              {settingsQuery.isPending ? (
                <p role="status" className="text-sm text-muted">
                  Loading saved athlete settings...
                </p>
              ) : (
                <BulkSettingsForm
                  key={selectionKey}
                  athletes={selectedAthletes}
                  initial={singleInitial}
                  onApplied={(count) => {
                    setNotice(
                      `Saved settings for ${count} ${count === 1 ? "athlete" : "athletes"}. These settings are stored and do not change athlete features yet.`,
                    );
                  }}
                />
              )}
            </div>
          ) : (
            <p className="mt-4 rounded-xl border border-dashed border-outline px-3.5 py-3 text-sm text-muted">
              Select one or more athletes to edit their shared settings.
            </p>
          )}
        </>
      )}
    </section>
  );
}
