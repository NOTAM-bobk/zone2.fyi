"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { inputClassName } from "@/components/ui/secret-input";
import { useActivityLayout } from "@/hooks/use-activity-layout";
import {
  ACTIVITY_PANEL_TAB_OPTIONS,
  CHART_LAYOUT_HEIGHT_OPTIONS,
  CHART_LAYOUT_SPORT_OPTIONS,
  CHART_PANEL_LABELS,
  CUSTOM_PANEL_FIELDS,
  CUSTOM_PANEL_KIND_OPTIONS,
  CUSTOM_PANEL_STREAM_OPTIONS,
  MAX_CUSTOM_PANELS,
  MAX_PANEL_FIELDS,
  MAX_PANEL_TEXT_LENGTH,
  MAX_PANEL_TITLE_LENGTH,
  SUMMARY_LAYOUT_OPTIONS,
  chartSportForGroup,
  createCustomPanelId,
  orderStatLabels,
  resolveSportChartLayout,
  type ActivityPanelTab,
  type ChartLayoutHeight,
  type ChartLayoutSport,
  type CustomPanel,
  type CustomPanelKind,
  type CustomPanelStream,
  type SummaryLayoutStyle,
} from "@/lib/activity-layout";
import type { SportGroupId } from "@/lib/sports";
import { cn } from "@/lib/utils";

const PANEL_TAB_LABEL: Record<ActivityPanelTab, string> = Object.fromEntries(
  ACTIVITY_PANEL_TAB_OPTIONS.map((option) => [option.value, option.label]),
) as Record<ActivityPanelTab, string>;

const PANEL_KIND_LABEL: Record<CustomPanelKind, string> = Object.fromEntries(
  CUSTOM_PANEL_KIND_OPTIONS.map((option) => [option.value, option.label]),
) as Record<CustomPanelKind, string>;

type PanelDraft = {
  title: string;
  tab: ActivityPanelTab;
  kind: CustomPanelKind;
  text: string;
  fields: string[];
  stream: CustomPanelStream;
};

const EMPTY_DRAFT: PanelDraft = {
  title: "",
  tab: "analysis",
  kind: "stats",
  text: "",
  fields: [],
  stream: "watts",
};

function draftFromPanel(panel: CustomPanel): PanelDraft {
  return {
    title: panel.title,
    tab: panel.tab,
    kind: panel.kind,
    text: panel.text,
    fields: [...panel.fields],
    stream: panel.stream ?? "watts",
  };
}

/**
 * Customize dialog for the activity page: summary layout and fields, plus
 * custom panels placed on activity tabs (Lab feature).
 */
export function ActivityLayoutSettings({
  open,
  onClose,
  headerLabels,
  group = "other",
}: {
  open: boolean;
  onClose: () => void;
  headerLabels: readonly string[];
  /** Sport group of the open activity; picks the starting chart layout. */
  group?: SportGroupId;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { preferences } = usePreferences();
  const {
    layout,
    setSummaryStyle,
    toggleStatHidden,
    moveStat,
    savePanel,
    removePanel,
    resetLayout,
    moveChartPanel,
    toggleChartHidden,
    setChartHeight,
    resetCharts,
  } = useActivityLayout();

  const [chartSport, setChartSport] = useState<ChartLayoutSport | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PanelDraft>(EMPTY_DRAFT);
  const [formOpen, setFormOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      if (dialog?.open) dialog.close();
    };
  }, [open]);

  const orderedLabels = useMemo(
    () => orderStatLabels(headerLabels, layout.statOrder),
    [headerLabels, layout.statOrder],
  );
  const activeSport = chartSport ?? chartSportForGroup(group);
  const chartLayout = useMemo(
    () => resolveSportChartLayout(layout, activeSport),
    [activeSport, layout],
  );

  if (!open) return null;

  const labOn = preferences.betaFeatures;
  const canAddPanel = layout.panels.length < MAX_CUSTOM_PANELS;

  function closeDialog() {
    setChartSport(null);
    setFormOpen(false);
    setEditingId(null);
    setError(null);
    setConfirmDelete(null);
    setConfirmReset(false);
    onClose();
  }

  function openNewPanel() {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setError(null);
    setFormOpen(true);
  }

  function openEditPanel(panel: CustomPanel) {
    setEditingId(panel.id);
    setDraft(draftFromPanel(panel));
    setError(null);
    setFormOpen(true);
  }

  function toggleDraftField(field: string) {
    setDraft((current) => {
      const active = current.fields.includes(field);
      if (!active && current.fields.length >= MAX_PANEL_FIELDS) return current;
      return {
        ...current,
        fields: active
          ? current.fields.filter((item) => item !== field)
          : [...current.fields, field],
      };
    });
  }

  function submitPanel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = draft.title.trim();
    if (!title) {
      setError("Add a title for the panel.");
      return;
    }
    if (draft.kind === "stats" && draft.fields.length === 0) {
      setError("Pick at least one field for the panel.");
      return;
    }
    const panel: CustomPanel = {
      id:
        editingId ??
        createCustomPanelId(layout.panels.map((item) => item.id)),
      title,
      tab: draft.tab,
      kind: draft.kind,
      text: draft.kind === "note" ? draft.text : "",
      fields: draft.kind === "stats" ? draft.fields : [],
      stream: draft.kind === "stream" ? draft.stream : null,
    };
    const saved = savePanel(panel, editingId ?? undefined);
    if (!saved) {
      setError(
        "Could not save this panel. Check that site storage is allowed and try again.",
      );
      return;
    }
    setError(null);
    setFormOpen(false);
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
  }

  return (
    <dialog
      ref={dialogRef}
      className="sheet-dialog"
      aria-modal="true"
      aria-labelledby="activity-customize-heading"
      onCancel={(event) => {
        event.preventDefault();
        closeDialog();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) closeDialog();
      }}
    >
      <div className="pointer-events-none flex h-full w-full items-end justify-center sm:items-center sm:p-6">
        <div className="sheet-panel pointer-events-auto flex max-h-[92dvh] w-full max-w-[44rem] flex-col overflow-hidden rounded-t-2xl border border-outline bg-surface text-on-surface shadow-panel sm:max-h-[88dvh] sm:rounded-2xl">
          <div className="flex items-start justify-between gap-4 border-b border-outline px-6 pb-4 pt-6 sm:px-8">
            <div className="min-w-0">
              <h2
                id="activity-customize-heading"
                className="display-title text-xl text-on-surface sm:text-2xl"
              >
                Customize activity
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Choose how the summary and charts look. Synced to your account.
              </p>
            </div>
            <button
              type="button"
              onClick={closeDialog}
              aria-label="Close customize dialog"
              className="grid size-9 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 sm:px-8">
            <section aria-labelledby="summary-layout-heading">
              <h3
                id="summary-layout-heading"
                className="text-sm font-semibold text-on-surface"
              >
                Summary layout
              </h3>
              <div className="mt-2">
                <SegmentedControl<SummaryLayoutStyle>
                  name="activity-summary-layout"
                  labelledBy="summary-layout-heading"
                  value={layout.summaryStyle}
                  options={SUMMARY_LAYOUT_OPTIONS.map((option) => ({
                    value: option.value,
                    label: option.label,
                  }))}
                  onChange={setSummaryStyle}
                />
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Row keeps the classic line of figures. Grid wraps them into
                columns. Compact uses smaller figures in tight rows.
              </p>
            </section>

            <section
              aria-labelledby="summary-fields-heading"
              className="mt-6 border-t border-outline pt-5"
            >
              <h3
                id="summary-fields-heading"
                className="text-sm font-semibold text-on-surface"
              >
                Summary fields
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                Turn fields off to hide them, or change their order. Fields
                without data for an activity stay hidden anyway.
              </p>
              {orderedLabels.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm text-muted">
                  This activity has no summary fields to arrange.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-outline rounded-xl border border-outline">
                  {orderedLabels.map((label, index) => {
                    const visible = !layout.hiddenStats.includes(label);
                    const labelId = `summary-field-${index}`;
                    return (
                      <li
                        key={label}
                        className="flex flex-wrap items-center gap-2 px-3.5 py-2.5"
                      >
                        <span
                          id={labelId}
                          className={cn(
                            "min-w-0 flex-1 basis-32 truncate text-sm",
                            visible
                              ? "font-medium text-on-surface"
                              : "text-muted",
                          )}
                        >
                          {label}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => moveStat(label, -1, orderedLabels)}
                            disabled={index === 0}
                            aria-label={`Move ${label} up`}
                            className="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-35"
                          >
                            <ArrowUp aria-hidden="true" className="size-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveStat(label, 1, orderedLabels)}
                            disabled={index === orderedLabels.length - 1}
                            aria-label={`Move ${label} down`}
                            className="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-35"
                          >
                            <ArrowDown aria-hidden="true" className="size-4" />
                          </button>
                          <ToggleSwitch
                            labelledBy={labelId}
                            checked={visible}
                            onChange={() => toggleStatHidden(label)}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section
              aria-labelledby="charts-heading"
              className="mt-6 border-t border-outline pt-5"
            >
              <h3
                id="charts-heading"
                className="text-sm font-semibold text-on-surface"
              >
                Charts
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                Reorder, resize, or hide stream charts. Each sport keeps its
                own layout. Channels the activity did not record stay hidden.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
                <div className="min-w-0 max-w-full">
                  <span id="chart-sport-label" className="sr-only">
                    Sport for chart layout
                  </span>
                  <SegmentedControl<ChartLayoutSport>
                    name="activity-chart-sport"
                    labelledBy="chart-sport-label"
                    value={activeSport}
                    options={CHART_LAYOUT_SPORT_OPTIONS.map((option) => ({
                      value: option.value,
                      label: option.label,
                    }))}
                    onChange={setChartSport}
                  />
                </div>
                <div className="min-w-0 max-w-full">
                  <span id="chart-height-label" className="sr-only">
                    Chart height
                  </span>
                  <SegmentedControl<ChartLayoutHeight>
                    name="activity-chart-height"
                    labelledBy="chart-height-label"
                    value={chartLayout.height}
                    options={CHART_LAYOUT_HEIGHT_OPTIONS.map((option) => ({
                      value: option.value,
                      label: option.label,
                    }))}
                    onChange={(height) => setChartHeight(activeSport, height)}
                  />
                </div>
              </div>
              <ul className="mt-3 divide-y divide-outline rounded-xl border border-outline">
                {chartLayout.order.map((panelId, index) => {
                  const visible = !chartLayout.hidden.includes(panelId);
                  const label = CHART_PANEL_LABELS[panelId];
                  const labelId = `chart-channel-${activeSport}-${panelId}`;
                  return (
                    <li
                      key={panelId}
                      className="flex flex-wrap items-center gap-2 px-3.5 py-2.5"
                    >
                      <span
                        id={labelId}
                        className={cn(
                          "min-w-0 flex-1 basis-32 truncate text-sm",
                          visible
                            ? "font-medium text-on-surface"
                            : "text-muted",
                        )}
                      >
                        {label}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveChartPanel(activeSport, panelId, -1)}
                          disabled={index === 0}
                          aria-label={`Move ${label} up`}
                          className="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-35"
                        >
                          <ArrowUp aria-hidden="true" className="size-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveChartPanel(activeSport, panelId, 1)}
                          disabled={index === chartLayout.order.length - 1}
                          aria-label={`Move ${label} down`}
                          className="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-35"
                        >
                          <ArrowDown aria-hidden="true" className="size-4" />
                        </button>
                        <ToggleSwitch
                          labelledBy={labelId}
                          checked={visible}
                          onChange={() => toggleChartHidden(activeSport, panelId)}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-3 flex items-center justify-between gap-3">
                <p className="text-xs text-muted">
                  Torque is estimated from power and cadence when a ride has
                  no torque stream.
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => resetCharts(activeSport)}
                  disabled={!layout.charts[activeSport]}
                >
                  <RotateCcw aria-hidden="true" className="size-3.5" />
                  Reset
                </Button>
              </div>
            </section>

            <section
              aria-labelledby="custom-panels-heading"
              className="mt-6 border-t border-outline pt-5"
            >
              <h3
                id="custom-panels-heading"
                className="text-sm font-semibold text-on-surface"
              >
                Custom panels
              </h3>
              {!labOn ? (
                <p className="mt-2 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm leading-relaxed text-muted">
                  Custom panels are a Lab feature. Turn on Lab features in{" "}
                  <Link
                    href="/settings#lab"
                    className="font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
                  >
                    Settings → Lab features
                  </Link>{" "}
                  to add your own panels to activity tabs.
                </p>
              ) : (
                <>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">
                    Add stat tiles, a stream chart, or a text panel to any
                    activity tab. Up to {MAX_CUSTOM_PANELS} panels.
                  </p>

                  {layout.panels.length > 0 ? (
                    <ul className="mt-3 divide-y divide-outline rounded-xl border border-outline">
                      {layout.panels.map((panel) => (
                        <li
                          key={panel.id}
                          className="flex flex-wrap items-center gap-2 px-3.5 py-2.5"
                        >
                          <div className="min-w-0 flex-1 basis-40">
                            <p className="break-words text-sm font-medium text-on-surface">
                              {panel.title}
                            </p>
                            <p className="mt-0.5 text-xs text-muted">
                              {PANEL_TAB_LABEL[panel.tab]} ·{" "}
                              {PANEL_KIND_LABEL[panel.kind]}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditPanel(panel)}
                              aria-label={`Edit panel ${panel.title}`}
                              className="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            >
                              <Pencil aria-hidden="true" className="size-3.5" />
                            </button>
                            {confirmDelete === panel.id ? (
                              <>
                                <Button
                                  type="button"
                                  variant="danger"
                                  size="sm"
                                  onClick={() => {
                                    removePanel(panel.id);
                                    setConfirmDelete(null);
                                  }}
                                >
                                  Delete panel
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setConfirmDelete(null)}
                                >
                                  Keep
                                </Button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDelete(panel.id)}
                                aria-label={`Delete panel ${panel.title}`}
                                className="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                              >
                                <Trash2 aria-hidden="true" className="size-3.5" />
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {formOpen ? (
                    <form
                      onSubmit={submitPanel}
                      className="mt-3 space-y-4 rounded-xl border border-outline p-4"
                    >
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="block min-w-0 sm:col-span-2">
                          <span className="mb-1 block text-xs font-medium text-muted">
                            Panel title
                          </span>
                          <input
                            type="text"
                            value={draft.title}
                            onChange={(event) =>
                              setDraft({ ...draft, title: event.target.value })
                            }
                            maxLength={MAX_PANEL_TITLE_LENGTH}
                            placeholder="e.g. Fuel and effort"
                            autoComplete="off"
                            className={inputClassName(false, "h-9 text-sm")}
                          />
                        </label>
                        <label className="block min-w-0">
                          <span className="mb-1 block text-xs font-medium text-muted">
                            Tab
                          </span>
                          <select
                            value={draft.tab}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                tab: event.target.value as ActivityPanelTab,
                              })
                            }
                            className={inputClassName(false, "h-9 text-sm")}
                          >
                            {ACTIVITY_PANEL_TAB_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block min-w-0">
                          <span className="mb-1 block text-xs font-medium text-muted">
                            Content
                          </span>
                          <select
                            value={draft.kind}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                kind: event.target.value as CustomPanelKind,
                              })
                            }
                            className={inputClassName(false, "h-9 text-sm")}
                          >
                            {CUSTOM_PANEL_KIND_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <p className="text-xs leading-relaxed text-muted">
                        {
                          CUSTOM_PANEL_KIND_OPTIONS.find(
                            (option) => option.value === draft.kind,
                          )?.hint
                        }
                      </p>

                      {draft.kind === "stats" ? (
                        <fieldset>
                          <legend className="text-xs font-medium text-muted">
                            Fields (up to {MAX_PANEL_FIELDS})
                          </legend>
                          <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                            {CUSTOM_PANEL_FIELDS.map((field) => {
                              const checked = draft.fields.includes(field.id);
                              const full =
                                !checked &&
                                draft.fields.length >= MAX_PANEL_FIELDS;
                              return (
                                <label
                                  key={field.id}
                                  className={cn(
                                    "flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm",
                                    full
                                      ? "cursor-not-allowed text-muted/60"
                                      : "cursor-pointer text-on-surface hover:bg-surface-muted/60",
                                  )}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={full}
                                    onChange={() => toggleDraftField(field.id)}
                                    className="size-4 accent-[var(--primary)]"
                                  />
                                  {field.label}
                                </label>
                              );
                            })}
                          </div>
                        </fieldset>
                      ) : null}

                      {draft.kind === "stream" ? (
                        <label className="block min-w-0">
                          <span className="mb-1 block text-xs font-medium text-muted">
                            Stream
                          </span>
                          <select
                            value={draft.stream}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                stream: event.target.value as CustomPanelStream,
                              })
                            }
                            className={inputClassName(false, "h-9 text-sm")}
                          >
                            {CUSTOM_PANEL_STREAM_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}

                      {draft.kind === "note" ? (
                        <label className="block min-w-0">
                          <span className="mb-1 block text-xs font-medium text-muted">
                            Text
                          </span>
                          <textarea
                            value={draft.text}
                            onChange={(event) =>
                              setDraft({ ...draft, text: event.target.value })
                            }
                            rows={4}
                            maxLength={MAX_PANEL_TEXT_LENGTH}
                            placeholder="Cues, how it felt, or what to repeat next time."
                            className={inputClassName(false, "min-h-24 py-2 text-sm")}
                          />
                        </label>
                      ) : null}

                      {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setFormOpen(false);
                            setEditingId(null);
                            setError(null);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button type="submit" size="sm">
                          {editingId ? "Save panel" : "Add panel"}
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={openNewPanel}
                        disabled={!canAddPanel}
                      >
                        <Plus aria-hidden="true" className="size-3.5" />
                        Add panel
                      </Button>
                      {!canAddPanel ? (
                        <span className="text-xs text-muted">
                          You have the maximum of {MAX_CUSTOM_PANELS} panels.
                        </span>
                      ) : null}
                    </div>
                  )}
                </>
              )}
            </section>

            <section className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-outline pt-5">
              <p className="text-xs leading-relaxed text-muted">
                Hidden fields and order save for every activity on your account.
                {layout.panels.length > 0 && !labOn
                  ? " Saved panels stay hidden while Lab features are off."
                  : ""}
              </p>
              {confirmReset ? (
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      resetLayout();
                      setConfirmReset(false);
                      setFormOpen(false);
                      setEditingId(null);
                    }}
                  >
                    Reset everything
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmReset(false)}
                  >
                    Keep
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmReset(true)}
                >
                  <RotateCcw aria-hidden="true" className="size-3.5" />
                  Reset layout
                </Button>
              )}
            </section>
          </div>
        </div>
      </div>
    </dialog>
  );
}

