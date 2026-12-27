"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bike,
  CalendarDays,
  Check,
  CheckCircle2,
  CircleHelp,
  Flag,
  Footprints,
  Gauge,
  HeartPulse,
  Layers,
  Link2,
  ListChecks,
  LoaderCircle,
  Trophy,
  Users,
  Waves,
  Zap,
} from "lucide-react";
import { CopyPublicIdButton } from "@/components/account/copy-public-id";
import {
  CoachFirstAthleteStep,
  type FirstAthleteRequest,
} from "@/components/onboarding/coach-first-athlete-step";
import { usePreferences } from "@/components/providers/preferences-provider";
import { AddConnectionForm } from "@/components/settings/connection-forms";
import { AccentPicker } from "@/components/ui/accent-picker";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Mascot } from "@/components/ui/mascot";
import { inputClassName } from "@/components/ui/secret-input";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import {
  SegmentedControl,
  type SegmentedOption,
} from "@/components/ui/segmented-control";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import {
  cleanDisplayNameInput,
  DISPLAY_NAME_MAX,
  type AccountInfo,
} from "@/lib/account/rules";
import { ApiClientError, apiJson } from "@/lib/api-client";
import { formatDayShort } from "@/lib/calendar-format";
import {
  addDays,
  isValidDateKey,
  startOfWeekKey,
} from "@/lib/date-keys";
import { getPlanTemplate } from "@/lib/plan-templates";
import type { GoogleNotice } from "@/lib/google/notices";
import {
  ACCENT_OPTIONS,
  type AccountMode,
  type CalendarView,
  type ThemePreference,
} from "@/lib/prefs";
import {
  EFFORT_TRACKER_LABELS,
  HOURS_PER_WEEK_CHOICES,
  RACE_DISTANCE_OPTIONS,
  SESSIONS_PER_WEEK_CHOICES,
  TRAINING_EXPERIENCE_HINTS,
  TRAINING_EXPERIENCE_LABELS,
  TRAINING_EXPERIENCE_LEVELS,
  TRAINING_GOAL_LABELS,
  TRAINING_SPORT_LABELS,
  WEEKLY_MODE_LABELS,
  daysToRace,
  defaultTrainingProfile,
  effortTrackersForSport,
  planDaysPerWeek,
  trainingProfileSummary,
  type EffortTracker,
  type TrainingExperience,
  type TrainingGoal,
  type TrainingProfile,
  type TrainingSport,
  type WeeklyTrainingMode,
} from "@/lib/training-profile";
import type { ProviderStatus } from "@/lib/providers";
import { cn } from "@/lib/utils";
import type { UnitSystem } from "@/lib/units";

type WearableProvider = "intervals" | "garmin";

type StepId =
  | "profile"
  | "sport"
  | "goal"
  | "race"
  | "weekly"
  | "experience"
  | "effort"
  | "mode"
  | "athlete"
  | "wearable"
  | "google"
  | "settings"
  | "finish";

type OnboardingStep = {
  id: StepId;
  label: string;
};

const ACCOUNT_MODE_OPTIONS: readonly {
  value: AccountMode;
  label: string;
  summary: string;
  points: readonly string[];
  icon: typeof Activity;
}[] = [
  {
    value: "athlete",
    label: "Athlete",
    summary: "Train, plan, and follow your fitness.",
    points: [
      "Calendar, activities, and planning",
      "Fitness, wellness, and progress",
      "AI coach and athlete brain",
    ],
    icon: Footprints,
  },
  {
    value: "coach",
    label: "Coach",
    summary: "Manage athletes, workouts, and messages.",
    points: [
      "Today view and coach calendar",
      "Athletes and workout library",
      "Messages with your athletes",
    ],
    icon: Users,
  },
];

const WEARABLES: readonly {
  id: WearableProvider;
  name: string;
  summary: string;
  icon: typeof Activity;
}[] = [
  {
    id: "intervals",
    name: "intervals.icu",
    summary: "Syncs Garmin, COROS, Wahoo, Zwift, and most watches.",
    icon: Activity,
  },
  {
    id: "garmin",
    name: "Garmin Connect",
    summary: "Adds sleep, HRV, steps, and activities with a Garmin API key.",
    icon: HeartPulse,
  },
];

const SPORT_OPTIONS: readonly {
  value: TrainingSport;
  label: string;
  summary: string;
  icon: typeof Activity;
}[] = [
  {
    value: "run",
    label: "Run",
    summary: "Running is your main training.",
    icon: Footprints,
  },
  {
    value: "ride",
    label: "Ride",
    summary: "Cycling is your main training.",
    icon: Bike,
  },
  {
    value: "swim",
    label: "Swim",
    summary: "Swimming is your main training.",
    icon: Waves,
  },
  {
    value: "tri",
    label: "Triathlon",
    summary: "Swim, bike, and run for triathlon.",
    icon: Trophy,
  },
  {
    value: "mix",
    label: "Mix",
    summary: "You mix several sports through the week.",
    icon: Layers,
  },
];

const GOAL_OPTIONS: readonly {
  value: TrainingGoal;
  label: string;
  summary: string;
  points: readonly string[];
  icon: typeof Activity;
}[] = [
  {
    value: "race",
    label: "Race",
    summary: "A race with a date and distance.",
    points: [
      "Builds your plan to race day",
      "Adds a countdown on Planning",
    ],
    icon: Flag,
  },
  {
    value: "fitness",
    label: TRAINING_GOAL_LABELS.fitness,
    summary: "Train steadily without a race date.",
    points: ["Keeps steady weekly volume", "No countdown or taper"],
    icon: HeartPulse,
  },
];

const EXPERIENCE_OPTIONS: readonly {
  value: TrainingExperience;
  label: string;
  summary: string;
}[] = TRAINING_EXPERIENCE_LEVELS.map((value) => ({
  value,
  label: TRAINING_EXPERIENCE_LABELS[value],
  summary: TRAINING_EXPERIENCE_HINTS[value],
}));

const EFFORT_ICONS: Record<EffortTracker, typeof Activity> = {
  heartRate: HeartPulse,
  pace: Gauge,
  power: Zap,
  unsure: CircleHelp,
};

const EFFORT_HINTS: Record<EffortTracker, string> = {
  heartRate: "Heart-rate zones show first on charts and in Tools.",
  pace: "Pace zones show first on charts and in Tools.",
  power: "Power zones show first on charts and in Tools.",
  unsure: "Heart-rate zones show first until you pick a tracker.",
};

const WEEKLY_MODE_OPTIONS: readonly SegmentedOption<WeeklyTrainingMode>[] = [
  { value: "sessions", label: WEEKLY_MODE_LABELS.sessions },
  { value: "hours", label: WEEKLY_MODE_LABELS.hours },
];

const GOOGLE_APPS: readonly {
  id: "tasks" | "calendar";
  name: string;
  summary: string;
  icon: typeof Activity;
}[] = [
  {
    id: "tasks",
    name: "Google Tasks",
    summary: "Show tasks on your calendar and complete or move them from a day.",
    icon: ListChecks,
  },
  {
    id: "calendar",
    name: "Google Calendar",
    summary:
      "See Google events on your calendar and copy planned training to Google Calendar.",
    icon: CalendarDays,
  },
];

const UNIT_OPTIONS: readonly SegmentedOption<UnitSystem>[] = [
  { value: "metric", label: "Metric" },
  { value: "imperial", label: "Imperial" },
];

const THEME_OPTIONS: readonly SegmentedOption<ThemePreference>[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const WEEK_START_OPTIONS: readonly SegmentedOption<"1" | "0">[] = [
  { value: "1", label: "Monday" },
  { value: "0", label: "Sunday" },
];

const VIEW_OPTIONS: readonly SegmentedOption<CalendarView>[] = [
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "agenda", label: "Agenda" },
];

function summaryChangeClass(): string {
  return "w-fit rounded-md text-xs font-medium text-secondary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
}

export function OnboardingFlow({
  account,
  providers,
  googleConfigured = false,
  initialStep,
  googleTasksNotice = null,
  googleCalendarNotice = null,
}: {
  account: AccountInfo;
  providers: Pick<
    ProviderStatus,
    "intervals" | "garmin" | "googleTasks" | "googleCalendar"
  >;
  googleConfigured?: boolean;
  initialStep?: "google";
  googleTasksNotice?: GoogleNotice | null;
  googleCalendarNotice?: GoogleNotice | null;
}) {
  const { preferences, setPreference } = usePreferences();
  const todayKey = useTodayKey();
  const [stepError, setStepError] = useState<string | null>(null);
  const profile = preferences.trainingProfile;
  const nameId = useId();
  const nameErrorId = useId();
  const publicLabelId = useId();
  const raceDateId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const didMountRef = useRef(false);
  const [savedProfile, setSavedProfile] = useState({
    displayName: account.displayName,
    namePublic: account.namePublic,
  });
  const [nameInput, setNameInput] = useState(account.displayName);
  const [namePublic, setNamePublic] = useState(account.namePublic);
  const [nameError, setNameError] = useState<string | undefined>();
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [firstAthlete, setFirstAthlete] =
    useState<FirstAthleteRequest | null>(null);
  const [activeWearable, setActiveWearable] = useState<WearableProvider>(
    providers.garmin && !providers.intervals ? "garmin" : "intervals",
  );
  const [connectedNow, setConnectedNow] = useState<
    Partial<Record<WearableProvider, boolean>>
  >({});

  const connected = {
    intervals: providers.intervals || Boolean(connectedNow.intervals),
    garmin: providers.garmin || Boolean(connectedNow.garmin),
  };
  const unitSystem = useUnitSystem(connected.intervals);
  const hasWearable = connected.intervals || connected.garmin;
  const isCoachMode = preferences.accountMode === "coach";
  const googleConnected = {
    tasks: providers.googleTasks,
    calendar: providers.googleCalendar,
  };
  const showGoogleStep =
    googleConfigured || googleConnected.tasks || googleConnected.calendar;

  const steps = useMemo<OnboardingStep[]>(() => {
    const list: OnboardingStep[] = [
      { id: "profile", label: "Name" },
      { id: "sport", label: "Sport" },
      { id: "goal", label: "Goal" },
    ];
    // The race step only shows when the goal is a race, so the questions
    // stay short for general fitness.
    if (preferences.trainingProfile?.goal === "race") {
      list.push({ id: "race", label: "Race" });
    }
    list.push(
      { id: "weekly", label: "Training time" },
      { id: "experience", label: "Experience" },
      { id: "effort", label: "Effort" },
      { id: "mode", label: "Mode" },
    );
    if (preferences.accountMode === "coach") {
      list.push({ id: "athlete", label: "First athlete" });
    }
    list.push({ id: "wearable", label: "Wearable" });
    if (showGoogleStep) list.push({ id: "google", label: "Google apps" });
    list.push(
      { id: "settings", label: "Basics" },
      { id: "finish", label: "Finish" },
    );
    return list;
  }, [
    preferences.accountMode,
    preferences.trainingProfile?.goal,
    showGoogleStep,
  ]);
  const [stepIndex, setStepIndex] = useState(() => {
    const index = steps.findIndex((step) => step.id === initialStep);
    return index > 0 ? index : 0;
  });

  const safeStepIndex = Math.min(stepIndex, steps.length - 1);
  const currentStep = steps[safeStepIndex]!;

  const destinationLabel = isCoachMode
    ? "Coach home"
    : connected.intervals
      ? "your calendar"
      : connected.garmin
        ? "Recovery"
        : "your calendar";
  const homeHref = isCoachMode
    ? "/coach"
    : connected.intervals
      ? "/calendar"
      : connected.garmin
        ? "/fitness"
        : "/calendar";

  const modeLabel = isCoachMode ? "Coach" : "Athlete";
  const accentLabel =
    ACCENT_OPTIONS.find((option) => option.value === preferences.accent)
      ?.label ?? "Neutral";
  const themeLabel =
    preferences.theme === "light"
      ? "Light"
      : preferences.theme === "dark"
        ? "Dark"
        : "System";
  const weekLabel = preferences.firstDayOfWeek === 1 ? "Monday" : "Sunday";
  const viewLabel =
    preferences.defaultCalendarView === "week"
      ? "Week"
      : preferences.defaultCalendarView === "month"
        ? "Month"
        : "Agenda";
  const unitLabel = unitSystem === "imperial" ? "Imperial" : "Metric";

  const wearableSummary =
    connected.intervals && connected.garmin
      ? "intervals.icu and Garmin Connect"
      : connected.intervals
        ? "intervals.icu"
        : connected.garmin
          ? "Garmin Connect"
          : "Not connected yet";
  const googleSummary =
    googleConnected.tasks && googleConnected.calendar
      ? "Google Tasks and Google Calendar"
      : googleConnected.tasks
        ? "Google Tasks"
        : googleConnected.calendar
          ? "Google Calendar"
          : "Not connected yet";

  useEffect(() => {
    window.scrollTo({ top: 0 });
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [safeStepIndex]);

  function goToStep(next: number) {
    setStepError(null);
    setStepIndex(Math.max(0, Math.min(next, steps.length - 1)));
  }

  function goTo(id: StepId) {
    setStepError(null);
    const next = steps.findIndex((step) => step.id === id);
    if (next >= 0) setStepIndex(next);
  }

  function saveProfile(patch: Partial<TrainingProfile>) {
    setPreference({
      trainingProfile: {
        ...(preferences.trainingProfile ?? defaultTrainingProfile()),
        ...patch,
      },
    });
  }

  function selectSport(next: TrainingSport) {
    const distanceOptions = RACE_DISTANCE_OPTIONS[next];
    const previous = preferences.trainingProfile;
    const raceTemplateId =
      previous?.raceTemplateId &&
      distanceOptions.some(
        (option) => option.templateId === previous.raceTemplateId,
      )
        ? previous.raceTemplateId
        : null;
    const effortOptions = effortTrackersForSport(next);
    const effortTracking =
      previous?.effortTracking && effortOptions.includes(previous.effortTracking)
        ? previous.effortTracking
        : null;
    saveProfile({ mainSport: next, raceTemplateId, effortTracking });
    setStepError(null);
  }

  function selectGoal(next: TrainingGoal) {
    saveProfile(
      next === "fitness"
        ? { goal: next, raceDate: null, raceTemplateId: null }
        : { goal: next },
    );
    setStepError(null);
  }

  function handleRaceContinue() {
    const sport = preferences.trainingProfile?.mainSport ?? "run";
    const options = RACE_DISTANCE_OPTIONS[sport];
    const raceTemplateId =
      preferences.trainingProfile?.raceTemplateId ??
      options[0]?.templateId ??
      null;
    const raceDate = preferences.trainingProfile?.raceDate ?? null;
    if (!raceTemplateId) {
      setStepError("Choose a race distance.");
      return;
    }
    if (!todayKey) return;
    if (!raceDate || !isValidDateKey(raceDate)) {
      setStepError("Pick your race date.");
      return;
    }
    if (raceDate <= todayKey) {
      setStepError("Pick a race date after today.");
      return;
    }
    const template = getPlanTemplate(raceTemplateId);
    const earliestRaceWeek = addDays(
      startOfWeekKey(todayKey, 1),
      (template.minWeeks - 1) * 7,
    );
    if (raceDate < earliestRaceWeek) {
      setStepError(
        `A ${template.name} plan needs at least ${template.minWeeks} weeks. Pick a date on or after ${formatDayShort(
          earliestRaceWeek,
          true,
        )}.`,
      );
      return;
    }
    saveProfile({ raceTemplateId, raceDate });
    goTo("weekly");
  }

  function handleWeeklyContinue() {
    const mode: WeeklyTrainingMode = profile?.weeklyMode ?? "sessions";
    const fallback = mode === "sessions" ? 4 : 5;
    const value = profile?.weeklyValue ?? fallback;
    saveProfile({ weeklyMode: mode, weeklyValue: value });
    goTo("experience");
  }

  async function handleProfileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingProfile) return;
    setNameError(undefined);
    setProfileError(null);
    const cleaned = cleanDisplayNameInput(nameInput);
    if (cleaned.length < 2) {
      setNameError("Enter your name, at least 2 characters.");
      return;
    }
    if (cleaned.length > DISPLAY_NAME_MAX) {
      setNameError("Keep your name to 60 characters or fewer.");
      return;
    }
    if (
      cleaned === savedProfile.displayName &&
      namePublic === savedProfile.namePublic
    ) {
      goTo("sport");
      return;
    }
    setSavingProfile(true);
    try {
      const data = await apiJson<{ ok: true; account: AccountInfo }>(
        "/api/account",
        {
          method: "PATCH",
          body: JSON.stringify({ displayName: cleaned, namePublic }),
        },
      );
      setSavedProfile({
        displayName: data.account.displayName,
        namePublic: data.account.namePublic,
      });
      setNameInput(data.account.displayName);
      setNamePublic(data.account.namePublic);
      goTo("sport");
    } catch (caught) {
      if (caught instanceof ApiClientError) {
        if (caught.field === "displayName") setNameError(caught.message);
        else setProfileError(caught.message);
      } else {
        setProfileError("Could not save your name. Try again.");
      }
    } finally {
      setSavingProfile(false);
    }
  }

  function handleConnected() {
    setConnectedNow((current) => ({
      ...current,
      [activeWearable]: true,
    }));
  }

  const activeWearableMeta =
    WEARABLES.find((item) => item.id === activeWearable) ?? WEARABLES[0]!;

  const sportValue = profile?.mainSport ?? null;
  const goalValue = profile?.goal ?? null;
  const effortOptions = effortTrackersForSport(sportValue);
  const effortValue =
    profile?.effortTracking && effortOptions.includes(profile.effortTracking)
      ? profile.effortTracking
      : null;
  const weeklyMode: WeeklyTrainingMode = profile?.weeklyMode ?? "sessions";
  const weeklyValue =
    profile?.weeklyValue ?? (weeklyMode === "sessions" ? 4 : 5);
  const weeklyDays = planDaysPerWeek(weeklyMode, weeklyValue);
  const raceSport = sportValue ?? "run";
  const raceOptions = RACE_DISTANCE_OPTIONS[raceSport];
  const raceDistance = profile?.raceTemplateId ?? null;
  const firstName = savedProfile.displayName.trim().split(/\s+/)[0] || "there";
  const profileSummary = trainingProfileSummary(profile);
  const profileRaceDays =
    todayKey && profile?.goal === "race" && profile.raceDate
      ? daysToRace(profile.raceDate, todayKey)
      : null;

  const headingClass =
    "display-title text-[1.55rem] leading-tight text-on-surface focus:outline-none sm:text-[1.85rem]";
  const introClass = "mt-2 max-w-xl text-sm leading-relaxed text-muted";
  const footerClass =
    "mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-outline pt-5";
  const backIcon = (
    <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.9} />
  );
  const nextIcon = (
    <ArrowRight aria-hidden="true" className="size-4" strokeWidth={1.9} />
  );

  return (
    <main className="stage-glow min-h-dvh px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(0.75rem+env(safe-area-inset-top))] sm:px-6 sm:pb-10 sm:pt-4 md:px-8">
      <div className="mx-auto w-full max-w-2xl">
        <header className="flex items-center justify-between gap-3 py-2">
          <div className="flex items-center gap-2">
            <Mascot
              bare
              pose="run"
              size={36}
              className="-rotate-6 opacity-90"
            />
            <span className="wordmark text-[1.1rem] leading-none text-on-surface">
              zone2.fyi
            </span>
          </div>
          <p className="tnum text-xs text-muted">
            Step {safeStepIndex + 1} of {steps.length}
          </p>
        </header>

        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={1}
          aria-valuemax={steps.length}
          aria-valuenow={safeStepIndex + 1}
          className="mt-3 flex gap-1.5"
        >
          {steps.map((item, index) => (
            <span
              key={item.id}
              aria-hidden="true"
              className={cn(
                "h-1 flex-1 rounded-full transition-colors duration-200 motion-reduce:transition-none",
                index <= safeStepIndex ? "bg-primary" : "bg-surface-container",
              )}
            />
          ))}
        </div>

        <section className="mt-5 rounded-2xl surface-3d p-5 shadow-panel sm:p-7">
          {currentStep.id === "profile" ? (
            <form onSubmit={handleProfileSubmit} noValidate>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                What&apos;s your name?
              </h1>
              <p className={introClass}>
                This is how you show up in zone2.fyi. You can change it later in
                Settings.
              </p>

              <div className="mt-6 divide-y divide-outline rounded-xl border border-outline">
                <div className="px-4 py-4 sm:px-5">
                  <label
                    htmlFor={nameId}
                    className="block text-sm font-medium text-on-surface"
                  >
                    Your name
                  </label>
                  <input
                    id={nameId}
                    name="displayName"
                    type="text"
                    value={nameInput}
                    onChange={(event) => {
                      setNameInput(event.target.value);
                      setNameError(undefined);
                      setProfileError(null);
                    }}
                    maxLength={DISPLAY_NAME_MAX}
                    autoComplete="name"
                    required
                    placeholder="e.g. Alex Morgan"
                    disabled={savingProfile}
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={nameError ? nameErrorId : undefined}
                    className={inputClassName(Boolean(nameError), "mt-1.5")}
                  />
                  {nameError ? (
                    <p
                      id={nameErrorId}
                      role="alert"
                      className="mt-1.5 text-sm text-error"
                    >
                      {nameError}
                    </p>
                  ) : null}
                </div>

                <div className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6 sm:px-5">
                  <div>
                    <p
                      id={publicLabelId}
                      className="text-sm font-medium text-on-surface"
                    >
                      Public account
                    </p>
                    <p className="mt-1 max-w-md text-xs leading-relaxed text-muted">
                      When on, people can search for your name in Messages and
                      add you to groups. When off, they can add you only with
                      your public ID.
                    </p>
                  </div>
                  <ToggleSwitch
                    labelledBy={publicLabelId}
                    checked={namePublic}
                    disabled={savingProfile}
                    onChange={(next) => {
                      setNamePublic(next);
                      setProfileError(null);
                    }}
                  />
                </div>
              </div>

              {profileError ? (
                <div className="mt-4">
                  <InlineAlert tone="error">{profileError}</InlineAlert>
                </div>
              ) : null}

              <div className={footerClass}>
                <p className="hidden text-xs text-muted sm:block">
                  Your name and public setting save together.
                </p>
                <Button
                  type="submit"
                  size="lg"
                  disabled={savingProfile}
                  className="ml-auto"
                >
                  {savingProfile ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="size-4 animate-spin motion-reduce:animate-none"
                    />
                  ) : null}
                  {savingProfile ? "Saving..." : "Continue"}
                  {savingProfile ? null : nextIcon}
                </Button>
              </div>
            </form>
          ) : null}

          {currentStep.id === "sport" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                What&apos;s your main sport, {firstName}?
              </h1>
              <p className={introClass}>
                This picks your default charts and the zones that show first.
                You can change it any time.
              </p>
              <div
                role="radiogroup"
                aria-label="Main sport"
                className="mt-5 grid gap-3 sm:grid-cols-2"
              >
                {SPORT_OPTIONS.map((option) => {
                  const Icon = option.icon;
                  const selected = sportValue === option.value;
                  return (
                    <label
                      key={option.value}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                        selected
                          ? "border-primary bg-primary-container/45"
                          : "border-outline bg-surface hover:bg-surface-muted/60",
                      )}
                    >
                      <input
                        type="radio"
                        name="onboarding-sport"
                        value={option.value}
                        checked={selected}
                        onChange={() => selectSport(option.value)}
                        className="sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "grid size-9 shrink-0 place-items-center rounded-lg",
                          selected
                            ? "bg-primary text-on-primary"
                            : "bg-surface-muted text-muted",
                        )}
                      >
                        <Icon className="size-4" strokeWidth={1.85} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-on-surface">
                            {option.label}
                          </span>
                          {selected ? (
                            <CheckCircle2
                              aria-hidden="true"
                              className="size-4 shrink-0 text-secondary"
                              strokeWidth={2}
                            />
                          ) : null}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted">
                          {option.summary}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goTo("profile")}
                >
                  {backIcon}
                  Back
                </Button>
                <Button
                  size="lg"
                  disabled={!sportValue}
                  onClick={() => goTo("goal")}
                >
                  Continue
                  {nextIcon}
                </Button>
              </div>
            </>
          ) : null}

          {currentStep.id === "goal" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                What are you training for?
              </h1>
              <p className={introClass}>
                Your goal sets your plan and whether Planning shows a race
                countdown.
              </p>
              <div
                role="radiogroup"
                aria-label="Training goal"
                className="mt-5 grid gap-3 sm:grid-cols-2"
              >
                {GOAL_OPTIONS.map((option) => {
                  const Icon = option.icon;
                  const selected = goalValue === option.value;
                  return (
                    <label
                      key={option.value}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                        selected
                          ? "border-primary bg-primary-container/45"
                          : "border-outline bg-surface hover:bg-surface-muted/60",
                      )}
                    >
                      <input
                        type="radio"
                        name="onboarding-goal"
                        value={option.value}
                        checked={selected}
                        onChange={() => selectGoal(option.value)}
                        className="sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "grid size-9 shrink-0 place-items-center rounded-lg",
                          selected
                            ? "bg-primary text-on-primary"
                            : "bg-surface-muted text-muted",
                        )}
                      >
                        <Icon className="size-4" strokeWidth={1.85} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-on-surface">
                            {option.label}
                          </span>
                          {selected ? (
                            <CheckCircle2
                              aria-hidden="true"
                              className="size-4 shrink-0 text-secondary"
                              strokeWidth={2}
                            />
                          ) : null}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted">
                          {option.summary}
                        </span>
                        <span className="mt-2.5 flex flex-col gap-1.5">
                          {option.points.map((point) => (
                            <span
                              key={point}
                              className="flex items-start gap-1.5 text-xs leading-relaxed text-muted"
                            >
                              <Check
                                aria-hidden="true"
                                className="mt-0.5 size-3 shrink-0 text-secondary"
                                strokeWidth={2.4}
                              />
                              {point}
                            </span>
                          ))}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goTo("sport")}
                >
                  {backIcon}
                  Back
                </Button>
                <p className="order-last w-full text-xs text-muted sm:order-none sm:w-auto">
                  {goalValue === "race"
                    ? "Next: your race distance and date."
                    : "Next: how much time you have each week."}
                </p>
                <Button
                  size="lg"
                  disabled={!goalValue}
                  onClick={() => goToStep(safeStepIndex + 1)}
                >
                  {goalValue === "race" ? "Set your race" : "Continue"}
                  {nextIcon}
                </Button>
              </div>
            </>
          ) : null}

          {currentStep.id === "race" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                Which race are you aiming for?
              </h1>
              <p className={introClass}>
                {sportValue
                  ? `Pick the distance closest to your ${TRAINING_SPORT_LABELS[
                      sportValue
                    ].toLowerCase()} race and the race date.`
                  : "Pick a distance and the race date."}{" "}
                Your plan counts down to this day.
              </p>
              <div className="mt-6 space-y-5">
                <div>
                  <p
                    id="onboarding-race-distance-label"
                    className="text-sm font-medium text-on-surface"
                  >
                    Race distance
                  </p>
                  <div
                    role="radiogroup"
                    aria-labelledby="onboarding-race-distance-label"
                    className="mt-2 flex flex-wrap gap-2"
                  >
                    {raceOptions.map((option) => {
                      const selected = raceDistance === option.templateId;
                      return (
                        <label
                          key={option.templateId}
                          className={cn(
                            "cursor-pointer rounded-lg border px-3 py-2 text-sm font-medium transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                            selected
                              ? "border-primary bg-primary-container/45 text-on-surface"
                              : "border-outline bg-surface text-muted hover:bg-surface-muted/60 hover:text-on-surface",
                          )}
                        >
                          <input
                            type="radio"
                            name="onboarding-race-distance"
                            value={option.templateId}
                            checked={selected}
                            onChange={() => {
                              saveProfile({ raceTemplateId: option.templateId });
                              setStepError(null);
                            }}
                            className="sr-only"
                          />
                          {option.label}
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label
                    htmlFor={raceDateId}
                    className="block text-sm font-medium text-on-surface"
                  >
                    Race date
                  </label>
                  <input
                    id={raceDateId}
                    name="raceDate"
                    type="date"
                    value={profile?.raceDate ?? ""}
                    min={todayKey ?? undefined}
                    onChange={(event) => {
                      saveProfile({
                        raceDate: isValidDateKey(event.target.value)
                          ? event.target.value
                          : null,
                      });
                      setStepError(null);
                    }}
                    className={inputClassName(
                      Boolean(stepError),
                      "mt-1.5 max-w-xs tnum",
                    )}
                  />
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    Your plan starts from your next training week and tapers
                    into this date.
                  </p>
                </div>
              </div>
              {stepError ? (
                <div className="mt-4">
                  <InlineAlert tone="error">{stepError}</InlineAlert>
                </div>
              ) : null}
              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goTo("goal")}
                >
                  {backIcon}
                  Back
                </Button>
                <Button size="lg" onClick={handleRaceContinue}>
                  Continue
                  {nextIcon}
                </Button>
              </div>
            </>
          ) : null}

          {currentStep.id === "weekly" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                How much time do you have each week?
              </h1>
              <p className={introClass}>
                Pick the way you plan your week, then the amount. Your plan
                stays inside it.
              </p>
              <div className="mt-6 space-y-5">
                <div>
                  <span
                    id="onboarding-weekly-mode-label"
                    className="block text-sm font-medium text-on-surface"
                  >
                    Plan by
                  </span>
                  <div className="mt-2">
                    <SegmentedControl
                      name="onboarding-weekly-mode"
                      value={weeklyMode}
                      options={WEEKLY_MODE_OPTIONS}
                      onChange={(value) => {
                        saveProfile({
                          weeklyMode: value,
                          weeklyValue: value === "sessions" ? 4 : 5,
                        });
                        setStepError(null);
                      }}
                      labelledBy="onboarding-weekly-mode-label"
                      size="md"
                    />
                  </div>
                </div>
                <div>
                  <span
                    id="onboarding-weekly-value-label"
                    className="block text-sm font-medium text-on-surface"
                  >
                    {weeklyMode === "sessions"
                      ? "Sessions per week"
                      : "Hours per week"}
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby="onboarding-weekly-value-label"
                    className="mt-2 flex flex-wrap gap-2"
                  >
                    {(weeklyMode === "sessions"
                      ? SESSIONS_PER_WEEK_CHOICES
                      : HOURS_PER_WEEK_CHOICES
                    ).map((value) => {
                      const selected = weeklyValue === value;
                      return (
                        <label
                          key={value}
                          className={cn(
                            "min-w-11 cursor-pointer rounded-lg border px-3 py-2 text-center text-sm font-medium tnum transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                            selected
                              ? "border-primary bg-primary-container/45 text-on-surface"
                              : "border-outline bg-surface text-muted hover:bg-surface-muted/60 hover:text-on-surface",
                          )}
                        >
                          <input
                            type="radio"
                            name="onboarding-weekly-value"
                            value={value}
                            checked={selected}
                            onChange={() => {
                              saveProfile({ weeklyValue: value });
                              setStepError(null);
                            }}
                            className="sr-only"
                          />
                          {value}
                          {weeklyMode === "hours" ? " h" : ""}
                        </label>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    {weeklyMode === "sessions"
                      ? `${weeklyValue} sessions a week sets your plan to ${
                          weeklyDays ?? 4
                        } training days.`
                      : `${weeklyValue} hours a week builds around ${
                          weeklyDays ?? 4
                        } training days and a matched weekly distance.`}
                  </p>
                </div>
              </div>
              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goToStep(safeStepIndex - 1)}
                >
                  {backIcon}
                  Back
                </Button>
                <Button size="lg" onClick={handleWeeklyContinue}>
                  Continue
                  {nextIcon}
                </Button>
              </div>
            </>
          ) : null}

          {currentStep.id === "experience" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                How much structured training have you done?
              </h1>
              <p className={introClass}>
                This sets your plan level and how much the tips explain.
              </p>
              <div
                role="radiogroup"
                aria-label="Training experience"
                className="mt-5 grid gap-3"
              >
                {EXPERIENCE_OPTIONS.map((option) => {
                  const selected = profile?.experience === option.value;
                  return (
                    <label
                      key={option.value}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                        selected
                          ? "border-primary bg-primary-container/45"
                          : "border-outline bg-surface hover:bg-surface-muted/60",
                      )}
                    >
                      <input
                        type="radio"
                        name="onboarding-experience"
                        value={option.value}
                        checked={selected}
                        onChange={() => {
                          saveProfile({ experience: option.value });
                          setStepError(null);
                        }}
                        className="sr-only"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-on-surface">
                            {option.label}
                          </span>
                          {selected ? (
                            <CheckCircle2
                              aria-hidden="true"
                              className="size-4 shrink-0 text-secondary"
                              strokeWidth={2}
                            />
                          ) : null}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted">
                          {option.summary}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goTo("weekly")}
                >
                  {backIcon}
                  Back
                </Button>
                <Button
                  size="lg"
                  disabled={!profile?.experience}
                  onClick={() => goTo("effort")}
                >
                  Continue
                  {nextIcon}
                </Button>
              </div>
            </>
          ) : null}

          {currentStep.id === "effort" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                How do you track effort?
              </h1>
              <p className={introClass}>
                {sportValue
                  ? `We will put the zones you use first for your ${TRAINING_SPORT_LABELS[
                      sportValue
                    ].toLowerCase()} charts and tools.`
                  : "We will put the zones you use first on charts and tools."}
              </p>
              <div
                role="radiogroup"
                aria-label="Effort tracking"
                className="mt-5 grid gap-3 sm:grid-cols-2"
              >
                {effortOptions.map((option) => {
                  const Icon = EFFORT_ICONS[option];
                  const selected = effortValue === option;
                  return (
                    <label
                      key={option}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                        selected
                          ? "border-primary bg-primary-container/45"
                          : "border-outline bg-surface hover:bg-surface-muted/60",
                      )}
                    >
                      <input
                        type="radio"
                        name="onboarding-effort"
                        value={option}
                        checked={selected}
                        onChange={() => {
                          saveProfile({ effortTracking: option });
                          setStepError(null);
                        }}
                        className="sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "grid size-9 shrink-0 place-items-center rounded-lg",
                          selected
                            ? "bg-primary text-on-primary"
                            : "bg-surface-muted text-muted",
                        )}
                      >
                        <Icon className="size-4" strokeWidth={1.85} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-on-surface">
                            {EFFORT_TRACKER_LABELS[option]}
                          </span>
                          {selected ? (
                            <CheckCircle2
                              aria-hidden="true"
                              className="size-4 shrink-0 text-secondary"
                              strokeWidth={2}
                            />
                          ) : null}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted">
                          {EFFORT_HINTS[option]}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goTo("experience")}
                >
                  {backIcon}
                  Back
                </Button>
                <p className="order-last w-full text-xs text-muted sm:order-none sm:w-auto">
                  {effortValue
                    ? EFFORT_HINTS[effortValue]
                    : "Pick the one you use most."}
                </p>
                <Button
                  size="lg"
                  disabled={!effortValue}
                  onClick={() => goTo("mode")}
                >
                  Continue
                  {nextIcon}
                </Button>
              </div>
            </>
          ) : null}

          {currentStep.id === "mode" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                Athlete or coach?
              </h1>
              <p className={introClass}>
                This sets your navigation and home page. You can switch modes
                any time from the account menu.
              </p>

              <div
                role="radiogroup"
                aria-label="Account mode"
                className="mt-5 grid gap-3 sm:grid-cols-2"
              >
                {ACCOUNT_MODE_OPTIONS.map((option) => {
                  const Icon = option.icon;
                  const selected = preferences.accountMode === option.value;
                  return (
                    <label
                      key={option.value}
                      className={cn(
                        "flex cursor-pointer flex-col rounded-xl border p-4 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                        selected
                          ? "border-primary bg-primary-container/45"
                          : "border-outline bg-surface hover:bg-surface-muted/60",
                      )}
                    >
                      <input
                        type="radio"
                        name="onboarding-account-mode"
                        value={option.value}
                        checked={selected}
                        onChange={() =>
                          setPreference({ accountMode: option.value })
                        }
                        className="sr-only"
                      />
                      <span className="flex items-start justify-between gap-2">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "grid size-9 place-items-center rounded-lg",
                            selected
                              ? "bg-primary text-on-primary"
                              : "bg-surface-muted text-muted",
                          )}
                        >
                          <Icon className="size-4" strokeWidth={1.85} />
                        </span>
                        {selected ? (
                          <CheckCircle2
                            aria-hidden="true"
                            className="size-4 text-secondary"
                            strokeWidth={2}
                          />
                        ) : null}
                      </span>
                      <span className="mt-3 block text-sm font-semibold text-on-surface">
                        {option.label}
                      </span>
                      <span className="mt-1 block text-xs leading-relaxed text-muted">
                        {option.summary}
                      </span>
                      <span className="mt-3 block space-y-1">
                        {option.points.map((point) => (
                          <span
                            key={point}
                            className="flex items-start gap-1.5 text-xs leading-relaxed text-muted"
                          >
                            <Check
                              aria-hidden="true"
                              className="mt-0.5 size-3 shrink-0 text-secondary"
                              strokeWidth={2.4}
                            />
                            {point}
                          </span>
                        ))}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goTo("profile")}
                >
                  {backIcon}
                  Back
                </Button>
                <p className="order-last w-full text-xs text-muted sm:order-none sm:w-auto">
                  {isCoachMode
                    ? "Next: add your first athlete."
                    : "Athlete mode picks Calendar as your home."}
                </p>
                <Button size="lg" onClick={() => goToStep(safeStepIndex + 1)}>
                  {isCoachMode ? "Add your first athlete" : "Continue"}
                  {nextIcon}
                </Button>
              </div>
            </>
          ) : null}

          {currentStep.id === "athlete" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                Add your first athlete
              </h1>
              <p className={introClass}>
                Search by public name or public ID. They get a request to
                accept, then their training shows up in your Athletes list.
              </p>

              <CoachFirstAthleteStep
                requested={firstAthlete}
                onRequested={setFirstAthlete}
              />

              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goTo("mode")}
                >
                  {backIcon}
                  Back
                </Button>
                <div className="flex flex-wrap items-center gap-2">
                  {firstAthlete ? null : (
                    <Button
                      variant="ghost"
                      size="lg"
                      onClick={() => goTo("wearable")}
                    >
                      Skip for now
                    </Button>
                  )}
                  <Button size="lg" onClick={() => goTo("wearable")}>
                    Continue
                    {nextIcon}
                  </Button>
                </div>
              </div>
            </>
          ) : null}

          {currentStep.id === "wearable" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                Connect your wearable
              </h1>
              <p className={introClass}>
                Pick where your training data comes from. You can add another
                source or change this later in Settings.
              </p>

              <div
                role="radiogroup"
                aria-label="Wearable connection"
                className="mt-5 grid gap-3 sm:grid-cols-2"
              >
                {WEARABLES.map((wearable) => {
                  const Icon = wearable.icon;
                  const selected = activeWearable === wearable.id;
                  const isConnected = connected[wearable.id];
                  return (
                    <label
                      key={wearable.id}
                      className={cn(
                        "cursor-pointer rounded-xl border p-4 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                        selected
                          ? "border-primary bg-primary-container/45"
                          : "border-outline bg-surface hover:bg-surface-muted/60",
                      )}
                    >
                      <input
                        type="radio"
                        name="onboarding-wearable"
                        value={wearable.id}
                        checked={selected}
                        onChange={() => setActiveWearable(wearable.id)}
                        className="sr-only"
                      />
                      <span className="flex items-start justify-between gap-2">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "grid size-9 place-items-center rounded-lg",
                            selected
                              ? "bg-primary text-on-primary"
                              : "bg-surface-muted text-muted",
                          )}
                        >
                          <Icon className="size-4" strokeWidth={1.85} />
                        </span>
                        {isConnected ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-secondary">
                            <CheckCircle2
                              aria-hidden="true"
                              className="size-3.5"
                              strokeWidth={2}
                            />
                            Connected
                          </span>
                        ) : wearable.id === "intervals" ? (
                          <span className="rounded-full bg-surface-container px-2 py-0.5 text-[0.68rem] font-medium text-muted">
                            Recommended
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-3 block text-sm font-semibold text-on-surface">
                        {wearable.name}
                      </span>
                      <span className="mt-1 block text-xs leading-relaxed text-muted">
                        {wearable.summary}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div
                id="wearable-panel"
                role="region"
                aria-label={`${activeWearableMeta.name} connection`}
                className="mt-4"
              >
                {connected[activeWearable] ? (
                  <div className="rounded-xl border border-[color-mix(in_oklab,var(--data)_30%,transparent)] bg-data-soft px-4 py-4 sm:px-5">
                    <div className="flex items-start gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-on-secondary">
                        <Check
                          aria-hidden="true"
                          className="size-4"
                          strokeWidth={2.4}
                        />
                      </span>
                      <div>
                        <p className="text-sm font-semibold text-on-surface">
                          {activeWearableMeta.name} is connected.
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-muted">
                          {activeWearable === "intervals"
                            ? "Your calendar, activities, and fitness will load from intervals.icu."
                            : "Sleep, HRV, steps, and activities will load in Recovery."}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-outline bg-surface-muted/30 px-4 pb-4 pt-1 sm:px-5">
                    <AddConnectionForm
                      provider={activeWearable}
                      onConnected={handleConnected}
                    />
                  </div>
                )}
              </div>

              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goToStep(safeStepIndex - 1)}
                >
                  {backIcon}
                  Back
                </Button>
                <Button
                  size="lg"
                  disabled={!hasWearable}
                  onClick={() => goToStep(safeStepIndex + 1)}
                >
                  Continue
                  {nextIcon}
                </Button>
              </div>
              <p className="mt-3 text-right text-xs text-muted">
                <button
                  type="button"
                  onClick={() => goToStep(safeStepIndex + 1)}
                  className="rounded-md font-medium text-muted underline-offset-4 transition-colors hover:text-on-surface hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  I&apos;ll connect later
                </button>
              </p>
            </>
          ) : null}

          {currentStep.id === "google" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                Connect Google apps
              </h1>
              <p className={introClass}>
                Add Google Tasks and Google Calendar to your calendar. Connect
                one or both now, or connect them later in Settings.
              </p>

              {googleTasksNotice || googleCalendarNotice ? (
                <div className="mt-6 grid gap-2">
                  {googleTasksNotice ? (
                    <InlineAlert tone={googleTasksNotice.tone}>
                      {googleTasksNotice.message}
                    </InlineAlert>
                  ) : null}
                  {googleCalendarNotice ? (
                    <InlineAlert tone={googleCalendarNotice.tone}>
                      {googleCalendarNotice.message}
                    </InlineAlert>
                  ) : null}
                </div>
              ) : null}

              <div className="mt-6 grid gap-2">
                {GOOGLE_APPS.map((app) => {
                  const Icon = app.icon;
                  const isConnected = googleConnected[app.id];
                  return (
                    <div
                      key={app.id}
                      className="flex flex-col gap-4 rounded-xl border border-outline bg-surface p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
                    >
                      <div className="flex min-w-0 items-start gap-4">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "grid size-10 shrink-0 place-items-center rounded-lg",
                            isConnected
                              ? "bg-primary text-on-primary"
                              : "bg-surface-muted text-muted",
                          )}
                        >
                          <Icon className="size-5" strokeWidth={1.85} />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-on-surface">
                            {app.name}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-muted">
                            {app.summary}
                          </p>
                        </div>
                      </div>
                      {isConnected ? (
                        <span className="inline-flex shrink-0 items-center gap-2 self-start text-xs font-medium text-secondary sm:self-auto">
                          <CheckCircle2
                            aria-hidden="true"
                            className="size-4"
                            strokeWidth={2}
                          />
                          Connected
                        </span>
                      ) : googleConfigured ? (
                        // OAuth start is a server redirect, so it needs a full page load.
                        <a
                          href={`/api/google/oauth/start?kind=${app.id}&returnTo=/onboarding`}
                          className={buttonClassName({
                            variant: "outline",
                            size: "md",
                            className: "shrink-0 self-start sm:self-auto",
                          })}
                        >
                          <Link2
                            aria-hidden="true"
                            className="size-4"
                            strokeWidth={1.9}
                          />
                          Connect Google
                          <ArrowRight
                            aria-hidden="true"
                            className="size-4"
                            strokeWidth={1.9}
                          />
                        </a>
                      ) : (
                        <span className="shrink-0 self-start text-xs text-muted sm:self-auto">
                          Not set up on this server yet
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              <p className="mt-4 text-xs leading-relaxed text-muted">
                Google sign-in opens on accounts.google.com. zone2.fyi asks for
                permission to read and edit tasks or calendar events. Tokens
                save in your zone2 account.
              </p>

              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goToStep(safeStepIndex - 1)}
                >
                  {backIcon}
                  Back
                </Button>
                <p className="order-last w-full text-xs text-muted sm:order-none sm:w-auto">
                  You can connect or remove these later in Settings.
                </p>
                <Button
                  size="lg"
                  onClick={() => goToStep(safeStepIndex + 1)}
                >
                  Continue
                  {nextIcon}
                </Button>
              </div>
            </>
          ) : null}

          {currentStep.id === "settings" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                Set up your main settings
              </h1>
              <p className={introClass}>
                These apply right away. You can change them any time from
                Settings.
              </p>

              <div className="mt-6 divide-y divide-outline rounded-xl border border-outline">
                <div className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6 sm:px-5">
                  <div>
                    <h2
                      id="onboarding-units-label"
                      className="text-sm font-medium text-on-surface"
                    >
                      Units
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      Distance, pace, speed, elevation, and temperature.
                    </p>
                  </div>
                  <SegmentedControl
                    name="onboarding-units"
                    value={unitSystem}
                    options={UNIT_OPTIONS}
                    onChange={(value) => setPreference({ units: value })}
                    labelledBy="onboarding-units-label"
                    size="md"
                  />
                </div>

                <div className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6 sm:px-5">
                  <div>
                    <h2
                      id="onboarding-theme-label"
                      className="text-sm font-medium text-on-surface"
                    >
                      Theme
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      System follows your device. Light and dark apply right
                      away.
                    </p>
                  </div>
                  <SegmentedControl
                    name="onboarding-theme"
                    value={preferences.theme}
                    options={THEME_OPTIONS}
                    onChange={(value) => setPreference({ theme: value })}
                    labelledBy="onboarding-theme-label"
                    size="md"
                  />
                </div>

                <div className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6 sm:px-5">
                  <div>
                    <h2
                      id="onboarding-accent-label"
                      className="text-sm font-medium text-on-surface"
                    >
                      Accent color
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      The signal color for buttons and highlights.
                    </p>
                  </div>
                  <AccentPicker
                    name="onboarding-accent"
                    value={preferences.accent}
                    onChange={(value) => setPreference({ accent: value })}
                    labelledBy="onboarding-accent-label"
                    className="rounded-lg border border-outline bg-surface-muted p-0.5"
                  />
                </div>

                <div className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6 sm:px-5">
                  <div>
                    <h2
                      id="onboarding-week-label"
                      className="text-sm font-medium text-on-surface"
                    >
                      Week starts on
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      Sets the first column of your calendar.
                    </p>
                  </div>
                  <SegmentedControl
                    name="onboarding-week-start"
                    value={preferences.firstDayOfWeek === 1 ? "1" : "0"}
                    options={WEEK_START_OPTIONS}
                    onChange={(value) =>
                      setPreference({
                        firstDayOfWeek: value === "1" ? 1 : 0,
                      })
                    }
                    labelledBy="onboarding-week-label"
                    size="md"
                  />
                </div>

                <div className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6 sm:px-5">
                  <div>
                    <h2
                      id="onboarding-view-label"
                      className="text-sm font-medium text-on-surface"
                    >
                      Calendar opens to
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      Pick the view you want to see first.
                    </p>
                  </div>
                  <SegmentedControl
                    name="onboarding-calendar-view"
                    value={preferences.defaultCalendarView}
                    options={VIEW_OPTIONS}
                    onChange={(value) =>
                      setPreference({ defaultCalendarView: value })
                    }
                    labelledBy="onboarding-view-label"
                    size="md"
                  />
                </div>
              </div>

              <div className={footerClass}>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => goToStep(safeStepIndex - 1)}
                >
                  {backIcon}
                  Back
                </Button>
                <p className="order-last w-full text-xs text-muted sm:order-none sm:w-auto">
                  Changes save automatically.
                </p>
                <Button size="lg" onClick={() => goTo("finish")}>
                  Continue
                  {nextIcon}
                </Button>
              </div>
            </>
          ) : null}

          {currentStep.id === "finish" ? (
            <>
              <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                Your training home is ready
              </h1>
              <p className={introClass}>
                Check your setup, then take a short tour of the app. You can
                change any of this later in Settings.
              </p>

              <div className="mt-6 overflow-hidden rounded-xl border border-outline">
                <div className="flex flex-col gap-3 bg-surface-muted/45 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-5">
                  <div>
                    <p className="text-sm font-medium text-on-surface">
                      Your public ID
                    </p>
                    <p className="mt-1 max-w-md text-xs leading-relaxed text-muted">
                      Share this in Messages so people can find you. It never
                      changes.
                    </p>
                  </div>
                  <div className="flex w-fit shrink-0 items-center gap-2 rounded-lg border border-outline bg-surface py-1.5 pl-3 pr-1.5">
                    <code className="font-mono text-sm font-semibold tracking-wide text-on-surface">
                      {account.publicId}
                    </code>
                    <CopyPublicIdButton
                      publicId={account.publicId}
                      showLabel
                    />
                  </div>
                </div>

                <dl className="divide-y divide-outline">
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">Mode</dt>
                    <dd className="text-sm font-medium text-on-surface">
                      {modeLabel}
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("mode")}
                      aria-label="Change account mode"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  {isCoachMode ? (
                    <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                      <dt className="text-xs font-medium text-muted">
                        First athlete
                      </dt>
                      <dd className="min-w-0 break-words text-sm font-medium text-on-surface">
                        {firstAthlete ? (
                          <>
                            {firstAthlete.name}
                            <span className="font-normal text-muted">
                              {firstAthlete.status === "accepted"
                                ? " · Already connected"
                                : " · Request sent"}
                            </span>
                          </>
                        ) : (
                          <span className="font-normal text-muted">
                            Skipped for now
                          </span>
                        )}
                      </dd>
                      <button
                        type="button"
                        onClick={() => goTo("athlete")}
                        aria-label="Change first athlete"
                        className={summaryChangeClass()}
                      >
                        Change
                      </button>
                    </div>
                  ) : null}
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">Main sport</dt>
                    <dd className="text-sm font-medium text-on-surface">
                      {profileSummary.sport ?? (
                        <span className="font-normal text-muted">Not set</span>
                      )}
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("sport")}
                      aria-label="Change main sport"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">Goal</dt>
                    <dd className="text-sm font-medium text-on-surface">
                      {profileSummary.goal ? (
                        <>
                          {profileSummary.goal}
                          {profile?.goal === "race" && profile.raceDate ? (
                            <span className="font-normal text-muted">
                              {" · "}
                              {formatDayShort(profile.raceDate, true)}
                              {profileRaceDays !== null && profileRaceDays >= 0
                                ? profileRaceDays === 0
                                  ? " · today"
                                  : ` · ${profileRaceDays} ${
                                      profileRaceDays === 1 ? "day" : "days"
                                    } to go`
                                : ""}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className="font-normal text-muted">Not set</span>
                      )}
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("goal")}
                      aria-label="Change training goal"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">
                      Weekly training
                    </dt>
                    <dd className="text-sm font-medium text-on-surface">
                      {profileSummary.weekly ?? (
                        <span className="font-normal text-muted">Not set</span>
                      )}
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("weekly")}
                      aria-label="Change weekly training time"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">
                      Experience
                    </dt>
                    <dd className="text-sm font-medium text-on-surface">
                      {profileSummary.experience ?? (
                        <span className="font-normal text-muted">Not set</span>
                      )}
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("experience")}
                      aria-label="Change training experience"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">
                      Effort tracking
                    </dt>
                    <dd className="text-sm font-medium text-on-surface">
                      {profileSummary.effort ?? (
                        <span className="font-normal text-muted">Not set</span>
                      )}
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("effort")}
                      aria-label="Change effort tracking"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">Wearable</dt>
                    <dd className="text-sm font-medium text-on-surface">
                      {wearableSummary}
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("wearable")}
                      aria-label="Change wearable"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  {showGoogleStep ? (
                    <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                      <dt className="text-xs font-medium text-muted">
                        Google apps
                      </dt>
                      <dd className="text-sm font-medium text-on-surface">
                        {googleSummary}
                      </dd>
                      <button
                        type="button"
                        onClick={() => goTo("google")}
                        aria-label="Change Google apps"
                        className={summaryChangeClass()}
                      >
                        Change
                      </button>
                    </div>
                  ) : null}
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">Units</dt>
                    <dd className="text-sm font-medium text-on-surface">
                      {unitLabel}
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("settings")}
                      aria-label="Change units and appearance"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">
                      Appearance
                    </dt>
                    <dd className="text-sm font-medium text-on-surface">
                      {themeLabel} theme, {accentLabel} accent
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("settings")}
                      aria-label="Change appearance"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">Calendar</dt>
                    <dd className="text-sm font-medium text-on-surface">
                      {weekLabel} start, opens to {viewLabel.toLowerCase()}
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("settings")}
                      aria-label="Change calendar settings"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">Name</dt>
                    <dd className="min-w-0 break-words text-sm font-medium text-on-surface">
                      {savedProfile.displayName}
                      <span className="font-normal text-muted">
                        {savedProfile.namePublic
                          ? " · Public account"
                          : " · Private account"}
                      </span>
                    </dd>
                    <button
                      type="button"
                      onClick={() => goTo("profile")}
                      aria-label="Change name and public account"
                      className={summaryChangeClass()}
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:items-center sm:gap-4 sm:px-5">
                    <dt className="text-xs font-medium text-muted">Account</dt>
                    <dd className="min-w-0 break-words text-sm font-medium text-on-surface">
                      {account.email}
                    </dd>
                  </div>
                </dl>
              </div>

              {!hasWearable ? (
                <p className="mt-4 rounded-xl bg-surface-muted/60 px-4 py-3 text-xs leading-relaxed text-muted">
                  No wearable is connected yet. Open Settings to connect
                  intervals.icu or Garmin Connect when you are ready.
                </p>
              ) : null}

              <div className="mt-7 border-t border-outline pt-5">
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    href={`${homeHref}?tour=1`}
                    className={buttonClassName({ size: "lg" })}
                  >
                    Start the tour
                    {nextIcon}
                  </Link>
                  <Link
                    href="/settings"
                    className={buttonClassName({
                      variant: "outline",
                      size: "lg",
                    })}
                  >
                    Open Settings
                  </Link>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-muted">
                  Opens {destinationLabel} and shows you around the app. You
                  can skip the tour at any time.
                </p>
              </div>
            </>
          ) : null}
        </section>

        <p className="mt-4 text-center text-xs leading-relaxed text-muted">
          Wearable keys stay in this browser&apos;s encrypted session.
        </p>
      </div>
    </main>
  );
}
