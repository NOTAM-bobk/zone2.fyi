"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bike,
  CalendarDays,
  Check,
  ChevronRight,
  CircleHelp,
  Compass,
  ExternalLink,
  Flag,
  Flame,
  Footprints,
  Gauge,
  HeartPulse,
  Layers,
  Link2,
  ListChecks,
  LoaderCircle,
  Mars,
  Moon,
  Scale,
  Sprout,
  Trophy,
  Users,
  Venus,
  VenusAndMars,
  Watch,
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
import { buttonClassName } from "@/components/ui/button";
import { HeightField } from "@/components/ui/height-field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Mascot } from "@/components/ui/mascot";
import {
  SegmentedControl,
  type SegmentedOption,
} from "@/components/ui/segmented-control";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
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
import type { CorosNotice } from "@/lib/coros/notices";
import type { FitbitNotice } from "@/lib/fitbit/notices";
import type { GoogleNotice } from "@/lib/google/notices";
import type { MascotPose } from "@/lib/mascot";
import type { WahooNotice } from "@/lib/wahoo/notices";
import {
  WEARABLE_META,
  WEARABLE_NAME,
  parseWearableProviderId,
  type WearableProviderId,
} from "@/lib/wearables/catalog";
import type { WearableNotice } from "@/lib/wearables/notices";
import {
  PEER_AGE_BANDS,
  PEER_AGE_BAND_LABELS,
  PEER_GENDER_LABELS,
  PEER_HEIGHT_BAND_LABELS,
  isPeerAgeBand,
  isPeerGender,
  peerHeightBandForCm,
  type PeerGenderAnswer,
} from "@/lib/peer/compare";
import { getPlanTemplate } from "@/lib/plan-templates";
import {
  ACCENT_OPTIONS,
  type AccountMode,
  type CalendarView,
  type Preferences,
  type ThemePreference,
} from "@/lib/prefs";
import type { ProviderStatus } from "@/lib/providers";
import {
  EFFORT_TRACKER_LABELS,
  HOURS_PER_WEEK_CHOICES,
  RACE_DISTANCE_OPTIONS,
  SESSIONS_PER_WEEK_CHOICES,
  TRAINING_EXPERIENCE_LABELS,
  TRAINING_EXPERIENCE_LEVELS,
  TRAINING_GOAL_LABELS,
  defaultTrainingProfile,
  effortTrackersForSport,
  trainingProfileSummary,
  type EffortTracker,
  type TrainingExperience,
  type TrainingGoal,
  type TrainingProfile,
  type TrainingSport,
  type WeeklyTrainingMode,
} from "@/lib/training-profile";
import type { UnitSystem } from "@/lib/units";
import { cn } from "@/lib/utils";

type WearableProvider =
  | "intervals"
  | "garmin"
  | "fitbit"
  | "coros"
  | "polar"
  | "suunto"
  | "withings"
  | "oura"
  | "whoop"
  | "wahoo"
  | "concept2";

type StepId =
  | "profile"
  | "sport"
  | "goal"
  | "race"
  | "weekly"
  | "experience"
  | "effort"
  | "age"
  | "gender"
  | "peers"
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

// Single source of truth for step order and story labels. Race, first athlete,
// and Google apps are filtered out below when they do not apply.
const STEP_ORDER: readonly StepId[] = [
  "profile",
  "sport",
  "goal",
  "race",
  "weekly",
  "experience",
  "effort",
  "age",
  "gender",
  "peers",
  "mode",
  "athlete",
  "wearable",
  "google",
  "settings",
  "finish",
];

const STEP_LABELS: Record<StepId, string> = {
  profile: "Name",
  sport: "Sport",
  goal: "Goal",
  race: "Race",
  weekly: "Training time",
  experience: "Experience",
  effort: "Effort",
  age: "Age group",
  gender: "Gender",
  peers: "Peer comparison",
  mode: "Mode",
  athlete: "First athlete",
  wearable: "Wearable",
  google: "Google apps",
  settings: "Basics",
  finish: "Finish",
};

type IconComponent = typeof Activity;

const ACCOUNT_MODE_OPTIONS: readonly {
  value: AccountMode;
  label: string;
  caption: string;
  icon: IconComponent;
}[] = [
  {
    value: "athlete",
    label: "Athlete",
    caption: "Your own training",
    icon: Footprints,
  },
  {
    value: "coach",
    label: "Coach",
    caption: "Your athletes",
    icon: Users,
  },
];

const WEARABLES: readonly {
  id: WearableProvider;
  name: string;
  summary: string;
  icon: IconComponent;
}[] = [
  {
    id: "intervals",
    name: "intervals.icu",
    summary: "Works with most watches and apps",
    icon: Activity,
  },
  {
    id: "garmin",
    name: "Garmin Connect",
    summary: "Sleep, HRV, steps, and activities",
    icon: HeartPulse,
  },
  {
    id: "fitbit",
    name: "Fitbit",
    summary: "Google Health: sleep, steps, HRV",
    icon: Watch,
  },
  {
    id: "coros",
    name: "COROS",
    summary: "Watch data and workouts",
    icon: Watch,
  },
  {
    id: "polar",
    name: "Polar",
    summary: "Exercises, activity, sleep, and weight",
    icon: HeartPulse,
  },
  {
    id: "suunto",
    name: "Suunto",
    summary: "Workouts, activity, and sleep",
    icon: Compass,
  },
  {
    id: "withings",
    name: "Withings",
    summary: "Weight, body fat, sleep, and steps",
    icon: Scale,
  },
  {
    id: "oura",
    name: "Oura",
    summary: "Sleep, HRV, readiness, and activity",
    icon: Moon,
  },
  {
    id: "whoop",
    name: "WHOOP",
    summary: "Recovery, sleep, cycles, and workouts",
    icon: Flame,
  },
  {
    id: "wahoo",
    name: "Wahoo",
    summary: "ELEMNT, KICKR, and workout sync",
    icon: Bike,
  },
  {
    id: "concept2",
    name: "Concept2",
    summary: "Rowing workouts from the Concept2 Logbook",
    icon: Waves,
  },
];

const SPORT_OPTIONS: readonly {
  value: TrainingSport;
  label: string;
  icon: IconComponent;
}[] = [
  { value: "run", label: "Run", icon: Footprints },
  { value: "ride", label: "Ride", icon: Bike },
  { value: "swim", label: "Swim", icon: Waves },
  { value: "tri", label: "Triathlon", icon: Trophy },
  { value: "mix", label: "Mix", icon: Layers },
];

const GOAL_OPTIONS: readonly {
  value: TrainingGoal;
  label: string;
  caption: string;
  icon: IconComponent;
}[] = [
  {
    value: "race",
    label: "Race",
    caption: "Build to a race date",
    icon: Flag,
  },
  {
    value: "fitness",
    label: TRAINING_GOAL_LABELS.fitness,
    caption: "Train without a race date",
    icon: HeartPulse,
  },
];

const EXPERIENCE_ICONS: Record<TrainingExperience, IconComponent> = {
  new: Sprout,
  experienced: Layers,
  competitive: Trophy,
};

const EXPERIENCE_OPTIONS: readonly {
  value: TrainingExperience;
  label: string;
  icon: IconComponent;
}[] = TRAINING_EXPERIENCE_LEVELS.map((value) => ({
  value,
  label: TRAINING_EXPERIENCE_LABELS[value],
  icon: EXPERIENCE_ICONS[value],
}));

const EFFORT_ICONS: Record<EffortTracker, IconComponent> = {
  heartRate: HeartPulse,
  pace: Gauge,
  power: Zap,
  unsure: CircleHelp,
};

const GENDER_OPTIONS: readonly {
  value: PeerGenderAnswer;
  label: string;
  caption?: string;
  icon: IconComponent;
}[] = [
  { value: "woman", label: PEER_GENDER_LABELS.woman, icon: Venus },
  { value: "man", label: PEER_GENDER_LABELS.man, icon: Mars },
  {
    value: "nonbinary",
    label: PEER_GENDER_LABELS.nonbinary,
    icon: VenusAndMars,
  },
  {
    value: "prefer-not-to-say",
    label: PEER_GENDER_LABELS["prefer-not-to-say"],
    caption: "You can change this in Settings.",
    icon: CircleHelp,
  },
];

const WEEKLY_MODE_CHOICES: readonly {
  value: WeeklyTrainingMode;
  label: string;
}[] = [
  { value: "sessions", label: "Sessions" },
  { value: "hours", label: "Hours" },
];

const GOOGLE_APPS: readonly {
  id: "tasks" | "calendar";
  name: string;
  summary: string;
  icon: IconComponent;
}[] = [
  {
    id: "tasks",
    name: "Google Tasks",
    summary: "See tasks on your calendar",
    icon: ListChecks,
  },
  {
    id: "calendar",
    name: "Google Calendar",
    summary: "See events and copy planned training",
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

const headingClass =
  "display-title mx-auto max-w-[20ch] text-balance text-center text-[clamp(2rem,7.5vw,2.5rem)] leading-[1.08] tracking-[-0.03em] text-on-surface focus:outline-none";

const ctaClass =
  "inline-flex h-14 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 text-base font-semibold text-on-primary shadow-xs outline-none transition-colors duration-200 hover:bg-primary-hover focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-surface-container disabled:text-muted disabled:shadow-none disabled:hover:bg-surface-container sm:h-16 sm:text-lg";

const skipClass =
  "inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-medium text-muted underline-offset-4 transition-colors duration-150 hover:text-on-surface hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50";

const optionsGridClass = "mx-auto mt-6 grid w-full max-w-md gap-2 sm:mt-8";

const formColumnClass = "mx-auto w-full max-w-md";

function optionLabel<T extends string>(
  options: readonly { value: T; label: string }[],
  value: T,
  fallback: string,
): string {
  return options.find((option) => option.value === value)?.label ?? fallback;
}

function listNames(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0]!;
  const head = names.slice(0, -1).join(", ");
  const last = names[names.length - 1]!;
  return `${head}${names.length > 2 ? "," : ""} and ${last}`;
}

type SummaryRow = {
  key: string;
  label: string;
  value: string;
  empty?: boolean;
  target: StepId;
};

type SummaryInput = {
  displayName: string;
  namePublic: boolean;
  profileSummary: ReturnType<typeof trainingProfileSummary>;
  goalSummary: string;
  isCoachMode: boolean;
  firstAthlete: FirstAthleteRequest | null;
  wearableSummary: string;
  hasWearable: boolean;
  showGoogleStep: boolean;
  googleSummary: string;
  googleAnyConnected: boolean;
  unitLabel: string;
  weekLabel: string;
  viewLabel: string;
  themeLabel: string;
  accentLabel: string;
};

function buildSummaryRows(input: SummaryInput): SummaryRow[] {
  const rows: SummaryRow[] = [
    {
      key: "name",
      label: "Name",
      value: `${input.displayName} · ${
        input.namePublic ? "Public" : "Private"
      }`,
      target: "profile",
    },
    {
      key: "sport",
      label: "Sport",
      value: input.profileSummary.sport ?? "Not set",
      empty: !input.profileSummary.sport,
      target: "sport",
    },
    {
      key: "goal",
      label: "Goal",
      value: input.goalSummary,
      empty: !input.profileSummary.goal,
      target: "goal",
    },
    {
      key: "weekly",
      label: "Weekly training",
      value: input.profileSummary.weekly ?? "Not set",
      empty: !input.profileSummary.weekly,
      target: "weekly",
    },
    {
      key: "experience",
      label: "Experience",
      value: input.profileSummary.experience ?? "Not set",
      empty: !input.profileSummary.experience,
      target: "experience",
    },
    {
      key: "effort",
      label: "Effort tracking",
      value: input.profileSummary.effort ?? "Not set",
      empty: !input.profileSummary.effort,
      target: "effort",
    },
    {
      key: "age",
      label: "Age group",
      value: input.profileSummary.ageBand ?? "Not set",
      empty: !input.profileSummary.ageBand,
      target: "age",
    },
    {
      key: "gender",
      label: "Gender",
      value: input.profileSummary.gender ?? "Not set",
      empty: !input.profileSummary.gender,
      target: "gender",
    },
    {
      key: "height",
      label: "Height",
      value: input.profileSummary.heightBand ?? "Not set",
      empty: !input.profileSummary.heightBand,
      target: "peers",
    },
    {
      key: "peers",
      label: "Peer comparison",
      value: input.profileSummary.peerComparison === true ? "Joined" : "Off",
      empty: input.profileSummary.peerComparison !== true,
      target: "peers",
    },
    {
      key: "mode",
      label: "Mode",
      value: input.isCoachMode ? "Coach" : "Athlete",
      target: "mode",
    },
  ];
  if (input.isCoachMode) {
    rows.push({
      key: "athlete",
      label: "First athlete",
      value: input.firstAthlete
        ? `${input.firstAthlete.name} · ${
            input.firstAthlete.status === "accepted"
              ? "Connected"
              : "Request sent"
          }`
        : "Skipped",
      empty: !input.firstAthlete,
      target: "athlete",
    });
  }
  rows.push({
    key: "wearable",
    label: "Wearable",
    value: input.wearableSummary,
    empty: !input.hasWearable,
    target: "wearable",
  });
  if (input.showGoogleStep) {
    rows.push({
      key: "google",
      label: "Google apps",
      value: input.googleSummary,
      empty: !input.googleAnyConnected,
      target: "google",
    });
  }
  rows.push(
    {
      key: "basics",
      label: "Units & calendar",
      value: `${input.unitLabel} · ${input.weekLabel} start · ${input.viewLabel}`,
      target: "settings",
    },
    {
      key: "appearance",
      label: "Appearance",
      value: `${input.themeLabel} theme · ${input.accentLabel} accent`,
      target: "settings",
    },
  );
  return rows;
}

function StepMascot({
  pose,
  sizeClassName = "size-24 sm:size-28",
}: {
  pose: MascotPose;
  sizeClassName?: string;
}) {
  return (
    <div className="mb-1 flex justify-center sm:mb-2">
      <Mascot
        bare
        pose={pose}
        size={112}
        className={cn("onboarding-mascot", sizeClassName)}
      />
    </div>
  );
}

function StepHeading({
  headingRef,
  children,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
}) {
  return (
    <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
      {children}
    </h1>
  );
}

/**
 * One big tappable answer. The whole row is the radio target, and the
 * selected state fills the icon tile, border, and check so the choice reads
 * at a glance.
 */
function OptionCard({
  name,
  value,
  checked,
  onChange,
  icon: Icon,
  label,
  caption,
  badge,
  indicator = true,
  disabled = false,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  icon: IconComponent;
  label: string;
  caption?: string;
  badge?: string;
  indicator?: boolean;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        "flex min-h-16 select-none items-center gap-3 rounded-2xl border bg-surface px-4 py-3 text-left transition-[border-color,background-color,box-shadow] duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring sm:min-h-18 sm:gap-4",
        disabled
          ? "cursor-not-allowed border-outline opacity-60"
          : checked
            ? "cursor-pointer border-primary shadow-[inset_0_0_0_1px_var(--primary)]"
            : "cursor-pointer border-outline hover:border-outline-strong hover:bg-surface-muted active:bg-surface-container",
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        className="sr-only"
      />
      <span
        aria-hidden="true"
        className={cn(
          "grid size-10 shrink-0 place-items-center rounded-xl transition-colors duration-150",
          checked
            ? "bg-primary text-on-primary"
            : "bg-surface-container text-on-surface",
        )}
      >
        <Icon className="size-5" strokeWidth={1.8} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2">
          <span className="text-base font-semibold leading-6 text-on-surface sm:text-lg">
            {label}
          </span>
          {badge ? (
            <span className="text-xs font-medium text-secondary">{badge}</span>
          ) : null}
        </span>
        {caption ? (
          <span className="mt-0.5 block text-sm leading-5 text-muted">
            {caption}
          </span>
        ) : null}
      </span>
      {indicator ? (
        <span
          aria-hidden="true"
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-full border transition-colors duration-150",
            checked
              ? "border-primary bg-primary text-on-primary"
              : "border-outline-strong text-transparent",
          )}
        >
          <Check className="size-3.5" strokeWidth={2.6} />
        </span>
      ) : null}
    </label>
  );
}

export function OnboardingFlow({
  account,
  providers,
  googleConfigured = false,
  fitbitConfigured = false,
  initialStep,
  googleTasksNotice = null,
  googleCalendarNotice = null,
  fitbitNotice = null,
  fitbitNoticeSignupUrl = null,
  corosNotice = null,
  wearableConfigured = {},
  wahooConfigured = false,
  wearableNotices = {},
  wahooNotice = null,
}: {
  account: AccountInfo;
  providers: Pick<
    ProviderStatus,
    | "intervals"
    | "garmin"
    | "fitbit"
    | "coros"
    | "polar"
    | "suunto"
    | "withings"
    | "oura"
    | "whoop"
    | "wahoo"
    | "concept2"
    | "googleTasks"
    | "googleCalendar"
  >;
  googleConfigured?: boolean;
  fitbitConfigured?: boolean;
  initialStep?: "google" | "wearable";
  googleTasksNotice?: GoogleNotice | null;
  googleCalendarNotice?: GoogleNotice | null;
  fitbitNotice?: FitbitNotice | null;
  /** Link to Google Health when the notice explains an unlinked account. */
  fitbitNoticeSignupUrl?: string | null;
  corosNotice?: CorosNotice | null;
  wearableConfigured?: Partial<Record<WearableProviderId, boolean>>;
  wahooConfigured?: boolean;
  wearableNotices?: Partial<Record<WearableProviderId, WearableNotice>>;
  wahooNotice?: WahooNotice | null;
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
  const [nameInput, setNameInput] = useState("");
  const [namePublic, setNamePublic] = useState(account.namePublic);
  const [nameError, setNameError] = useState<string | undefined>();
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [firstAthlete, setFirstAthlete] =
    useState<FirstAthleteRequest | null>(null);
  const [modeChosen, setModeChosen] = useState(false);
  const [settingsTouched, setSettingsTouched] = useState(false);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const showFitbit = fitbitConfigured || providers.fitbit;
  const [activeWearable, setActiveWearable] = useState<WearableProvider>(() => {
    if (initialStep === "wearable" && showFitbit) return "fitbit";
    if (providers.garmin && !providers.intervals && !providers.fitbit) {
      return "garmin";
    }
    if (providers.fitbit && !providers.intervals && !providers.garmin) {
      return "fitbit";
    }
    if (
      providers.coros &&
      !providers.intervals &&
      !providers.garmin &&
      !providers.fitbit
    ) {
      return "coros";
    }
    return "intervals";
  });
  const [connectedNow, setConnectedNow] = useState<
    Partial<Record<WearableProvider, boolean>>
  >({});

  const connected: Record<WearableProvider, boolean> = {
    intervals: providers.intervals || Boolean(connectedNow.intervals),
    garmin: providers.garmin || Boolean(connectedNow.garmin),
    fitbit: providers.fitbit,
    coros: providers.coros,
    polar: providers.polar,
    suunto: providers.suunto,
    withings: providers.withings,
    oura: providers.oura,
    whoop: providers.whoop,
    wahoo: providers.wahoo,
    concept2: providers.concept2,
  };
  const unitSystem = useUnitSystem(connected.intervals);
  const hasWearable = Object.values(connected).some(Boolean);
  const wearables = WEARABLES.filter(
    (wearable) => wearable.id !== "fitbit" || showFitbit,
  );
  const isCoachMode = preferences.accountMode === "coach";
  const googleConnected = {
    tasks: providers.googleTasks,
    calendar: providers.googleCalendar,
  };
  const googleAnyConnected =
    googleConnected.tasks || googleConnected.calendar;
  const showGoogleStep =
    googleConfigured || googleConnected.tasks || googleConnected.calendar;

  const isRaceGoal = preferences.trainingProfile?.goal === "race";
  // The race step only shows when the goal is a race, so the questions
  // stay short for general fitness.
  const steps: OnboardingStep[] = STEP_ORDER.filter((id) => {
    if (id === "race") return isRaceGoal;
    if (id === "athlete") return isCoachMode;
    if (id === "google") return showGoogleStep;
    return true;
  }).map((id) => ({ id, label: STEP_LABELS[id] }));

  // Track the current step by id, not array index, so saved answers that add
  // steps (race, first athlete) never shift the user off the intended screen.
  // This also keeps Google OAuth returns on ?step=google after preferences load.
  const [stepId, setStepId] = useState<StepId>(() => initialStep ?? "profile");
  const activeIndex = steps.findIndex((step) => step.id === stepId);
  const safeStepIndex = activeIndex >= 0 ? activeIndex : 0;
  const currentStep = steps[safeStepIndex]!;
  const isLastStep = safeStepIndex >= steps.length - 1;

  const homeHref = isCoachMode
    ? "/coach"
    : connected.intervals
      ? "/calendar"
      : connected.garmin ||
          connected.fitbit ||
          connected.coros ||
          connected.polar ||
          connected.suunto ||
          connected.withings ||
          connected.oura ||
          connected.whoop ||
          connected.concept2
        ? "/fitness"
        : connected.wahoo
          ? "/activities"
          : "/calendar";

  const accentLabel = optionLabel(ACCENT_OPTIONS, preferences.accent, "Neutral");
  const themeLabel = optionLabel(THEME_OPTIONS, preferences.theme, "System");
  const weekLabel = optionLabel(
    WEEK_START_OPTIONS,
    preferences.firstDayOfWeek === 1 ? "1" : "0",
    "Monday",
  );
  const viewLabel = optionLabel(
    VIEW_OPTIONS,
    preferences.defaultCalendarView,
    "Month",
  );
  const unitLabel = optionLabel(UNIT_OPTIONS, unitSystem, "Metric");

  const connectedWearableNames = [
    ...(connected.intervals ? ["intervals.icu"] : []),
    ...(connected.garmin ? ["Garmin Connect"] : []),
    ...(connected.fitbit ? ["Fitbit"] : []),
    ...(connected.coros ? ["COROS"] : []),
    ...(connected.polar ? [WEARABLE_NAME.polar] : []),
    ...(connected.suunto ? [WEARABLE_NAME.suunto] : []),
    ...(connected.withings ? [WEARABLE_NAME.withings] : []),
    ...(connected.oura ? [WEARABLE_NAME.oura] : []),
    ...(connected.whoop ? [WEARABLE_NAME.whoop] : []),
    ...(connected.wahoo ? ["Wahoo"] : []),
    ...(connected.concept2 ? [WEARABLE_NAME.concept2] : []),
  ];
  const wearableSummary =
    listNames(connectedWearableNames) || "Not connected yet";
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
  }, [currentStep.id]);

  function goToStep(next: number) {
    setStepError(null);
    setNameError(undefined);
    setProfileError(null);
    const clamped = Math.max(0, Math.min(next, steps.length - 1));
    const target = steps[clamped];
    if (!target || target.id === currentStep.id) return;
    setDirection(clamped > safeStepIndex ? "forward" : "back");
    setStepId(target.id);
  }

  function goTo(id: StepId) {
    const next = steps.findIndex((step) => step.id === id);
    if (next < 0) return;
    goToStep(next);
  }

  function handleSkip() {
    if (isLastStep) return;
    goToStep(safeStepIndex + 1);
  }

  function saveProfile(patch: Partial<TrainingProfile>) {
    setPreference({
      trainingProfile: {
        ...(preferences.trainingProfile ?? defaultTrainingProfile()),
        ...patch,
      },
    });
  }

  function changeSetting(patch: Partial<Preferences>) {
    setPreference(patch);
    setSettingsTouched(true);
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

  function selectWeeklyMode(next: WeeklyTrainingMode) {
    const choices: readonly number[] =
      next === "sessions" ? SESSIONS_PER_WEEK_CHOICES : HOURS_PER_WEEK_CHOICES;
    const current = profile?.weeklyValue ?? null;
    saveProfile({
      weeklyMode: next,
      weeklyValue:
        current !== null && choices.includes(current) ? current : null,
    });
    setStepError(null);
  }

  function handleRaceContinue() {
    const raceTemplateId = preferences.trainingProfile?.raceTemplateId ?? null;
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

  function handleNameChange(next: string) {
    setNameInput(next);
    const cleanedNext = cleanDisplayNameInput(next);
    setNameError(
      next.trim().length > 0 && cleanedNext.length < 2
        ? "Use at least 2 characters."
        : undefined,
    );
    setProfileError(null);
  }

  async function submitProfile() {
    if (savingProfile) return;
    setNameError(undefined);
    setProfileError(null);
    const typed = cleanDisplayNameInput(nameInput);
    const hasTyped = nameInput.trim().length > 0;
    if (hasTyped) {
      if (typed.length < 2) {
        setNameError("Use at least 2 characters.");
        return;
      }
    }
    const publicChanged = namePublic !== savedProfile.namePublic;
    if (!hasTyped && !publicChanged) return;
    const nextName = hasTyped ? typed : savedProfile.displayName;
    if (nextName === savedProfile.displayName && !publicChanged) {
      goTo("sport");
      return;
    }
    setSavingProfile(true);
    try {
      const data = await apiJson<{ ok: true; account: AccountInfo }>(
        "/api/account",
        {
          method: "PATCH",
          body: JSON.stringify({ displayName: nextName, namePublic }),
        },
      );
      setSavedProfile({
        displayName: data.account.displayName,
        namePublic: data.account.namePublic,
      });
      setNameInput("");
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

  function handleProfileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitProfile();
  }

  function handleConnected() {
    setConnectedNow((current) => ({
      ...current,
      [activeWearable]: true,
    }));
  }

  const activeWearableMeta =
    WEARABLES.find((item) => item.id === activeWearable) ?? WEARABLES[0]!;
  const activeWearableId = parseWearableProviderId(activeWearable);
  const activeWearableNotice: WearableNotice | WahooNotice | null =
    activeWearableId
      ? (wearableNotices[activeWearableId] ?? null)
      : activeWearable === "wahoo"
        ? wahooNotice
        : null;
  const activeWearableConfigured = activeWearableId
    ? (wearableConfigured[activeWearableId] ?? false)
    : activeWearable === "wahoo"
      ? wahooConfigured
      : false;

  const cleanedName = cleanDisplayNameInput(nameInput);
  const nameTyped = nameInput.trim().length > 0;
  const nameLengthOk = nameTyped
    ? cleanedName.length >= 2 && cleanedName.length <= DISPLAY_NAME_MAX
    : cleanDisplayNameInput(savedProfile.displayName).length >= 2;
  const profileDirty = nameTyped || namePublic !== savedProfile.namePublic;

  const sportValue = profile?.mainSport ?? null;
  const goalValue = profile?.goal ?? null;
  const effortOptions = effortTrackersForSport(sportValue);
  const effortValue =
    profile?.effortTracking && effortOptions.includes(profile.effortTracking)
      ? profile.effortTracking
      : null;
  const weeklyMode: WeeklyTrainingMode = profile?.weeklyMode ?? "sessions";
  const weeklyValue = profile?.weeklyMode
    ? (profile.weeklyValue ?? null)
    : null;
  const weeklyChoices: readonly number[] =
    weeklyMode === "sessions" ? SESSIONS_PER_WEEK_CHOICES : HOURS_PER_WEEK_CHOICES;
  const raceSport = sportValue ?? "run";
  const raceOptions = RACE_DISTANCE_OPTIONS[raceSport];
  const raceDistance = profile?.raceTemplateId ?? null;
  const raceDate = profile?.raceDate ?? null;
  const profileSummary = trainingProfileSummary(profile);
  const peerAgeBand = isPeerAgeBand(profile?.ageBand) ? profile.ageBand : null;
  const peerGender = isPeerGender(profile?.gender) ? profile.gender : null;
  const peerHeightBand = peerHeightBandForCm(profile?.heightCm);
  const canJoinPeers = peerAgeBand !== null && peerGender !== null;
  const peerJoinCaption =
    canJoinPeers && peerAgeBand && peerGender
      ? `Group: ${PEER_AGE_BAND_LABELS[peerAgeBand]} · ${PEER_GENDER_LABELS[peerGender]}${
          peerHeightBand ? ` · ${PEER_HEIGHT_BAND_LABELS[peerHeightBand]}` : ""
        }`
      : peerAgeBand && profile?.gender === "prefer-not-to-say"
        ? "Peer comparison needs a gender group other than Prefer not to say."
        : "Go back to add an age group and gender first.";
  const raceDateSuffix =
    profile?.goal === "race" && profile.raceDate
      ? ` · ${formatDayShort(profile.raceDate, true)}`
      : "";
  const goalSummary = profileSummary.goal
    ? `${profileSummary.goal}${raceDateSuffix}`
    : "Not set";

  let continueDisabled = false;
  switch (currentStep.id) {
    case "profile":
      continueDisabled = savingProfile || !profileDirty || !nameLengthOk;
      break;
    case "sport":
      continueDisabled = !sportValue;
      break;
    case "goal":
      continueDisabled = !goalValue;
      break;
    case "race":
      continueDisabled =
        !raceDistance || !raceDate || !isValidDateKey(raceDate);
      break;
    case "weekly":
      continueDisabled = weeklyValue === null;
      break;
    case "experience":
      continueDisabled = !profile?.experience;
      break;
    case "effort":
      continueDisabled = !effortValue;
      break;
    case "age":
      continueDisabled = !profile?.ageBand;
      break;
    case "gender":
      continueDisabled = !profile?.gender;
      break;
    case "peers":
      continueDisabled = typeof profile?.peerComparison !== "boolean";
      break;
    case "mode":
      continueDisabled = !modeChosen;
      break;
    case "athlete":
      continueDisabled = !firstAthlete;
      break;
    case "wearable":
      continueDisabled = !hasWearable;
      break;
    case "google":
      continueDisabled = !googleAnyConnected;
      break;
    case "settings":
      continueDisabled = !settingsTouched;
      break;
    default:
      continueDisabled = false;
  }

  function handleContinue() {
    if (currentStep.id === "race") {
      handleRaceContinue();
      return;
    }
    goToStep(safeStepIndex + 1);
  }

  const summaryRows = buildSummaryRows({
    displayName: savedProfile.displayName,
    namePublic: savedProfile.namePublic,
    profileSummary,
    goalSummary,
    isCoachMode,
    firstAthlete,
    wearableSummary,
    hasWearable,
    showGoogleStep,
    googleSummary,
    googleAnyConnected,
    unitLabel,
    weekLabel,
    viewLabel,
    themeLabel,
    accentLabel,
  });

  return (
    <main className="flex min-h-dvh flex-col bg-background">
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col px-4 sm:px-6">
        <header className="shrink-0 pt-[calc(0.75rem+env(safe-area-inset-top))]">
          <div
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={1}
            aria-valuemax={steps.length}
            aria-valuenow={safeStepIndex + 1}
            aria-valuetext={`Step ${safeStepIndex + 1} of ${steps.length}: ${currentStep.label}`}
            className="flex gap-1 sm:gap-2"
          >
            {steps.map((item, index) => (
              <span
                key={item.id}
                aria-hidden="true"
                className="h-[3px] flex-1 overflow-hidden rounded-full bg-on-surface/10 sm:h-1"
              >
                {index < safeStepIndex ? (
                  <span className="block h-full w-full rounded-full bg-primary" />
                ) : null}
                {index === safeStepIndex ? (
                  <span className="onboarding-story-current block h-full w-full rounded-full bg-primary" />
                ) : null}
              </span>
            ))}
          </div>
          <div className="mt-2 flex h-10 items-center justify-between">
            {safeStepIndex > 0 ? (
              <button
                type="button"
                onClick={() => goToStep(safeStepIndex - 1)}
                disabled={savingProfile}
                aria-label="Back"
                className="-ml-2 grid size-10 place-items-center rounded-full text-on-surface transition-colors duration-150 hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40"
              >
                <ArrowLeft
                  aria-hidden="true"
                  className="size-5"
                  strokeWidth={1.9}
                />
              </button>
            ) : (
              <span aria-hidden="true" className="size-10" />
            )}
            <span className="wordmark text-sm text-muted">zone2.fyi</span>
          </div>
        </header>

        <div className="flex flex-1 flex-col pb-8 pt-3 sm:pt-6">
          <div
            key={currentStep.id}
            data-direction={direction}
            className={cn(
              "flex flex-col",
              direction === "back"
                ? "onboarding-slide-back"
                : "onboarding-slide-forward",
            )}
          >
            {currentStep.id === "profile" ? (
              <form
                id="onboarding-profile-form"
                onSubmit={handleProfileSubmit}
                noValidate
                className={formColumnClass}
              >
                <StepMascot pose="wave" />
                <StepHeading headingRef={headingRef}>
                  What&apos;s your name?
                </StepHeading>
                <div className="mt-6">
                  <label htmlFor={nameId} className="sr-only">
                    Your name
                  </label>
                  <input
                    id={nameId}
                    name="displayName"
                    type="text"
                    value={nameInput}
                    onChange={(event) => handleNameChange(event.target.value)}
                    maxLength={DISPLAY_NAME_MAX}
                    autoComplete="name"
                    required
                    placeholder={savedProfile.displayName}
                    disabled={savingProfile}
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={nameError ? nameErrorId : undefined}
                    className={cn(
                      "h-16 w-full rounded-2xl border bg-surface px-5 text-center text-xl font-medium text-on-surface transition-[border-color,box-shadow] duration-150 placeholder:font-normal placeholder:text-faint focus:outline-none focus:ring-2 disabled:opacity-60 sm:text-2xl",
                      nameError
                        ? "border-error focus:border-error focus:ring-error/20"
                        : "border-outline-strong focus:border-ring focus:ring-ring/50",
                    )}
                  />
                  {nameError ? (
                    <p
                      id={nameErrorId}
                      role="alert"
                      className="mt-2 text-center text-sm text-error"
                    >
                      {nameError}
                    </p>
                  ) : null}
                </div>
                <div className="mt-4 flex items-center justify-between gap-4 rounded-2xl border border-outline bg-surface p-4">
                  <div className="min-w-0">
                    <p
                      id={publicLabelId}
                      className="text-base font-medium leading-6 text-on-surface"
                    >
                      Public account
                    </p>
                    <p className="mt-0.5 text-sm leading-5 text-muted">
                      People can find you in Messages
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
                {profileError ? (
                  <InlineAlert tone="error" className="mt-4">
                    {profileError}
                  </InlineAlert>
                ) : null}
              </form>
            ) : null}

            {currentStep.id === "sport" ? (
              <>
                <StepMascot pose="run" />
                <StepHeading headingRef={headingRef}>
                  What&apos;s your main sport?
                </StepHeading>
                <div
                  role="radiogroup"
                  aria-label="Main sport"
                  className={optionsGridClass}
                >
                  {SPORT_OPTIONS.map((option) => (
                    <OptionCard
                      key={option.value}
                      name="onboarding-sport"
                      value={option.value}
                      checked={sportValue === option.value}
                      onChange={() => selectSport(option.value)}
                      icon={option.icon}
                      label={option.label}
                    />
                  ))}
                </div>
              </>
            ) : null}

            {currentStep.id === "goal" ? (
              <>
                <StepMascot pose="plan" />
                <StepHeading headingRef={headingRef}>
                  What are you training for?
                </StepHeading>
                <div
                  role="radiogroup"
                  aria-label="Training goal"
                  className={optionsGridClass}
                >
                  {GOAL_OPTIONS.map((option) => (
                    <OptionCard
                      key={option.value}
                      name="onboarding-goal"
                      value={option.value}
                      checked={goalValue === option.value}
                      onChange={() => selectGoal(option.value)}
                      icon={option.icon}
                      label={option.label}
                      caption={option.caption}
                    />
                  ))}
                </div>
              </>
            ) : null}

            {currentStep.id === "race" ? (
              <>
                <StepHeading headingRef={headingRef}>
                  Pick your race
                </StepHeading>
                <div className={cn(formColumnClass, "mt-6 space-y-6 sm:mt-8")}>
                  <div>
                    <p
                      id="onboarding-race-distance-label"
                      className="text-center text-sm font-medium text-muted"
                    >
                      Distance
                    </p>
                    <div
                      role="radiogroup"
                      aria-labelledby="onboarding-race-distance-label"
                      className="mt-2 flex flex-wrap justify-center gap-2"
                    >
                      {raceOptions.map((option) => {
                        const selected = raceDistance === option.templateId;
                        return (
                          <label
                            key={option.templateId}
                            className={cn(
                              "inline-flex min-h-12 cursor-pointer select-none items-center rounded-full border px-5 py-3 text-base font-semibold leading-none transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                              selected
                                ? "border-primary bg-primary text-on-primary"
                                : "border-outline-strong bg-surface text-on-surface hover:bg-surface-muted",
                            )}
                          >
                            <input
                              type="radio"
                              name="onboarding-race-distance"
                              value={option.templateId}
                              checked={selected}
                              onChange={() => {
                                saveProfile({
                                  raceTemplateId: option.templateId,
                                });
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
                      className="block text-center text-sm font-medium text-muted"
                    >
                      Race date
                    </label>
                    <input
                      id={raceDateId}
                      name="raceDate"
                      type="date"
                      value={raceDate ?? ""}
                      min={todayKey ?? undefined}
                      onChange={(event) => {
                        saveProfile({
                          raceDate: isValidDateKey(event.target.value)
                            ? event.target.value
                            : null,
                        });
                        setStepError(null);
                      }}
                      className={cn(
                        "mt-2 h-14 w-full rounded-2xl border bg-surface px-4 text-center text-lg font-medium text-on-surface tnum transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-2",
                        stepError
                          ? "border-error focus:border-error focus:ring-error/20"
                          : "border-outline-strong focus:border-ring focus:ring-ring/50",
                      )}
                    />
                  </div>
                </div>
                {stepError ? (
                  <InlineAlert
                    tone="error"
                    className={cn(formColumnClass, "mt-4")}
                  >
                    {stepError}
                  </InlineAlert>
                ) : null}
              </>
            ) : null}

            {currentStep.id === "weekly" ? (
              <>
                <StepHeading headingRef={headingRef}>
                  How much time each week?
                </StepHeading>
                <div className={cn(formColumnClass, "mt-6 space-y-4 sm:mt-8")}>
                  <div
                    role="radiogroup"
                    aria-label="Plan by"
                    className="mx-auto grid w-fit grid-cols-2 gap-1 rounded-full bg-surface-container p-1"
                  >
                    {WEEKLY_MODE_CHOICES.map((option) => {
                      const active = weeklyMode === option.value;
                      return (
                        <label
                          key={option.value}
                          className={cn(
                            "relative flex min-h-11 cursor-pointer select-none items-center justify-center rounded-full border border-transparent px-8 text-center text-sm font-medium leading-none transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                            active
                              ? "bg-[var(--seg-on)] text-on-surface shadow-sm dark:border-input"
                              : "text-muted hover:text-on-surface",
                          )}
                        >
                          <input
                            type="radio"
                            name="onboarding-weekly-mode"
                            value={option.value}
                            checked={active}
                            onChange={() => selectWeeklyMode(option.value)}
                            className="sr-only"
                          />
                          {option.label}
                        </label>
                      );
                    })}
                  </div>
                  <div
                    role="radiogroup"
                    aria-label={
                      weeklyMode === "sessions"
                        ? "Sessions per week"
                        : "Hours per week"
                    }
                    className={cn(
                      "mx-auto grid w-full gap-2",
                      weeklyMode === "sessions"
                        ? "max-w-sm grid-cols-4"
                        : "grid-cols-3",
                    )}
                  >
                    {weeklyChoices.map((value) => {
                      const selected = weeklyValue === value;
                      return (
                        <label
                          key={value}
                          className={cn(
                            "flex min-h-[4.5rem] cursor-pointer select-none flex-col items-center justify-center rounded-2xl border px-2 py-3 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                            selected
                              ? "border-primary bg-primary text-on-primary"
                              : "border-outline bg-surface text-on-surface hover:border-outline-strong hover:bg-surface-muted active:bg-surface-container",
                          )}
                        >
                          <input
                            type="radio"
                            name="onboarding-weekly-value"
                            value={value}
                            checked={selected}
                            onChange={() => {
                              saveProfile({ weeklyMode, weeklyValue: value });
                              setStepError(null);
                            }}
                            className="sr-only"
                          />
                          <span className="figure text-3xl leading-none">
                            {value}
                          </span>
                          <span
                            className={cn(
                              "mt-1 text-xs font-medium leading-none",
                              selected ? "text-on-primary/75" : "text-muted",
                            )}
                          >
                            {weeklyMode === "sessions" ? "sessions" : "hours"}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : null}

            {currentStep.id === "experience" ? (
              <>
                <StepMascot pose="stretch" />
                <StepHeading headingRef={headingRef}>
                  How experienced are you?
                </StepHeading>
                <div
                  role="radiogroup"
                  aria-label="Training experience"
                  className={optionsGridClass}
                >
                  {EXPERIENCE_OPTIONS.map((option) => (
                    <OptionCard
                      key={option.value}
                      name="onboarding-experience"
                      value={option.value}
                      checked={profile?.experience === option.value}
                      onChange={() => {
                        saveProfile({ experience: option.value });
                        setStepError(null);
                      }}
                      icon={option.icon}
                      label={option.label}
                    />
                  ))}
                </div>
              </>
            ) : null}

            {currentStep.id === "effort" ? (
              <>
                <StepMascot pose="think" />
                <StepHeading headingRef={headingRef}>
                  How do you track effort?
                </StepHeading>
                <div
                  role="radiogroup"
                  aria-label="Effort tracking"
                  className={optionsGridClass}
                >
                  {effortOptions.map((option) => (
                    <OptionCard
                      key={option}
                      name="onboarding-effort"
                      value={option}
                      checked={effortValue === option}
                      onChange={() => {
                        saveProfile({ effortTracking: option });
                        setStepError(null);
                      }}
                      icon={EFFORT_ICONS[option]}
                      label={EFFORT_TRACKER_LABELS[option]}
                    />
                  ))}
                </div>
              </>
            ) : null}

            {currentStep.id === "age" ? (
              <>
                <StepMascot pose="think" />
                <StepHeading headingRef={headingRef}>
                  What&apos;s your age group?
                </StepHeading>
                <p
                  className={cn(
                    formColumnClass,
                    "mt-3 text-center text-sm leading-relaxed text-muted",
                  )}
                >
                  Used to group your best times with athletes like you. Other
                  athletes never see it.
                </p>
                <div
                  role="radiogroup"
                  aria-label="Age group"
                  className="mx-auto mt-6 flex max-w-md flex-wrap justify-center gap-2 sm:mt-8"
                >
                  {PEER_AGE_BANDS.map((band) => {
                    const selected = profile?.ageBand === band;
                    return (
                      <label
                        key={band}
                        className={cn(
                          "inline-flex min-h-12 cursor-pointer select-none items-center rounded-full border px-5 py-3 text-base font-semibold leading-none transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                          selected
                            ? "border-primary bg-primary text-on-primary"
                            : "border-outline-strong bg-surface text-on-surface hover:bg-surface-muted",
                        )}
                      >
                        <input
                          type="radio"
                          name="onboarding-age-band"
                          value={band}
                          checked={selected}
                          onChange={() => {
                            saveProfile({ ageBand: band });
                            setStepError(null);
                          }}
                          className="sr-only"
                        />
                        {PEER_AGE_BAND_LABELS[band]}
                      </label>
                    );
                  })}
                </div>
              </>
            ) : null}

            {currentStep.id === "gender" ? (
              <>
                <StepMascot pose="think" />
                <StepHeading headingRef={headingRef}>
                  Which group describes you?
                </StepHeading>
                <div
                  role="radiogroup"
                  aria-label="Gender"
                  className={optionsGridClass}
                >
                  {GENDER_OPTIONS.map((option) => (
                    <OptionCard
                      key={option.value}
                      name="onboarding-gender"
                      value={option.value}
                      checked={profile?.gender === option.value}
                      onChange={() => {
                        saveProfile({ gender: option.value });
                        setStepError(null);
                      }}
                      icon={option.icon}
                      label={option.label}
                      caption={option.caption}
                    />
                  ))}
                </div>
              </>
            ) : null}

            {currentStep.id === "peers" ? (
              <>
                <StepMascot pose="run" />
                <StepHeading headingRef={headingRef}>
                  Compare with similar athletes?
                </StepHeading>
                <p
                  className={cn(
                    formColumnClass,
                    "mt-3 text-center text-sm leading-relaxed text-muted",
                  )}
                >
                  Join to add your best times to anonymous group averages by
                  age group, gender, and height group. Other athletes never see
                  your name, activities, or individual times.
                </p>
                <div className={cn(formColumnClass, "mt-5")}>
                  <label
                    htmlFor="onboarding-height"
                    className="mb-1.5 block text-sm font-medium text-on-surface"
                  >
                    Height <span className="font-normal text-muted">(optional)</span>
                  </label>
                  <HeightField
                    id="onboarding-height"
                    valueCm={profile?.heightCm ?? null}
                    onChange={(heightCm) => {
                      saveProfile({ heightCm });
                      setStepError(null);
                    }}
                  />
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    {peerHeightBand
                      ? `Height group: ${PEER_HEIGHT_BAND_LABELS[peerHeightBand]}${canJoinPeers ? ` · ${peerAgeBand ? PEER_AGE_BAND_LABELS[peerAgeBand] : ""}${peerGender ? ` · ${PEER_GENDER_LABELS[peerGender]}` : ""}` : ""}`
                      : "Sets your height group for peer comparison. You can change it in Settings."}
                  </p>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Peer comparison"
                  className={optionsGridClass}
                >
                  <OptionCard
                    name="onboarding-peers"
                    value="join"
                    checked={profile?.peerComparison === true}
                    onChange={() => {
                      if (!canJoinPeers) return;
                      saveProfile({ peerComparison: true });
                      setStepError(null);
                    }}
                    icon={Users}
                    label="Join peer comparison"
                    caption={peerJoinCaption}
                    disabled={!canJoinPeers}
                  />
                  <OptionCard
                    name="onboarding-peers"
                    value="not-now"
                    checked={profile?.peerComparison === false}
                    onChange={() => {
                      saveProfile({ peerComparison: false });
                      setStepError(null);
                    }}
                    icon={CircleHelp}
                    label="Not now"
                    caption="You can join later in Settings."
                  />
                </div>
              </>
            ) : null}

            {currentStep.id === "mode" ? (
              <>
                <StepHeading headingRef={headingRef}>
                  Athlete or coach?
                </StepHeading>
                <div
                  role="radiogroup"
                  aria-label="Account mode"
                  className={optionsGridClass}
                >
                  {ACCOUNT_MODE_OPTIONS.map((option) => (
                    <OptionCard
                      key={option.value}
                      name="onboarding-account-mode"
                      value={option.value}
                      checked={
                        modeChosen && preferences.accountMode === option.value
                      }
                      onChange={() => {
                        setPreference({ accountMode: option.value });
                        setModeChosen(true);
                        setStepError(null);
                      }}
                      icon={option.icon}
                      label={option.label}
                      caption={option.caption}
                    />
                  ))}
                </div>
              </>
            ) : null}

            {currentStep.id === "athlete" ? (
              <>
                <StepMascot pose="search" />
                <StepHeading headingRef={headingRef}>
                  Add your first athlete
                </StepHeading>
                <CoachFirstAthleteStep
                  requested={firstAthlete}
                  onRequested={setFirstAthlete}
                />
              </>
            ) : null}

            {currentStep.id === "wearable" ? (
              <>
                <StepHeading headingRef={headingRef}>
                  Connect your wearable
                </StepHeading>
                {corosNotice ? (
                  <InlineAlert
                    tone={corosNotice.tone}
                    className={cn(formColumnClass, "mt-6")}
                  >
                    <span>{corosNotice.message}</span>
                  </InlineAlert>
                ) : null}
                {fitbitNotice ? (
                  <InlineAlert
                    tone={fitbitNotice.tone}
                    className={cn(formColumnClass, "mt-6")}
                  >
                    <span>{fitbitNotice.message}</span>
                    {fitbitNoticeSignupUrl ? (
                      <span className="mt-2 block">
                        <a
                          href={fitbitNoticeSignupUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
                        >
                          Open Google Health
                          <ExternalLink
                            aria-hidden="true"
                            className="size-3.5"
                          />
                        </a>
                      </span>
                    ) : null}
                  </InlineAlert>
                ) : null}
                <div
                  role="radiogroup"
                  aria-label="Wearable connection"
                  className={optionsGridClass}
                >
                  {wearables.map((wearable) => (
                    <OptionCard
                      key={wearable.id}
                      name="onboarding-wearable"
                      value={wearable.id}
                      checked={activeWearable === wearable.id}
                      onChange={() => setActiveWearable(wearable.id)}
                      icon={wearable.icon}
                      label={wearable.name}
                      caption={wearable.summary}
                      badge={
                        connected[wearable.id]
                          ? "Connected"
                          : wearable.id === "intervals"
                            ? "Recommended"
                            : undefined
                      }
                      indicator={false}
                    />
                  ))}
                </div>
                <div
                  id="wearable-panel"
                  role="region"
                  aria-label={`${activeWearableMeta.name} connection`}
                  className={cn(formColumnClass, "mt-4")}
                >
                  {activeWearableNotice ? (
                    <InlineAlert
                      tone={activeWearableNotice.tone}
                      className="mb-3"
                    >
                      <span>{activeWearableNotice.message}</span>
                    </InlineAlert>
                  ) : null}
                  {connected[activeWearable] ? (
                    <div className="flex items-center gap-4 rounded-2xl border border-[color-mix(in_oklab,var(--data)_30%,transparent)] bg-data-soft p-4">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-on-secondary">
                        <Check
                          aria-hidden="true"
                          className="size-4"
                          strokeWidth={2.4}
                        />
                      </span>
                      <p className="text-sm font-semibold text-on-surface">
                        {activeWearableMeta.name} is connected.
                      </p>
                    </div>
                  ) : activeWearableId ? (
                    <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 pb-5 pt-5 sm:px-5">
                      <p className="text-sm leading-5 text-muted">
                        {WEARABLE_META[activeWearableId].description}
                      </p>
                      {activeWearableConfigured ? (
                        <>
                          {/* OAuth start is a server redirect, so it needs a full page load. */}
                          <a
                            href={`/api/wearables/${activeWearableId}/oauth/start?returnTo=/onboarding`}
                            className={buttonClassName({ className: "mt-4" })}
                          >
                            <Link2
                              aria-hidden="true"
                              className="size-4"
                              strokeWidth={1.9}
                            />
                            Connect {WEARABLE_NAME[activeWearableId]}
                            <ArrowRight
                              aria-hidden="true"
                              className="size-4"
                              strokeWidth={1.9}
                            />
                          </a>
                          <p className="mt-3 text-xs leading-relaxed text-muted">
                            You sign in on {WEARABLE_NAME[activeWearableId]}.
                            zone2.fyi never sees your{" "}
                            {WEARABLE_NAME[activeWearableId]} password.{" "}
                            {WEARABLE_META[activeWearableId].readNote}
                          </p>
                        </>
                      ) : (
                        <InlineAlert tone="info" className="mt-4">
                          <span>
                            {WEARABLE_META[activeWearableId].approvalNote ??
                              `${WEARABLE_NAME[activeWearableId]} is coming soon. Connections are not switched on yet.`}
                          </span>
                        </InlineAlert>
                      )}
                    </div>
                  ) : activeWearable === "wahoo" ? (
                    <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 pb-5 pt-5 sm:px-5">
                      <p className="text-sm leading-5 text-muted">
                        Sign in with Wahoo to import workouts and send workouts
                        from the workout builder to ELEMNT computers and KICKR
                        trainers.
                      </p>
                      {wahooConfigured ? (
                        <>
                          {/* OAuth start is a server redirect, so it needs a full page load. */}
                          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                          <a
                            href="/api/wahoo/oauth/start?returnTo=/onboarding"
                            className={buttonClassName({ className: "mt-4" })}
                          >
                            <Link2
                              aria-hidden="true"
                              className="size-4"
                              strokeWidth={1.9}
                            />
                            Connect Wahoo
                            <ArrowRight
                              aria-hidden="true"
                              className="size-4"
                              strokeWidth={1.9}
                            />
                          </a>
                          <p className="mt-3 text-xs leading-relaxed text-muted">
                            You sign in on Wahoo. zone2.fyi never sees your Wahoo
                            password. Workouts map to the activity log, and the
                            builder can send workouts to your ELEMNT or KICKR.
                          </p>
                        </>
                      ) : (
                        <InlineAlert tone="info" className="mt-4">
                          <span>
                            Wahoo is coming soon. Connections are not switched on
                            yet.
                          </span>
                        </InlineAlert>
                      )}
                    </div>
                  ) : activeWearable === "coros" ? (
                    <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 pb-5 pt-5 sm:px-5">
                      <p className="text-sm leading-5 text-muted">
                        Sign in with COROS to pull activities, sleep, and daily
                        health into zone2.fyi, and to send workouts to your
                        COROS watch.
                      </p>
                      {/* OAuth start is a server redirect, so it needs a full page load. */}
                      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                      <a
                        href="/api/coros/oauth/start?returnTo=/onboarding"
                        className={buttonClassName({ className: "mt-4" })}
                      >
                        <Link2
                          aria-hidden="true"
                          className="size-4"
                          strokeWidth={1.9}
                        />
                        Connect COROS
                        <ArrowRight
                          aria-hidden="true"
                          className="size-4"
                          strokeWidth={1.9}
                        />
                      </a>
                    </div>
                  ) : activeWearable === "fitbit" ? (
                    <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 pb-5 pt-5 sm:px-5">
                      <p className="text-sm leading-5 text-muted">
                        Sign in with the Google Account that holds your Fitbit
                        data.
                      </p>
                      {/* OAuth start is a server redirect, so it needs a full page load. */}
                      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                      <a
                        href="/api/fitbit/oauth/start?returnTo=/onboarding"
                        className={buttonClassName({ className: "mt-4" })}
                      >
                        <Link2
                          aria-hidden="true"
                          className="size-4"
                          strokeWidth={1.9}
                        />
                        Connect Fitbit
                        <ArrowRight
                          aria-hidden="true"
                          className="size-4"
                          strokeWidth={1.9}
                        />
                      </a>
                    </div>
                  ) : activeWearable === "intervals" ||
                    activeWearable === "garmin" ? (
                    <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 pb-5 pt-1 sm:px-5">
                      <AddConnectionForm
                        provider={activeWearable}
                        onConnected={handleConnected}
                      />
                    </div>
                  ) : null}
                </div>
              </>
            ) : null}

            {currentStep.id === "google" ? (
              <>
                <StepHeading headingRef={headingRef}>
                  Connect Google apps
                </StepHeading>
                {googleTasksNotice || googleCalendarNotice ? (
                  <div className={cn(formColumnClass, "mt-6 grid gap-2")}>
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
                <div className={cn(formColumnClass, "mt-6 grid gap-2 sm:mt-8")}>
                  {GOOGLE_APPS.map((app) => {
                    const Icon = app.icon;
                    const isConnected = googleConnected[app.id];
                    return (
                      <div
                        key={app.id}
                        className="flex flex-col gap-4 rounded-2xl border border-outline bg-surface p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                      >
                        <div className="flex min-w-0 items-center gap-4">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "grid size-10 shrink-0 place-items-center rounded-xl",
                              isConnected
                                ? "bg-primary text-on-primary"
                                : "bg-surface-container text-on-surface",
                            )}
                          >
                            <Icon className="size-5" strokeWidth={1.8} />
                          </span>
                          <div className="min-w-0">
                            <p className="flex flex-wrap items-center gap-x-2 text-base font-semibold leading-6 text-on-surface">
                              {app.name}
                              {isConnected ? (
                                <span className="text-xs font-medium text-secondary">
                                  Connected
                                </span>
                              ) : null}
                            </p>
                            <p className="mt-0.5 text-sm leading-5 text-muted">
                              {app.summary}
                            </p>
                          </div>
                        </div>
                        {isConnected ? null : googleConfigured ? (
                          // OAuth start is a server redirect, so it needs a full page load.
                          <a
                            href={`/api/google/oauth/start?kind=${app.id}&returnTo=/onboarding`}
                            className={buttonClassName({
                              variant: "outline",
                              size: "md",
                              className: "w-full shrink-0 sm:w-auto",
                            })}
                          >
                            <Link2
                              aria-hidden="true"
                              className="size-4"
                              strokeWidth={1.9}
                            />
                            Connect Google
                          </a>
                        ) : (
                          <span className="shrink-0 text-xs text-muted">
                            Not available yet
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
                <p
                  className={cn(
                    formColumnClass,
                    "mt-4 text-center text-xs leading-snug text-muted",
                  )}
                >
                  Tokens save in your zone2 account.
                </p>
              </>
            ) : null}

            {currentStep.id === "settings" ? (
              <>
                <StepHeading headingRef={headingRef}>
                  Set up your basics
                </StepHeading>
                <div
                  className={cn(
                    formColumnClass,
                    "mt-6 divide-y divide-outline overflow-hidden rounded-2xl border border-outline bg-surface sm:mt-8",
                  )}
                >
                  <div className="grid gap-2 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center sm:gap-4">
                    <h2
                      id="onboarding-units-label"
                      className="text-base font-medium text-on-surface"
                    >
                      Units
                    </h2>
                    <SegmentedControl
                      name="onboarding-units"
                      value={unitSystem}
                      options={UNIT_OPTIONS}
                      onChange={(value) => changeSetting({ units: value })}
                      labelledBy="onboarding-units-label"
                      size="md"
                      fill
                    />
                  </div>

                  <div className="grid gap-2 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center sm:gap-4">
                    <h2
                      id="onboarding-theme-label"
                      className="text-base font-medium text-on-surface"
                    >
                      Theme
                    </h2>
                    <SegmentedControl
                      name="onboarding-theme"
                      value={preferences.theme}
                      options={THEME_OPTIONS}
                      onChange={(value) => changeSetting({ theme: value })}
                      labelledBy="onboarding-theme-label"
                      size="md"
                      fill
                    />
                  </div>

                  <div className="grid gap-2 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center sm:gap-4">
                    <h2
                      id="onboarding-accent-label"
                      className="text-base font-medium text-on-surface"
                    >
                      Accent color
                    </h2>
                    <div className="flex sm:justify-end">
                      <AccentPicker
                        name="onboarding-accent"
                        value={preferences.accent}
                        onChange={(value) => changeSetting({ accent: value })}
                        labelledBy="onboarding-accent-label"
                        className="rounded-full border border-outline bg-surface-muted p-1"
                      />
                    </div>
                  </div>

                  <div className="grid gap-2 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center sm:gap-4">
                    <h2
                      id="onboarding-week-label"
                      className="text-base font-medium text-on-surface"
                    >
                      Week starts on
                    </h2>
                    <SegmentedControl
                      name="onboarding-week-start"
                      value={preferences.firstDayOfWeek === 1 ? "1" : "0"}
                      options={WEEK_START_OPTIONS}
                      onChange={(value) =>
                        changeSetting({
                          firstDayOfWeek: value === "1" ? 1 : 0,
                        })
                      }
                      labelledBy="onboarding-week-label"
                      size="md"
                      fill
                    />
                  </div>

                  <div className="grid gap-2 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center sm:gap-4">
                    <h2
                      id="onboarding-view-label"
                      className="text-base font-medium text-on-surface"
                    >
                      Calendar opens to
                    </h2>
                    <SegmentedControl
                      name="onboarding-calendar-view"
                      value={preferences.defaultCalendarView}
                      options={VIEW_OPTIONS}
                      onChange={(value) =>
                        changeSetting({ defaultCalendarView: value })
                      }
                      labelledBy="onboarding-view-label"
                      size="md"
                      fill
                    />
                  </div>
                </div>
              </>
            ) : null}

            {currentStep.id === "finish" ? (
              <>
                <StepMascot pose="cheer" sizeClassName="size-28 sm:size-32" />
                <StepHeading headingRef={headingRef}>
                  You&apos;re all set
                </StepHeading>
                <p className="mt-2 text-center text-sm leading-snug text-muted">
                  Tap any row to change it.
                </p>
                <div className="mx-auto mt-6 flex w-fit max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full border border-outline bg-surface p-1 pl-4">
                  <span className="text-xs font-medium text-muted">
                    Public ID
                  </span>
                  <code className="font-mono text-sm font-semibold tracking-wide text-on-surface">
                    {account.publicId}
                  </code>
                  <CopyPublicIdButton
                    publicId={account.publicId}
                    showLabel
                    className="rounded-full"
                  />
                </div>
                <div className="mx-auto mt-6 grid w-full max-w-lg gap-2 sm:grid-cols-2">
                  {summaryRows.map((row) => (
                    <button
                      key={row.key}
                      type="button"
                      onClick={() => goTo(row.target)}
                      className="flex min-h-14 w-full items-center justify-between gap-4 rounded-2xl border border-outline bg-surface px-4 py-3 text-left transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:bg-surface-container"
                    >
                      <span className="min-w-0">
                        <span className="block text-xs font-medium leading-4 text-muted">
                          {row.label}
                        </span>
                        <span
                          className={cn(
                            "mt-1 block text-sm font-semibold leading-5",
                            row.empty
                              ? "font-medium text-muted"
                              : "text-on-surface",
                          )}
                        >
                          {row.value}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted"
                        strokeWidth={1.8}
                      />
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>

      <footer className="sticky bottom-0 z-20 w-full bg-background">
        <div className="mx-auto w-full max-w-xl px-4 sm:px-6">
          <div className="mx-auto w-full max-w-md pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
            {currentStep.id === "finish" ? (
              <>
                <Link href={`${homeHref}?tour=1`} className={ctaClass}>
                  Start the tour
                  <ArrowRight
                    aria-hidden="true"
                    className="size-5"
                    strokeWidth={2}
                  />
                </Link>
                <div className="mt-1 text-center">
                  <Link href="/settings" className={skipClass}>
                    Open Settings
                  </Link>
                </div>
              </>
            ) : (
              <>
                {currentStep.id === "profile" ? (
                  <button
                    type="submit"
                    form="onboarding-profile-form"
                    disabled={continueDisabled}
                    className={ctaClass}
                  >
                    {savingProfile ? (
                      <LoaderCircle
                        aria-hidden="true"
                        className="size-5 animate-spin motion-reduce:animate-none"
                      />
                    ) : null}
                    {savingProfile ? "Saving..." : "Continue"}
                    {savingProfile ? null : (
                      <ArrowRight
                        aria-hidden="true"
                        className="size-5"
                        strokeWidth={2}
                      />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleContinue}
                    disabled={continueDisabled}
                    className={ctaClass}
                  >
                    Continue
                    <ArrowRight
                      aria-hidden="true"
                      className="size-5"
                      strokeWidth={2}
                    />
                  </button>
                )}
                <div className="mt-1 text-center">
                  <button
                    type="button"
                    onClick={handleSkip}
                    disabled={savingProfile}
                    className={skipClass}
                  >
                    Skip
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </footer>
    </main>
  );
}
