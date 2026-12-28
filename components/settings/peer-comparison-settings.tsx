"use client";

import { useId, useState } from "react";
import { useAccountSync } from "@/components/account/account-sync-provider";
import { usePreferences } from "@/components/providers/preferences-provider";
import { CollapsibleSection } from "@/components/settings/collapsible-section";
import { SettingRow } from "@/components/settings/setting-row";
import { HeightField } from "@/components/ui/height-field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { ApiClientError, apiJson } from "@/lib/api-client";
import { clearPeerDigest } from "@/lib/peer/client";
import {
  PEER_AGE_BANDS,
  PEER_AGE_BAND_LABELS,
  PEER_GENDER_ANSWERS,
  PEER_GENDER_LABELS,
  PEER_HEIGHT_BAND_LABELS,
  isPeerAgeBand,
  isPeerGender,
  peerHeightBandForCm,
  type PeerAgeBand,
} from "@/lib/peer/compare";
import {
  defaultTrainingProfile,
  type TrainingProfile,
} from "@/lib/training-profile";

const selectClass =
  "h-10 w-full rounded-lg border border-outline-strong bg-surface px-3 text-sm text-on-surface transition-colors duration-150 focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/50 disabled:opacity-60 sm:max-w-[14rem]";

/**
 * Settings → Account → Peer comparison. Lets the athlete set their age group,
 * gender, and height, join or leave peer comparison, and removes saved best
 * times when they leave or change group.
 */
export function PeerComparisonSettings({
  disabled = false,
  accountReady = true,
}: {
  /** Demo sessions are read-only. */
  disabled?: boolean;
  /** True when a signed-in zone2 account is present. */
  accountReady?: boolean;
}) {
  const { preferences, setPreference } = usePreferences();
  const sync = useAccountSync();
  const profile = preferences.trainingProfile;
  const ageBand = profile?.ageBand ?? null;
  const gender = profile?.gender ?? null;
  const heightCm = profile?.heightCm ?? null;
  const heightBand = peerHeightBandForCm(heightCm);
  const participant = isPeerAgeBand(ageBand) && isPeerGender(gender);
  const optedIn = profile?.peerComparison === true;
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ageId = useId();
  const genderId = useId();
  const heightId = useId();
  const heightHintId = useId();
  const joinLabelId = useId();
  const controlsDisabled = disabled || saving;

  function saveProfile(patch: Partial<TrainingProfile>) {
    setPreference({
      trainingProfile: {
        ...(profile ?? defaultTrainingProfile()),
        ...patch,
      },
    });
  }

  /** Delete saved bests from the server and forget the local send digest. */
  async function removeStoredBests(): Promise<boolean> {
    if (!sync.enabled) {
      clearPeerDigest();
      return true;
    }
    try {
      await apiJson<{ ok: true }>("/api/peer/bests", { method: "DELETE" });
      clearPeerDigest();
      return true;
    } catch (caught) {
      // A deployment without the peer store has nothing stored to remove.
      if (
        caught instanceof ApiClientError &&
        (caught.code === "peer_store_not_configured" ||
          caught.code === "peer_store_not_ready")
      ) {
        clearPeerDigest();
        return true;
      }
      return false;
    }
  }

  async function applyGroupChange(patch: Partial<TrainingProfile>) {
    const nextAgeBand = patch.ageBand !== undefined ? patch.ageBand : ageBand;
    const nextGender = patch.gender !== undefined ? patch.gender : gender;
    const nextHeightCm =
      patch.heightCm !== undefined ? patch.heightCm : heightCm;
    const nextParticipant =
      isPeerAgeBand(nextAgeBand) && isPeerGender(nextGender);
    const wasOptedIn = optedIn;
    const groupChanged =
      nextAgeBand !== ageBand ||
      nextGender !== gender ||
      peerHeightBandForCm(nextHeightCm) !== heightBand;
    if (!nextParticipant && wasOptedIn) {
      saveProfile({ ...patch, peerComparison: false });
    } else {
      saveProfile(patch);
    }
    setMessage(null);
    setError(null);
    if (!wasOptedIn || !sync.enabled || !groupChanged) return;
    setSaving(true);
    const removed = await removeStoredBests();
    setSaving(false);
    if (!removed) {
      setError(
        "Saved your answers, but your old group could not be removed yet. Open Fitness → Volume to refresh it.",
      );
      return;
    }
    setMessage(
      nextParticipant
        ? "Saved. Your best times join the new group the next time you open Fitness → Volume."
        : "Saved. Peer comparison is off because the group is incomplete, and your saved times were removed.",
    );
  }

  async function handleJoinChange(next: boolean) {
    if (!participant && next) return;
    setMessage(null);
    setError(null);
    if (next) {
      saveProfile({ peerComparison: true });
      setMessage(
        "Peer comparison is on. Your best times join the group the next time you open Fitness → Volume.",
      );
      return;
    }
    setSaving(true);
    saveProfile({ peerComparison: false });
    const removed = await removeStoredBests();
    setSaving(false);
    if (removed) {
      setMessage("Peer comparison is off. Your times were removed from the group.");
    } else {
      setError(
        "Peer comparison is off. Your saved times could not be removed yet. Open Fitness → Volume to finish.",
      );
    }
  }

  const joinDescription = participant
    ? "Your best times at standard run, ride, and swim distances are saved with your age group, gender, and optional height group to make group averages. No names, activities, or individual times are shared. Turn it off to remove your times."
    : "Choose an age group and a gender other than “Prefer not to say” to join.";

  return (
    <CollapsibleSection
      title="Peer comparison"
      description="Compare your best times with other athletes in the same age group, gender, and height group. Joining is optional; groups show only totals and medians."
      headingId="peer-comparison-settings"
    >
      <div className="divide-y divide-outline">
        <div className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center sm:gap-8 sm:px-6">
          <div>
            <label
              htmlFor={ageId}
              className="text-sm font-medium text-on-surface"
            >
              Age group
            </label>
            <p className="mt-0.5 max-w-md text-sm leading-relaxed text-muted">
              Places you in one age group for peer comparison.
            </p>
          </div>
          <select
            id={ageId}
            name="peer-age-band"
            value={ageBand ?? ""}
            disabled={controlsDisabled}
            onChange={(event) => {
              const next: PeerAgeBand | null = isPeerAgeBand(event.target.value)
                ? event.target.value
                : null;
              void applyGroupChange({ ageBand: next });
            }}
            className={selectClass}
          >
            <option value="">Not set</option>
            {PEER_AGE_BANDS.map((band) => (
              <option key={band} value={band}>
                {PEER_AGE_BAND_LABELS[band]}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center sm:gap-8 sm:px-6">
          <div>
            <label
              htmlFor={genderId}
              className="text-sm font-medium text-on-surface"
            >
              Gender
            </label>
            <p className="mt-0.5 max-w-md text-sm leading-relaxed text-muted">
              Used only to group peer comparison numbers.
            </p>
          </div>
          <select
            id={genderId}
            name="peer-gender"
            value={gender ?? ""}
            disabled={controlsDisabled}
            onChange={(event) => {
              const next = PEER_GENDER_ANSWERS.find(
                (answer) => answer === event.target.value,
              );
              void applyGroupChange({ gender: next ?? null });
            }}
            className={selectClass}
          >
            <option value="">Not set</option>
            {PEER_GENDER_ANSWERS.map((answer) => (
              <option key={answer} value={answer}>
                {PEER_GENDER_LABELS[answer]}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center sm:gap-8 sm:px-6">
          <div>
            <label
              htmlFor={heightId}
              className="text-sm font-medium text-on-surface"
            >
              Height
            </label>
            <p
              id={heightHintId}
              className="mt-0.5 max-w-md text-sm leading-relaxed text-muted"
            >
              {heightBand
                ? `Sets your height group for peer comparison (${PEER_HEIGHT_BAND_LABELS[heightBand]}).`
                : "Optional. Sets your height group for peer comparison."}
            </p>
          </div>
          <HeightField
            id={heightId}
            valueCm={heightCm}
            describedBy={heightHintId}
            disabled={controlsDisabled}
            onChange={(next) => void applyGroupChange({ heightCm: next })}
          />
        </div>

        <SettingRow
          labelId={joinLabelId}
          title="Join peer comparison"
          description={
            accountReady
              ? joinDescription
              : "Create or sign in to a zone2 account with backend sync to join peer comparison."
          }
          control={
            <ToggleSwitch
              labelledBy={joinLabelId}
              checked={optedIn}
              disabled={
                controlsDisabled || !accountReady || (!participant && !optedIn)
              }
              onChange={(next) => void handleJoinChange(next)}
            />
          }
        />

        {error ? (
          <div className="px-5 py-4 sm:px-6">
            <InlineAlert tone="error">{error}</InlineAlert>
          </div>
        ) : message ? (
          <div className="px-5 py-4 sm:px-6">
            <p role="status" className="text-sm leading-relaxed text-muted">
              {message}
            </p>
          </div>
        ) : null}
      </div>
    </CollapsibleSection>
  );
}
