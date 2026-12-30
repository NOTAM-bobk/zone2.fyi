"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bell,
  Bike,
  CircleUserRound,
  Compass,
  Flame,
  LifeBuoy,
  Palette,
  Search,
  ShieldCheck,
  Trophy,
  X,
  CalendarDays,
  ChevronDown,
  Code2,
  CreditCard,
  ExternalLink,
  FlaskConical,
  Footprints,
  HeartPulse,
  KeyRound,
  Link2,
  ListChecks,
  ListTodo,
  LoaderCircle,
  Moon,
  PanelLeft,
  RefreshCw,
  Scale,
  Server,
  Sparkles,
  Watch,
  Waves,
  type LucideIcon,
} from "lucide-react";
import { SettingsAccountSection } from "@/components/account/settings-account-section";
import { AthleteAvatar } from "@/components/app/athlete-avatar";
import { SignOutButton } from "@/components/app/sign-out-button";
import { ComingSoonSources } from "@/components/connect/coming-soon-sources";
import { usePreferences } from "@/components/providers/preferences-provider";
import {
  ACTIVITY_VISIBILITY_OPTIONS,
  type ActivityVisibility,
} from "@/lib/activity-visibility";
import { ApiSettings } from "@/components/settings/api-settings";
import { AppSupportSettings } from "@/components/settings/app-support-settings";
import { BillingSettings } from "@/components/settings/billing-settings";
import { ConnectionKeySettings } from "@/components/settings/connection-key-settings";
import { CorosConnectionSettings } from "@/components/settings/coros-connection-settings";
import { FitbitConnectionSettings } from "@/components/settings/fitbit-connection-settings";
import { WahooConnectionSettings } from "@/components/settings/wahoo-connection-settings";
import { WearableConnectionSettings } from "@/components/settings/wearable-connection-settings";
import { GearSettingsSection } from "@/components/settings/gear-settings";
import {
  AddConnectionForm,
  RemoveConnectionButton,
} from "@/components/settings/connection-forms";
import {
  GoogleCalendarConnectionSettings,
  GoogleTasksConnectionSettings,
} from "@/components/settings/google-connection-settings";
import { HrZonesSettings } from "@/components/settings/hr-zones-settings";
import { ImportCalendarSettings } from "@/components/settings/import-calendar-settings";
import { NotificationSettings } from "@/components/settings/notification-settings";
import { PeerComparisonSettings } from "@/components/settings/peer-comparison-settings";
import { ProfileIconSettings } from "@/components/settings/profile-icon-settings";
import { ResetSettingsControl } from "@/components/settings/reset-settings-control";
import { SettingRow } from "@/components/settings/setting-row";
import { TrustpilotWidget } from "@/components/settings/trustpilot-widget";
import { useSettingsModal } from "@/components/settings/settings-modal";
import { SettingsGroup } from "@/components/settings/collapsible-section";
import { AccentPicker } from "@/components/ui/accent-picker";
import { BackgroundPicker } from "@/components/ui/background-picker";
import { buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import {
  SegmentedControl,
  type SegmentedOption,
} from "@/components/ui/segmented-control";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useAthleteProfile } from "@/hooks/use-athlete";
import { useUnitSystem } from "@/hooks/use-unit-system";
import type { AccountInfo } from "@/lib/account/rules";
import {
  getNavUnavailableReason,
  moveNavItem,
  NAV_ITEM_META,
  resolveNavOrder,
} from "@/lib/nav";
import type { CalendarView, NavItemId, ThemePreference } from "@/lib/prefs";
import type { ProviderId, ProviderStatus } from "@/lib/providers";
import type { UnitSystem } from "@/lib/units";
import {
  WEARABLE_NAME,
  WEARABLE_PROVIDER_IDS,
  parseWearableProviderId,
  type WearableProviderId,
} from "@/lib/wearables/catalog";
import type { WearableNotice } from "@/lib/wearables/notices";
import { cn } from "@/lib/utils";

const SOURCE_CODE_URL = "https://github.com/NOTAM-bobk/mytempo.me";
const INSTAGRAM_URL = "https://www.instagram.com/zone2.fyi/";

/** Outline Instagram glyph, drawn with the same stroke as the lucide icons. */
function InstagramLogo({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
    </svg>
  );
}

type ConnectionMeta = {
  id: ProviderId;
  name: string;
  summary: string;
  icon: LucideIcon;
  iconClass: string;
};

const CONNECTIONS: readonly ConnectionMeta[] = [
  {
    id: "intervals",
    name: "intervals.icu",
    summary: "Calendar, activities, and fitness",
    icon: Activity,
    iconClass: "bg-data-soft text-data",
  },
  {
    id: "garmin",
    name: "Garmin Connect",
    summary: "Sleep, HRV, steps, and activities",
    icon: HeartPulse,
    iconClass: "bg-secondary-container text-on-secondary-container",
  },
  {
    id: "fitbit",
    name: "Fitbit",
    summary: "Workouts, sleep, and health data",
    icon: Watch,
    iconClass: "bg-secondary-container text-on-secondary-container",
  },
  {
    id: "coros",
    name: "COROS",
    summary: "Watch data and workouts",
    icon: Watch,
    iconClass: "bg-data-soft text-data",
  },
  {
    id: "wahoo",
    name: "Wahoo",
    summary: "ELEMNT, KICKR, and workout sync",
    icon: Bike,
    iconClass: "bg-data-soft text-data",
  },
  {
    id: "polar",
    name: "Polar",
    summary: "Exercises, activity, sleep, and weight",
    icon: HeartPulse,
    iconClass: "bg-data-soft text-data",
  },
  {
    id: "suunto",
    name: "Suunto",
    summary: "Workouts, activity, and sleep",
    icon: Compass,
    iconClass: "bg-secondary-container text-on-secondary-container",
  },
  {
    id: "withings",
    name: "Withings",
    summary: "Weight, body fat, sleep, and steps",
    icon: Scale,
    iconClass: "bg-tertiary-container text-on-tertiary-container",
  },
  {
    id: "oura",
    name: "Oura",
    summary: "Sleep, HRV, readiness, and activity",
    icon: Moon,
    iconClass: "bg-data-soft text-data",
  },
  {
    id: "whoop",
    name: "WHOOP",
    summary: "Recovery, sleep, cycles, and workouts",
    icon: Flame,
    iconClass: "bg-primary-container text-on-primary-container",
  },
  {
    id: "concept2",
    name: "Concept2",
    summary: "Rowing workouts from the Concept2 Logbook",
    icon: Waves,
    iconClass: "bg-data-soft text-data",
  },
  {
    id: "strava",
    name: "Strava",
    summary: "Rename, describe, and tag activities",
    icon: Footprints,
    iconClass: "bg-tertiary-container text-on-tertiary-container",
  },
  {
    id: "googleCalendar",
    name: "Google Calendar",
    summary: "Events and training sync",
    icon: CalendarDays,
    iconClass: "bg-data-soft text-data",
  },
  {
    id: "googleTasks",
    name: "Google Tasks",
    summary: "Tasks on your calendar",
    icon: ListChecks,
    iconClass: "bg-secondary-container text-on-secondary-container",
  },
  {
    id: "todoist",
    name: "Todoist",
    summary: "Tasks on your calendar",
    icon: ListTodo,
    iconClass: "bg-secondary-container text-on-secondary-container",
  },
  {
    id: "ai",
    name: "AI Coach",
    summary: "Your own AI key",
    icon: Sparkles,
    iconClass: "bg-tertiary-container text-on-tertiary-container",
  },
  {
    id: "garminMcp",
    name: "Garmin MCP",
    summary: "Send workouts to Garmin",
    icon: Server,
    iconClass: "bg-primary-container text-on-primary-container",
  },
];

type ConnectionGroup = { title: string; ids: readonly ProviderId[] };

const CONNECTION_GROUPS: readonly ConnectionGroup[] = [
  {
    title: "Training data",
    ids: [
      "intervals",
      "garmin",
      "fitbit",
      "coros",
      "wahoo",
      "polar",
      "suunto",
      "withings",
      "oura",
      "whoop",
      "concept2",
      "strava",
    ],
  },
  { title: "Calendar & tasks", ids: ["googleCalendar", "googleTasks", "todoist"] },
  { title: "AI", ids: ["ai", "garminMcp"] },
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


type SectionId =
  | "account"
  | "billing"
  | "connections"
  | "api"
  | "notifications"
  | "appearance"
  | "calendar"
  | "progress"
  | "sidebar"
  | "gear"
  | "zones"
  | "offline"
  | "lab"
  | "help"
  | "about";

type NavEntry = {
  id: SectionId;
  label: string;
  icon: LucideIcon;
  /** Extra words the settings search matches. */
  keywords: string;
};

const NAV_GROUPS: readonly { label: string; items: readonly NavEntry[] }[] = [
  {
    label: "Account",
    items: [
      {
        id: "account",
        label: "Account",
        icon: CircleUserRound,
        keywords:
          "profile picture icon avatar display name email public id messages backend sync delete sign out reset default defaults restore",
      },
      {
        id: "billing",
        label: "Plan & billing",
        icon: CreditCard,
        keywords:
          "subscription plan plus clubs upgrade manage billing invoice invoices payment receipts stripe cancel",
      },
      {
        id: "notifications",
        label: "Notifications",
        icon: Bell,
        keywords: "browser alerts reminders planned sessions new activities notes",
      },
    ],
  },
  {
    label: "Connections",
    items: [
      {
        id: "connections",
        label: "Connections",
        icon: Link2,
        keywords:
          "intervals.icu garmin connect fitbit coros wahoo elemnt kickr polar suunto withings oura whoop concept2 rowing erg strava mcp todoist google tasks calendar ai coach key token upload add activity sources wearable storage sleep hrv recovery",
      },
      {
        id: "api",
        label: "API & developers",
        icon: KeyRound,
        keywords:
"api key keys token oauth developer developers apps third-party public api access integrations mcp model context protocol agent coming soon",
      },
    ],
  },
  {
    label: "Training",
    items: [
      {
        id: "zones",
        label: "Heart rate zones",
        icon: HeartPulse,
        keywords: "heart rate hr zones bpm sport training",
      },
      {
        id: "gear",
        label: "Gear",
        icon: Footprints,
        keywords:
          "gear shoes shoe bike mileage lifespan retire default replace",
      },
      {
        id: "progress",
        label: "Progress",
        icon: Trophy,
        keywords: "xp badges quests achievements streak inline score",
      },
    ],
  },
  {
    label: "App",
    items: [
      {
        id: "appearance",
        label: "Appearance",
        icon: Palette,
        keywords:
          "units metric imperial theme dark light system accent color background tint",
      },
      {
        id: "calendar",
        label: "Calendar",
        icon: CalendarDays,
        keywords:
          "schedule first day week monday sunday default view agenda month show completed planned events notes daily metrics invert import ics",
      },
      {
        id: "sidebar",
        label: "Sidebar",
        icon: PanelLeft,
        keywords: "sidebar navigation menu pages order hide bottom bar",
      },
      {
        id: "offline",
        label: "Privacy & offline",
        icon: ShieldCheck,
        keywords:
          "offline snapshot privacy data device activity visibility default just me coach anyone link share",
      },
    ],
  },
  {
    label: "More",
    items: [
      {
        id: "lab",
        label: "Lab features",
        icon: FlaskConical,
        keywords:
          "beta experimental lab early access unfinished features csv stream zones custom panels route rules",
      },
      {
        id: "help",
        label: "Updates & support",
        icon: LifeBuoy,
        keywords: "update version new build support help contact issue bug feature",
      },
      {
        id: "about",
        label: "About",
        icon: Code2,
        keywords: "source code github open source",
      },
    ],
  },
];

const ALL_NAV: readonly NavEntry[] = NAV_GROUPS.flatMap((group) => group.items);

/** Old in-page anchors that other screens still link to. */
const HASH_SECTIONS: Record<string, SectionId> = {
  "lab": "lab",
  "lab-features": "lab",
  "connections-heading": "connections",
  "account-heading": "account",
  "hr-zones-heading": "zones",
  "billing": "billing",
  "billing-heading": "billing",
};

function matchesQuery(entry: NavEntry, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = `${entry.label} ${entry.keywords}`.toLowerCase();
  return q.split(/\s+/).every((word) => haystack.includes(word));
}

function ProviderStatusPill({ connected }: { connected: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs font-medium",
        connected ? "text-secondary" : "text-muted",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          connected ? "bg-secondary" : "bg-outline-strong",
        )}
      />
      {connected ? "Connected" : "Not connected"}
    </span>
  );
}

export function SettingsPanel({
  providers,
  aiSource,
  garminMcpNotice = null,
  stravaNotice = null,
  stravaConfigured = false,
  stravaAthleteName = null,
  googleConfigured = false,
  googleTasksNotice = null,
  googleCalendarNotice = null,
  fitbitConfigured = false,
  fitbitNotice = null,
  fitbitNoticeSignupUrl = null,
  corosNotice = null,
  wahooConfigured = false,
  wahooNotice = null,
  wearableConfigured = {},
  wearableNotices = {},
  account = null,
  welcome = false,
  keyStorage = "account",
  hasSavedKeys = false,
  readOnly = false,
}: {
  providers: ProviderStatus;
  aiSource: "session" | "server" | null;
  garminMcpNotice?: { tone: "success" | "error"; message: string } | null;
  stravaNotice?: { tone: "success" | "error"; message: string } | null;
  stravaConfigured?: boolean;
  stravaAthleteName?: string | null;
  googleConfigured?: boolean;
  googleTasksNotice?: { tone: "success" | "error"; message: string } | null;
  googleCalendarNotice?: { tone: "success" | "error"; message: string } | null;
  fitbitConfigured?: boolean;
  fitbitNotice?: { tone: "success" | "error"; message: string } | null;
  /** Link to Google Health when the notice explains an unlinked account. */
  fitbitNoticeSignupUrl?: string | null;
  corosNotice?: { tone: "success" | "error"; message: string } | null;
  wahooConfigured?: boolean;
  wahooNotice?: { tone: "success" | "error"; message: string } | null;
  wearableConfigured?: Partial<Record<WearableProviderId, boolean>>;
  wearableNotices?: Partial<Record<WearableProviderId, WearableNotice>>;
  account?: AccountInfo | null;
  welcome?: boolean;
  keyStorage?: "account" | "local";
  hasSavedKeys?: boolean;
  /** Demo sessions are read-only, so the update action is off. */
  readOnly?: boolean;
}) {
  const { preferences, setPreference } = usePreferences();
  const unitSystem = useUnitSystem();
  const {
    data: athlete,
    isPending,
    isError,
    error,
    refetch,
    isFetching,
  } = useAthleteProfile(providers.intervals);
  const [retrying, setRetrying] = useState(false);
  const [openConnection, setOpenConnection] = useState<ProviderId | null>(
    null,
  );
  const modal = useSettingsModal();
  const hasNotice = Boolean(
    garminMcpNotice ||
      stravaNotice ||
      googleTasksNotice ||
      googleCalendarNotice ||
      fitbitNotice ||
      corosNotice ||
      wahooNotice ||
      WEARABLE_PROVIDER_IDS.some((provider) => wearableNotices[provider]),
  );
  const [section, setSection] = useState<SectionId>(
    hasNotice ? "connections" : "account",
  );
  const [query, setQuery] = useState("");
  const contentRef = useRef<HTMLDivElement>(null);

  // Links like /settings#connections-heading open the matching section. The
  // address hash can land just after the popup mounts, so check again on the
  // next frame, shortly after, and whenever the hash changes.
  useEffect(() => {
    function applyHash() {
      const hash = window.location.hash.replace(/^#/, "");
      if (!hash) return;
      const target =
        HASH_SECTIONS[hash] ?? ALL_NAV.find((entry) => entry.id === hash)?.id;
      if (target) setSection(target);
    }
    applyHash();
    const frame = window.requestAnimationFrame(applyHash);
    const timer = window.setTimeout(applyHash, 150);
    window.addEventListener("hashchange", applyHash);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.removeEventListener("hashchange", applyHash);
    };
  }, []);

  function selectSection(id: SectionId) {
    setSection(id);
    contentRef.current?.scrollTo({ top: 0 });
  }

  function handleSearch(value: string) {
    setQuery(value);
    const matches = ALL_NAV.filter((entry) => matchesQuery(entry, value));
    const first = matches[0];
    if (first && !matches.some((entry) => entry.id === section)) {
      selectSection(first.id);
    }
  }

  async function retryProfile() {
    setRetrying(true);
    try {
      await refetch();
    } finally {
      setRetrying(false);
    }
  }

  function setNavItemVisible(id: NavItemId, visible: boolean) {
    const remaining = preferences.hiddenNavItems.filter((item) => item !== id);
    setPreference({
      hiddenNavItems: visible ? remaining : [...remaining, id],
    });
  }

  function moveNavItemOrder(id: NavItemId, direction: -1 | 1) {
    setPreference({ navOrder: moveNavItem(preferences.navOrder, id, direction) });
  }

  const navOrder = resolveNavOrder(preferences.navOrder);
  const orderedNavItems = navOrder.map(
    (id) => NAV_ITEM_META.find((item) => item.id === id)!,
  );
  const navOrderCustomized = navOrder.some(
    (id, index) => id !== NAV_ITEM_META[index]?.id,
  );

  function toggleConnection(id: ProviderId) {
    setOpenConnection((current) => (current === id ? null : id));
  }

  const hasAccount = Boolean(account);
  // A zone2 account stays signed in after its last wearable is removed.
  const canRemoveIntervals =
    hasAccount ||
    providers.garmin ||
    providers.fitbit ||
    providers.coros ||
    providers.wahoo ||
    providers.strava;
  const canRemoveGarmin =
    hasAccount ||
    providers.intervals ||
    providers.fitbit ||
    providers.coros ||
    providers.wahoo ||
    providers.strava;
  const canRemoveStrava =
    hasAccount ||
    providers.intervals ||
    providers.garmin ||
    providers.fitbit ||
    providers.coros ||
    providers.wahoo;
  const athletePending = providers.intervals && isPending;
  const accountGate = (
    <InlineAlert tone="info" className="mt-3">
      <p>
        Sign in to a zone2 account to add connections.
      </p>
      <Link
        href="/"
        className="mt-2 inline-flex font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
      >
        Create an account or sign in
      </Link>
    </InlineAlert>
  );

  function isWearableComingSoon(id: ProviderId): boolean {
    const wearable = parseWearableProviderId(id);
    return Boolean(
      wearable && !(wearableConfigured[wearable] ?? false) && !providers[id],
    );
  }

  function renderConnectionBody(id: ProviderId) {
    const wearableId = parseWearableProviderId(id);
    if (wearableId) {
      const otherSources: string[] = [];
      if (providers.intervals) otherSources.push("intervals.icu");
      if (providers.garmin) otherSources.push("Garmin Connect");
      if (providers.fitbit) otherSources.push("Fitbit");
      if (providers.coros) otherSources.push("COROS");
      if (providers.wahoo) otherSources.push("Wahoo");
      for (const other of WEARABLE_PROVIDER_IDS) {
        if (other !== wearableId && providers[other]) {
          otherSources.push(WEARABLE_NAME[other]);
        }
      }
      return (
        <WearableConnectionSettings
          provider={wearableId}
          connected={providers[wearableId]}
          configured={wearableConfigured[wearableId] ?? false}
          hasAccount={Boolean(account)}
          accountName={account?.displayName || null}
          notice={wearableNotices[wearableId] ?? null}
          otherSources={otherSources}
        />
      );
    }

    if (id === "intervals") {
      if (!providers.intervals) {
        return (
          <>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Add your API key and athlete ID from intervals.icu → Settings →
              Developer Settings.
            </p>
            {account ? <AddConnectionForm provider="intervals" /> : accountGate}
          </>
        );
      }
      return (
        <>
          <p className="text-xs font-medium text-muted">
            Connected account
          </p>
          {athletePending ? (
            <div
              aria-busy="true"
              aria-label="Loading intervals.icu profile"
              className="mt-2 flex items-center gap-2.5"
            >
              <span className="skeleton block size-8 shrink-0 rounded-full" />
              <span className="skeleton block h-4 w-36 rounded-md" />
            </div>
          ) : isError ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="text-sm text-muted">
                {error instanceof Error
                  ? error.message
                  : "Could not load your profile."}
              </p>
              <button
                type="button"
                onClick={retryProfile}
                disabled={retrying || isFetching}
                className="inline-flex items-center gap-1 rounded-md text-xs font-medium text-secondary underline-offset-2 hover:underline disabled:opacity-50"
              >
                {retrying || isFetching ? (
                  <LoaderCircle
                    aria-hidden="true"
                    className="size-3 animate-spin"
                  />
                ) : (
                  <RefreshCw aria-hidden="true" className="size-3" />
                )}
                Try again
              </button>
            </div>
          ) : (
            <div className="mt-2 flex min-w-0 items-center gap-2.5">
              <AthleteAvatar name={athlete?.name} size="sm" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-on-surface">
                  {athlete?.name ?? "Connected intervals.icu account"}
                </span>
                <span className="block truncate text-xs text-muted">
                  {athlete?.id
                    ? `Athlete ID ${athlete.id}`
                    : "Calendar, activities, and fitness"}
                </span>
              </span>
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Link
              href="/calendar"
              className={buttonClassName({ variant: "outline", size: "sm" })}
            >
              Open calendar
            </Link>
            {canRemoveIntervals ? (
              <RemoveConnectionButton provider="intervals" />
            ) : null}
          </div>
          {!canRemoveIntervals ? (
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Connect another service or create an account to remove this.
            </p>
          ) : null}
        </>
      );
    }

    if (id === "garmin") {
      if (!providers.garmin) {
        return (
          <>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Add a Personal API key from Garmin Connect → Personal API
              Tokens.
            </p>
            {account ? <AddConnectionForm provider="garmin" /> : accountGate}
          </>
        );
      }
      return (
        <>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            Sleep, HRV, steps, and activities are in Fitness & wellness.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link
              href="/fitness"
              className={buttonClassName({ variant: "outline", size: "sm" })}
            >
              Open Fitness & wellness
            </Link>
            {canRemoveGarmin ? (
              <RemoveConnectionButton provider="garmin" />
            ) : null}
          </div>
          {!canRemoveGarmin ? (
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Connect another service or create an account to remove this.
            </p>
          ) : null}
        </>
      );
    }

    if (id === "coros") {
      if (!providers.coros) {
        return (
          <>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Sign in with COROS to pull activities, sleep, and daily health
              into zone2.fyi, and to send structured workouts to your COROS
              calendar and watch.
            </p>
            {!account ? (
              accountGate
            ) : (
              <>
                {/* OAuth start is a server redirect, so it needs a full page load. */}
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                <a
                  href="/api/coros/oauth/start?returnTo=/settings"
                  className={buttonClassName({ className: "mt-4" })}
                >
                  <Link2 aria-hidden="true" className="size-4" strokeWidth={1.9} />
                  Connect COROS
                  <ArrowRight
                    aria-hidden="true"
                    className="size-4"
                    strokeWidth={1.9}
                  />
                </a>
                <p className="mt-3 text-xs leading-relaxed text-muted">
                  You sign in on COROS. zone2.fyi never sees your COROS
                  password. Using a regional COROS account? Connect through{" "}
                  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                  <a
                    href="/api/coros/oauth/start?returnTo=/settings&region=us"
                    className="font-medium underline decoration-outline-strong underline-offset-2 hover:decoration-primary"
                  >
                    US
                  </a>
                  ,{" "}
                  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                  <a
                    href="/api/coros/oauth/start?returnTo=/settings&region=eu"
                    className="font-medium underline decoration-outline-strong underline-offset-2 hover:decoration-primary"
                  >
                    EU
                  </a>
                  , or{" "}
                  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                  <a
                    href="/api/coros/oauth/start?returnTo=/settings&region=cn"
                    className="font-medium underline decoration-outline-strong underline-offset-2 hover:decoration-primary"
                  >
                    CN
                  </a>
                  .
                </p>
              </>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted">
              Read-only access to activities, sleep, and daily health, plus
              workout scheduling. Sync workouts to your watch with the COROS
              app.
            </p>
          </>
        );
      }
      return (
        <CorosConnectionSettings
          intervalsConnected={providers.intervals}
          garminConnected={providers.garmin}
          fitbitConnected={providers.fitbit}
          accountName={account?.displayName || null}
        />
      );
    }

    if (id === "wahoo") {
      if (!providers.wahoo) {
        return (
          <>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Connect your Wahoo account to import workout summaries into
              Activities, and to send planned workouts to your ELEMNT or KICKR.
            </p>
            {!account ? (
              accountGate
            ) : wahooConfigured ? (
              <>
                {/* OAuth start is a server redirect, so it needs a full page load. */}
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                <a
                  href="/api/wahoo/oauth/start?returnTo=/settings"
                  className={buttonClassName({ className: "mt-4" })}
                >
                  <Link2 aria-hidden="true" className="size-4" strokeWidth={1.9} />
                  Connect Wahoo
                  <ArrowRight
                    aria-hidden="true"
                    className="size-4"
                    strokeWidth={1.9}
                  />
                </a>
                <p className="mt-3 text-xs leading-relaxed text-muted">
                  You sign in on Wahoo. zone2.fyi never sees your Wahoo
                  password.
                </p>
              </>
            ) : (
              <InlineAlert tone="info" className="mt-4">
                <span>
                  Wahoo isn&apos;t available right now. Something&apos;s not
                  right. Try again in a moment.
                </span>
              </InlineAlert>
            )}
          </>
        );
      }
      return (
        <WahooConnectionSettings
          intervalsConnected={providers.intervals}
          garminConnected={providers.garmin}
          fitbitConnected={providers.fitbit}
          corosConnected={providers.coros}
          accountName={account?.displayName || null}
        />
      );
    }

    if (id === "fitbit") {
      if (!providers.fitbit) {
        return (
          <>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Sign in with the Google Account that holds your Fitbit data.
            </p>
            {!account ? (
              accountGate
            ) : fitbitConfigured ? (
              // OAuth start is a server redirect, so it needs a full page load.
              // eslint-disable-next-line @next/next/no-html-link-for-pages
              <a
                href="/api/fitbit/oauth/start?returnTo=/settings"
                className={buttonClassName({ className: "mt-4" })}
              >
                <Link2 aria-hidden="true" className="size-4" strokeWidth={1.9} />
                Connect Fitbit
                <ArrowRight
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={1.9}
                />
              </a>
            ) : (
              <InlineAlert tone="info" className="mt-4">
                <span>
                  Fitbit isn&apos;t available right now. Something&apos;s not
                  right. Try again in a moment.
                </span>
              </InlineAlert>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted">
              Read-only. zone2.fyi never sees your Google password.
            </p>
          </>
        );
      }
      return (
        <FitbitConnectionSettings
          intervalsConnected={providers.intervals}
          garminConnected={providers.garmin}
          accountName={account?.displayName || null}
        />
      );
    }

    if (id === "strava") {
      if (!providers.strava) {
        return (
          <>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Lets automations rename, describe, tag, and assign shoes to new
              activities.
            </p>
            {!account ? (
              accountGate
            ) : stravaConfigured ? (
              // OAuth start is a server redirect, so it needs a full page load.
              // eslint-disable-next-line @next/next/no-html-link-for-pages
              <a
                href="/api/strava/oauth/start?returnTo=/settings"
                className={buttonClassName({ className: "mt-4" })}
              >
                <Link2 aria-hidden="true" className="size-4" strokeWidth={1.9} />
                Connect with Strava
                <ArrowRight
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={1.9}
                />
              </a>
            ) : (
              <InlineAlert tone="info" className="mt-4">
                <span>
                  Strava isn&apos;t available right now. Something&apos;s not
                  right. Try again in a moment.
                </span>
              </InlineAlert>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted">
              zone2.fyi never sees your Strava password.
            </p>
          </>
        );
      }
      return (
        <>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            {stravaAthleteName
              ? `Connected as ${stravaAthleteName}. `
              : "Connected. "}
            Set up what happens to new activities in Automation.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link
              href="/automation"
              className={buttonClassName({ variant: "outline", size: "sm" })}
            >
              Open Automation
            </Link>
            {canRemoveStrava ? (
              <RemoveConnectionButton provider="strava" />
            ) : null}
          </div>
          {!canRemoveStrava ? (
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Connect another service or create an account to remove this.
            </p>
          ) : null}
        </>
      );
    }

    if (id === "todoist") {
      if (!providers.todoist) {
        return (
          <>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Add your API token from Todoist → Settings → Integrations →
              Developer. Tasks with a due date show on your calendar.
            </p>
            {account ? <AddConnectionForm provider="todoist" /> : accountGate}
          </>
        );
      }
      return (
        <>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            Tasks with a due date show on your calendar.
          </p>
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-outline bg-surface px-4 py-3">
            <div className="min-w-0">
              <p
                id="todoist-calendar-label"
                className="text-sm font-medium text-on-surface"
              >
                Show on calendar
              </p>
            </div>
            <ToggleSwitch
              labelledBy="todoist-calendar-label"
              checked={preferences.calendarShowTodoist}
              onChange={(value) =>
                setPreference({ calendarShowTodoist: value })
              }
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link
              href="/calendar"
              className={buttonClassName({ variant: "outline", size: "sm" })}
            >
              Open calendar
            </Link>
            <RemoveConnectionButton provider="todoist" />
          </div>
        </>
      );
    }

    if (id === "googleTasks") {
      if (!providers.googleTasks) {
        return (
          <>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Show and edit tasks on your calendar.
            </p>
            {!account ? (
              accountGate
            ) : googleConfigured ? (
              // OAuth start is a server redirect, so it needs a full page load.
              // eslint-disable-next-line @next/next/no-html-link-for-pages
              <a
                href="/api/google/oauth/start?kind=tasks&returnTo=/settings"
                className={buttonClassName({ className: "mt-4" })}
              >
                <Link2 aria-hidden="true" className="size-4" strokeWidth={1.9} />
                Connect Google
                <ArrowRight
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={1.9}
                />
              </a>
            ) : (
              <InlineAlert tone="info" className="mt-4">
                <span>
                  Google Tasks isn&apos;t available right now. Something&apos;s
                  not right. Try again in a moment.
                </span>
              </InlineAlert>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted">
              zone2.fyi never sees your Google password.
            </p>
          </>
        );
      }
      return <GoogleTasksConnectionSettings />;
    }

    if (id === "googleCalendar") {
      if (!providers.googleCalendar) {
        return (
          <>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              See Google events on your calendar and copy planned training to
              Google Calendar.
            </p>
            {!account ? (
              accountGate
            ) : googleConfigured ? (
              // OAuth start is a server redirect, so it needs a full page load.
              // eslint-disable-next-line @next/next/no-html-link-for-pages
              <a
                href="/api/google/oauth/start?kind=calendar&returnTo=/settings"
                className={buttonClassName({ className: "mt-4" })}
              >
                <Link2 aria-hidden="true" className="size-4" strokeWidth={1.9} />
                Connect Google
                <ArrowRight
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={1.9}
                />
              </a>
            ) : (
              <InlineAlert tone="info" className="mt-4">
                <span>
                  Google Calendar isn&apos;t available right now.
                  Something&apos;s not right. Try again in a moment.
                </span>
              </InlineAlert>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted">
              zone2.fyi never sees your Google password.
            </p>
          </>
        );
      }
      return <GoogleCalendarConnectionSettings keyStorage={keyStorage} />;
    }

    if (id === "garminMcp") {
      if (!providers.garminMcp) {
        return (
          <>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Send workouts to Garmin and let the AI read your Garmin data.
            </p>
            {account ? <AddConnectionForm provider="garminMcp" /> : accountGate}
          </>
        );
      }
      return (
        <>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            Send workouts from Planning, or ask the AI about your Garmin data.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link
              href="/planning"
              className={buttonClassName({ variant: "outline", size: "sm" })}
            >
              Open Planning
            </Link>
            <RemoveConnectionButton provider="garminMcp" />
          </div>
        </>
      );
    }

    if (!providers.ai) {
      return (
        <>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            Optional. Use a key from Google AI Studio, Groq, OpenAI, or
            another provider.
          </p>
          {account ? <AddConnectionForm provider="ai" /> : accountGate}
        </>
      );
    }
    return (
      <>
        <p className="max-w-xl text-sm leading-relaxed text-muted">
          {aiSource === "server"
            ? "Provided by the server. No key needed."
            : "Using your own key."}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Link
            href="/ai"
            className={buttonClassName({ variant: "outline", size: "sm" })}
          >
            Open AI
          </Link>
          {aiSource === "session" ? (
            <RemoveConnectionButton provider="ai" />
          ) : null}
        </div>
      </>
    );
  }


  const notices = (
    <>
      {garminMcpNotice ? (
        <InlineAlert tone={garminMcpNotice.tone}>
          {garminMcpNotice.message}
        </InlineAlert>
      ) : null}
      {stravaNotice ? (
        <InlineAlert tone={stravaNotice.tone}>{stravaNotice.message}</InlineAlert>
      ) : null}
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
      {corosNotice ? (
        <InlineAlert tone={corosNotice.tone}>{corosNotice.message}</InlineAlert>
      ) : null}
      {wahooNotice ? (
        <InlineAlert tone={wahooNotice.tone}>{wahooNotice.message}</InlineAlert>
      ) : null}
      {WEARABLE_PROVIDER_IDS.map((provider) => {
        const notice = wearableNotices[provider];
        return notice ? (
          <InlineAlert key={provider} tone={notice.tone}>
            {notice.message}
          </InlineAlert>
        ) : null;
      })}
      {fitbitNotice ? (
        <InlineAlert tone={fitbitNotice.tone}>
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
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </a>
            </span>
          ) : null}
        </InlineAlert>
      ) : null}
    </>
  );

  function renderSection(id: SectionId): ReactNode {
    switch (id) {
      case "account":
        return (
          <>
            <SettingsGroup
              title="Profile"
            >
              <ProfileIconSettings
                name={athlete?.name}
                seed={account?.publicId ?? athlete?.name}
              />
            </SettingsGroup>

            <PeerComparisonSettings
              disabled={readOnly}
              accountReady={Boolean(account)}
            />

            {account ? (
              <SettingsAccountSection account={account} showWelcome={welcome} />
            ) : null}

            <SettingsGroup title="Sign out">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
                <p className="max-w-md text-sm leading-relaxed text-muted">
                  Clears your data from this device.
                </p>
                <SignOutButton size="sm" variant="outline" />
              </div>
            </SettingsGroup>

            <SettingsGroup title="Reset settings">
              <ResetSettingsControl />
            </SettingsGroup>
          </>
        );

      case "billing":
        return <BillingSettings account={account} readOnly={readOnly} />;

      case "connections":
        return (
          <>
            {notices}
            {CONNECTION_GROUPS.map((group, groupIndex) => (
            <SettingsGroup
              key={group.title}
              title={group.title}
              headingId={groupIndex === 0 ? "connections-heading" : undefined}
            >
              <ul className="divide-y divide-outline">
                {CONNECTIONS.filter((connection) =>
                  group.ids.includes(connection.id),
                ).map((connection) => {
                  const open = openConnection === connection.id;
                  const Icon = connection.icon;
                  return (
                    <li key={connection.id}>
                      <button
                        id={`connection-trigger-${connection.id}`}
                        type="button"
                        aria-expanded={open}
                        aria-controls={`connection-panel-${connection.id}`}
                        onClick={() => toggleConnection(connection.id)}
                        className={cn(
                          "group flex w-full items-center gap-3 px-5 py-3.5 text-left transition-colors duration-150 hover:bg-surface-muted/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring sm:px-6",
                          open && "bg-surface-muted/40",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "grid size-9 shrink-0 place-items-center rounded-lg",
                            connection.iconClass,
                          )}
                        >
                          <Icon className="size-4" strokeWidth={1.85} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="text-sm font-medium text-on-surface">
                              {connection.name}
                            </span>
                            <ProviderStatusPill
                              connected={providers[connection.id]}
                            />
                            {connection.id === "ai" && aiSource === "server" ? (
                              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[0.68rem] font-medium text-muted">
                                Set by server
                              </span>
                            ) : null}
                            {isWearableComingSoon(connection.id) ? (
                              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[0.68rem] font-medium text-muted">
                                Coming soon
                              </span>
                            ) : null}
                          </span>
                          <span className="mt-0.5 block text-sm text-muted">
                            {connection.summary}
                          </span>
                        </span>
                        <ChevronDown
                          aria-hidden="true"
                          className={cn(
                            "size-4 shrink-0 text-muted transition-transform duration-200 group-hover:text-on-surface",
                            open && "rotate-180 text-on-surface",
                          )}
                          strokeWidth={1.85}
                        />
                      </button>

                      {open ? (
                        <div
                          id={`connection-panel-${connection.id}`}
                          role="region"
                          aria-labelledby={`connection-trigger-${connection.id}`}
                          className="border-t border-outline bg-surface-muted/35 px-5 py-4 sm:px-6 sm:py-5"
                        >
                          {renderConnectionBody(connection.id)}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </SettingsGroup>
            ))}

            {account ? (
              <SettingsGroup title="Key storage">
                <div className="px-5 py-4 sm:px-6">
                  <ConnectionKeySettings
                    storage={keyStorage}
                    hasKeys={hasSavedKeys}
                  />
                </div>
              </SettingsGroup>
            ) : null}

            {providers.intervals ? (
              <SettingsGroup
                title="Add activity"
                description="Upload a FIT, TCX, GPX, or ZIP file, or add one by hand."
              >
                <div className="px-5 py-4 sm:px-6">
                  <Link
                    href="/calendar?upload=1"
                    className={buttonClassName({ variant: "outline", size: "sm" })}
                  >
                    Upload or add activity
                  </Link>
                </div>
              </SettingsGroup>
            ) : null}

            <SettingsGroup title="Coming soon">
              <div className="px-5 py-5 sm:px-6">
                <ComingSoonSources
                  id="settings-coming-soon"
                  listClassName="lg:grid-cols-2"
                />
              </div>
            </SettingsGroup>
          </>
        );

      case "api":
        return <ApiSettings account={account} readOnly={readOnly} />;

      case "notifications":
        return <NotificationSettings />;

      case "appearance":
        return (
          <SettingsGroup
            title="Display"
          >
            <div className="divide-y divide-outline">
              <SettingRow
                labelId="units-label"
                title="Units"
                description="Distance, pace, and weight."
                control={
                  <div className="flex flex-col items-start gap-1.5 sm:items-end">
                    <SegmentedControl
                      name="units"
                      labelledBy="units-label"
                      value={unitSystem}
                      options={UNIT_OPTIONS}
                      onChange={(value) => setPreference({ units: value })}
                    />
                    {preferences.units !== null ? (
                      <button
                        type="button"
                        onClick={() => setPreference({ units: null })}
                        className="rounded-md text-xs font-medium text-secondary underline-offset-4 transition-colors duration-150 hover:text-on-surface hover:underline"
                      >
                        Use profile default
                      </button>
                    ) : (
                      <span className="text-xs text-muted">Profile default</span>
                    )}
                  </div>
                }
              />
              <SettingRow
                labelId="theme-label"
                title="Theme"
                description="System follows your device."
                control={
                  <SegmentedControl
                    name="theme"
                    labelledBy="theme-label"
                    value={preferences.theme}
                    options={THEME_OPTIONS}
                    onChange={(value) => setPreference({ theme: value })}
                  />
                }
              />
              <SettingRow
                labelId="accent-label"
                title="Accent"
                description="Buttons and highlights."
                control={
                  <AccentPicker
                    name="accent"
                    labelledBy="accent-label"
                    value={preferences.accent}
                    onChange={(value) => setPreference({ accent: value })}
                  />
                }
              />
              <SettingRow
                labelId="background-label"
                title="Background"
                description="Page tint."
                control={
                  <BackgroundPicker
                    name="background"
                    labelledBy="background-label"
                    value={preferences.background}
                    onChange={(value) => setPreference({ background: value })}
                  />
                }
              />
            </div>
          </SettingsGroup>
        );

      case "calendar":
        return (
          <>
            <SettingsGroup
              title="Layout"
            >
              <div className="divide-y divide-outline">
                <SettingRow
                  labelId="week-start-label"
                  title="Week starts on"
                  description="First column of the week."
                  control={
                    <SegmentedControl
                      name="firstDayOfWeek"
                      labelledBy="week-start-label"
                      value={preferences.firstDayOfWeek === 1 ? "1" : "0"}
                      options={WEEK_START_OPTIONS}
                      onChange={(value) =>
                        setPreference({ firstDayOfWeek: value === "1" ? 1 : 0 })
                      }
                    />
                  }
                />
                <SettingRow
                  labelId="calendar-view-label"
                  title="Default view"
                  description="Opens first."
                  control={
                    <SegmentedControl
                      name="defaultCalendarView"
                      labelledBy="calendar-view-label"
                      value={preferences.defaultCalendarView}
                      options={VIEW_OPTIONS}
                      onChange={(value) =>
                        setPreference({ defaultCalendarView: value })
                      }
                    />
                  }
                />
              </div>
            </SettingsGroup>

            <SettingsGroup
              title="Show on calendar"
            >
              <div className="divide-y divide-outline">
                <SettingRow
                  labelId="calendar-activities-label"
                  title="Completed activities"
                  description="Finished sessions."
                  control={
                    <ToggleSwitch
                      labelledBy="calendar-activities-label"
                      checked={preferences.calendarShowActivities}
                      onChange={(value) =>
                        setPreference({ calendarShowActivities: value })
                      }
                    />
                  }
                />
                <SettingRow
                  labelId="calendar-planned-label"
                  title="Planned events"
                  description="Workouts, races, and events."
                  control={
                    <ToggleSwitch
                      labelledBy="calendar-planned-label"
                      checked={preferences.calendarShowPlanned}
                      onChange={(value) =>
                        setPreference({ calendarShowPlanned: value })
                      }
                    />
                  }
                />
                <SettingRow
                  labelId="calendar-notes-label"
                  title="Notes"
                  description="Notes and reminders."
                  control={
                    <ToggleSwitch
                      labelledBy="calendar-notes-label"
                      checked={preferences.calendarShowNotes}
                      onChange={(value) =>
                        setPreference({ calendarShowNotes: value })
                      }
                    />
                  }
                />
                <SettingRow
                  labelId="calendar-metrics-label"
                  title="Daily metrics"
                  description="Sleep, HRV, resting HR, and steps."
                  control={
                    <ToggleSwitch
                      labelledBy="calendar-metrics-label"
                      checked={preferences.calendarShowMetrics}
                      onChange={(value) =>
                        setPreference({ calendarShowMetrics: value })
                      }
                    />
                  }
                />
                <SettingRow
                  labelId="calendar-large-days-label"
                  title="Larger day cards"
                  description="Taller days that fit more sessions."
                  control={
                    <ToggleSwitch
                      labelledBy="calendar-large-days-label"
                      checked={preferences.calendarLargeDayCards}
                      onChange={(value) =>
                        setPreference({ calendarLargeDayCards: value })
                      }
                    />
                  }
                />
                <SettingRow
                  labelId="calendar-large-activities-label"
                  title="Larger activity cards"
                  description="Bigger cards with more stats."
                  control={
                    <ToggleSwitch
                      labelledBy="calendar-large-activities-label"
                      checked={preferences.calendarLargeActivityCards}
                      onChange={(value) =>
                        setPreference({ calendarLargeActivityCards: value })
                      }
                    />
                  }
                />
                <SettingRow
                  labelId="calendar-compliance-label"
                  title="Actual vs planned"
                  description="Percentage of the plan you did."
                  control={
                    <ToggleSwitch
                      labelledBy="calendar-compliance-label"
                      checked={preferences.calendarShowCompliancePercent}
                      onChange={(value) =>
                        setPreference({ calendarShowCompliancePercent: value })
                      }
                    />
                  }
                />
                <SettingRow
                  labelId="calendar-inverted-label"
                  title="Invert calendar"
                  description="Days run right to left. Agenda shows newest first."
                  control={
                    <ToggleSwitch
                      labelledBy="calendar-inverted-label"
                      checked={preferences.calendarInverted}
                      onChange={(value) =>
                        setPreference({ calendarInverted: value })
                      }
                    />
                  }
                />
              </div>
            </SettingsGroup>

            <ImportCalendarSettings />
          </>
        );

      case "progress":
        return (
          <>
            <SettingsGroup
              title="Progress"
            >
              <div className="divide-y divide-outline">
                <SettingRow
                  labelId="progress-enabled-label"
                  title="Progress & achievements"
                  description="XP, badges, and quests. History is kept when off."
                  control={
                    <ToggleSwitch
                      labelledBy="progress-enabled-label"
                      checked={preferences.progressEnabled}
                      onChange={(value) =>
                        setPreference({ progressEnabled: value })
                      }
                    />
                  }
                />
                <SettingRow
                  labelId="progress-inline-label"
                  title="Weekly score on calendar"
                  description="A small score in the calendar toolbar."
                  control={
                    <ToggleSwitch
                      labelledBy="progress-inline-label"
                      checked={preferences.progressInlineBadges}
                      disabled={!preferences.progressEnabled}
                      onChange={(value) =>
                        setPreference({ progressInlineBadges: value })
                      }
                    />
                  }
                />
                <SettingRow
                  labelId="streak-enabled-label"
                  title="Activity streak"
                  description="Streak card and number on your profile."
                  control={
                    <ToggleSwitch
                      labelledBy="streak-enabled-label"
                      checked={preferences.streakEnabled}
                      disabled={!preferences.progressEnabled}
                      onChange={(value) =>
                        setPreference({ streakEnabled: value })
                      }
                    />
                  }
                />
              </div>
            </SettingsGroup>
          </>
        );

      case "sidebar":
        return (
          <>
            <SettingsGroup
              title="Pages"
              description="Order and show pages in the sidebar and mobile menu."
            >
              <div className="divide-y divide-outline">
                {preferences.hiddenNavItems.length > 0 || navOrderCustomized ? (
                  <div className="flex items-center justify-end gap-4 px-5 py-2 sm:px-6">
                    {navOrderCustomized ? (
                      <button
                        type="button"
                        onClick={() => setPreference({ navOrder: [] })}
                        className="rounded-md text-xs font-medium text-secondary underline-offset-4 transition-colors duration-150 hover:text-on-surface hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        Reset order
                      </button>
                    ) : null}
                    {preferences.hiddenNavItems.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setPreference({ hiddenNavItems: [] })}
                        className="rounded-md text-xs font-medium text-secondary underline-offset-4 transition-colors duration-150 hover:text-on-surface hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        Show all
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {orderedNavItems.map((item, index) => {
                  const unavailable = getNavUnavailableReason(
                    item.id,
                    providers,
                    preferences,
                    hasAccount,
                  );
                  return (
                    <SettingRow
                      key={item.id}
                      labelId={`nav-${item.id}-label`}
                      title={item.label}
                      description={unavailable ?? item.description}
                      control={
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => moveNavItemOrder(item.id, -1)}
                            disabled={index === 0}
                            aria-label={`Move ${item.label} up`}
                            title="Move up"
                            className="grid size-8 shrink-0 place-items-center rounded-lg border border-outline text-muted transition-colors duration-150 hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40"
                          >
                            <ArrowUp
                              aria-hidden="true"
                              className="size-4"
                              strokeWidth={1.9}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveNavItemOrder(item.id, 1)}
                            disabled={index === orderedNavItems.length - 1}
                            aria-label={`Move ${item.label} down`}
                            title="Move down"
                            className="grid size-8 shrink-0 place-items-center rounded-lg border border-outline text-muted transition-colors duration-150 hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40"
                          >
                            <ArrowDown
                              aria-hidden="true"
                              className="size-4"
                              strokeWidth={1.9}
                            />
                          </button>
                          <ToggleSwitch
                            labelledBy={`nav-${item.id}-label`}
                            checked={!preferences.hiddenNavItems.includes(item.id)}
                            disabled={unavailable !== null}
                            onChange={(value) => setNavItemVisible(item.id, value)}
                          />
                        </div>
                      }
                    />
                  );
                })}
              </div>
            </SettingsGroup>
          </>
        );

      case "gear":
        return <GearSettingsSection readOnly={readOnly} />;

      case "zones":
        return <HrZonesSettings enabled={providers.intervals || providers.garmin} />;

      case "offline":
        return (
          <>
            <SettingsGroup
              title="Activity visibility"
            >
              <SettingRow
                labelId="default-activity-visibility-label"
                title="New activities"
                description="Who can see them. Change any activity on its page."
                control={
                  <SegmentedControl<ActivityVisibility>
                    name="defaultActivityVisibility"
                    labelledBy="default-activity-visibility-label"
                    value={preferences.defaultActivityVisibility}
                    options={ACTIVITY_VISIBILITY_OPTIONS}
                    onChange={(value) =>
                      setPreference({ defaultActivityVisibility: value })
                    }
                  />
                }
              />
            </SettingsGroup>

            <SettingsGroup
              title="Offline"
            >
              <SettingRow
                labelId="offline-snapshot-label"
                title="Offline snapshot"
                description="Keep a read-only copy of your calendar and fitness on this device."
                control={
                  <ToggleSwitch
                    labelledBy="offline-snapshot-label"
                    checked={preferences.offlineSnapshot}
                    onChange={(value) => setPreference({ offlineSnapshot: value })}
                  />
                }
              />
            </SettingsGroup>

            <SettingsGroup title="Privacy">
              <p className="px-5 py-4 text-sm leading-relaxed text-muted sm:px-6">
                Settings and progress sync to your account.{" "}
                <Link
                  href="/privacy"
                  className="font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
                >
                  Privacy policy
                </Link>
              </p>
            </SettingsGroup>
          </>
        );

      case "lab":
        return (
          <>
            <SettingsGroup title="Experimental tools">
              <SettingRow
                labelId="lab-features-label"
                title="Enable Lab features"
                description="Early tools. They may change or break."
                control={
                  <ToggleSwitch
                    labelledBy="lab-features-label"
                    checked={preferences.betaFeatures}
                    onChange={(value) => setPreference({ betaFeatures: value })}
                  />
                }
              />
              <ul className="space-y-2 border-t border-outline px-5 py-4 text-sm leading-relaxed text-muted sm:px-6">
                <li>
                  <span className="font-medium text-on-surface">Stream zones.</span>{" "}
                  Custom zones for any stream.
                </li>
                <li>
                  <span className="font-medium text-on-surface">CSV stream data.</span>{" "}
                  Edit activity streams as CSV.
                </li>
                <li>
                  <span className="font-medium text-on-surface">Custom activity panels.</span>{" "}
                  Your own panels on activity pages.
                </li>
                <li>
                  <span className="font-medium text-on-surface">Route rules.</span>{" "}
                  Flag and rename repeat routes.
                </li>
              </ul>
            </SettingsGroup>
          </>
        );

      case "help":
        return <AppSupportSettings readOnly={readOnly} />;

      case "about":
        return (
          <SettingsGroup title="Source code" headingId="source-code-heading">
            <div className="px-5 py-4 sm:flex sm:items-center sm:justify-between sm:gap-6 sm:px-6">
              <p className="max-w-xl text-sm leading-relaxed text-muted">
                zone2.fyi is open source.
              </p>
              <a
                href={SOURCE_CODE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClassName({
                  variant: "outline",
                  className: "mt-3.5 w-fit shrink-0 sm:mt-0",
                })}
              >
                <Code2 aria-hidden="true" className="size-4" strokeWidth={1.75} />
                View source code
                <ExternalLink
                  aria-hidden="true"
                  className="size-3.5"
                  strokeWidth={1.75}
                />
              </a>
            </div>
          </SettingsGroup>
        );
    }
  }

  const activeEntry = ALL_NAV.find((entry) => entry.id === section) ?? ALL_NAV[0]!;
  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((entry) => matchesQuery(entry, query)),
  })).filter((group) => group.items.length > 0);
  return (
    <div className="relative flex h-full min-h-0 w-full flex-col bg-surface text-on-surface md:flex-row">
      {modal ? (
        <button
          type="button"
          onClick={modal.close}
          aria-label="Close settings"
          className="absolute right-4 top-4 z-10 grid size-10 place-items-center rounded-full border border-outline bg-surface text-on-surface transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:right-5 md:top-5"
        >
          <X aria-hidden="true" className="size-4.5" strokeWidth={1.9} />
        </button>
      ) : null}

      <aside className="flex shrink-0 flex-col border-b border-outline md:w-64 md:border-b-0 md:border-r lg:w-72">
        <div className="px-4 pb-3 pt-4 md:px-4 md:pt-5">
          <p
            id="settings-dialog-title"
            className="mb-3 pr-14 text-lg font-semibold text-on-surface md:sr-only"
          >
            Settings
          </p>
          <label className="relative block">
            <span className="sr-only">Search settings</span>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted"
              strokeWidth={1.85}
            />
            <input
              type="search"
              value={query}
              onChange={(event) => handleSearch(event.target.value)}
              placeholder="Search settings"
              className="h-11 w-full rounded-xl border border-outline bg-surface pl-10 pr-3 text-sm text-on-surface placeholder:text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          </label>
        </div>

        <nav
          aria-label="Settings sections"
          className="flex gap-1 overflow-x-auto px-3 pb-3 md:block md:flex-1 md:space-y-5 md:overflow-y-auto md:pb-5"
        >
          {visibleGroups.length === 0 ? (
            <p className="px-2 py-2 text-sm text-muted">
              No settings match &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : null}
          {visibleGroups.map((group) => (
            <div key={group.label} className="flex gap-1 md:block">
              <p className="hidden px-3 pb-1.5 pt-1 text-xs font-medium text-muted md:block">
                {group.label}
              </p>
              <ul className="flex gap-1 md:block md:space-y-0.5">
                {group.items.map((entry) => {
                  const Icon = entry.icon;
                  const active = entry.id === section;
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => selectSection(entry.id)}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex h-10 w-full items-center gap-3 whitespace-nowrap rounded-xl px-3 text-left text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                          active
                            ? "bg-surface-strong text-on-surface"
                            : "text-on-surface/80 hover:bg-surface-muted hover:text-on-surface",
                        )}
                      >
                        <Icon
                          aria-hidden="true"
                          className={cn(
                            "size-4 shrink-0",
                            active ? "text-on-surface" : "text-muted",
                          )}
                          strokeWidth={1.85}
                        />
                        {entry.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="hidden border-t border-outline px-3 py-3 md:block">
          <a
            href={INSTAGRAM_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-3 text-[0.8125rem] font-medium text-on-surface/80 transition-colors duration-150 hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
          >
            <InstagramLogo className="size-3.5 shrink-0 text-muted" />
            Follow on Instagram
            <ExternalLink
              aria-hidden="true"
              className="ml-auto size-3 shrink-0 text-muted"
              strokeWidth={1.75}
            />
          </a>
          <div className="pt-1">
            <TrustpilotWidget />
          </div>
        </div>
      </aside>

      <div
        ref={contentRef}
        className="min-h-0 min-w-0 flex-1 md:overflow-y-auto"
      >
        <div className="mx-auto max-w-3xl px-4 pb-10 pt-6 sm:px-6 md:px-10 md:pt-9">
          <h2 className="mb-7 pr-14 text-2xl font-semibold tracking-tight text-on-surface">
            {activeEntry.label}
          </h2>
          <div key={section} className="space-y-8">
            {renderSection(section)}
          </div>
          <div className="mt-8 border-t border-outline pt-5 md:hidden">
            <a
              href={INSTAGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-lg text-[0.8125rem] font-medium text-on-surface underline decoration-outline-strong underline-offset-4 transition-colors duration-150 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <InstagramLogo className="size-3.5 shrink-0 text-muted" />
              Follow on Instagram
              <ExternalLink
                aria-hidden="true"
                className="size-3 shrink-0 text-muted"
                strokeWidth={1.75}
              />
            </a>
            <div className="mt-1.5 max-w-[240px]">
              <TrustpilotWidget />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
