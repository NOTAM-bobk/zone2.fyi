import type { DateKey } from "@/lib/date-keys";
import type { EventWriteInput } from "@/lib/planning";

/**
 * Shared, client-safe types for coaching. Server routes rebuild every stored
 * row into these shapes before it reaches the browser. Internal account IDs
 * and emails never leave the server.
 */

export type CoachAthleteStatus = "pending" | "accepted";

export type CoachAthlete = {
  /** Link id used to remove the athlete. */
  id: string;
  publicId: string;
  name: string;
  status: CoachAthleteStatus;
  createdAt: string;
  acceptedAt: string | null;
};

export type IncomingCoachRequest = {
  /** Link id used to accept or decline the request. */
  id: string;
  coachPublicId: string;
  coachName: string;
  createdAt: string;
};

export type AcceptedCoach = {
  id: string;
  coachPublicId: string;
  coachName: string;
  acceptedAt: string | null;
};

export type CoachOverview = {
  source: "coach";
  configured: boolean;
  athletes: CoachAthlete[];
  incomingRequests: IncomingCoachRequest[];
  coaches: AcceptedCoach[];
};

export type CoachPlannedEvent = {
  id: string;
  event: EventWriteInput;
  createdAt: string;
  updatedAt: string;
};

/** One planned activity on a coach calendar, with the athlete it belongs to. */
export type CoachCalendarEvent = CoachPlannedEvent & {
  athlete: { publicId: string; name: string };
};

/** Athlete that can receive a planned activity from a coach. */
export type CoachAthleteOption = { publicId: string; name: string };

/**
 * One completed activity an accepted athlete shared with their coach. Only
 * the summary is shared: no streams, notes, or provider keys.
 */
export type CoachCalendarActivity = {
  /** Stable list key: athlete public ID plus activity ID. */
  id: string;
  activityId: string;
  name: string;
  type: string | null;
  /** Athlete local start time, e.g. 2026-12-23T07:00:00. */
  startDateLocal: string;
  /** Local calendar day of the activity. */
  day: DateKey;
  distanceMeters: number | null;
  movingTimeSeconds: number | null;
  averageHeartRate: number | null;
  trainingLoad: number | null;
  athlete: CoachAthleteOption;
};

/** Activity note an athlete chose to share with their coach. */
export type CoachSharedActivityNote = {
  activityId: string;
  activityName: string;
  activityDate: string;
  note: string;
  updatedAt: string;
  /** This coach's note on the same activity, when one exists. */
  coachNote?: string | null;
  coachNoteUpdatedAt?: string | null;
};

/* -------------------------------------------------------------------------- */
/* Groups and bulk athlete settings                                           */
/* -------------------------------------------------------------------------- */

export type CoachGroupSettingsView = {
  autoAssignCoach: boolean;
  shareActivities: boolean;
  allowDirectMessages: boolean;
  requireAthleteApproval: boolean;
};

export type CoachGroupLinkStatus = "none" | "pending" | "accepted";

export type CoachGroupMember = {
  publicId: string;
  name: string;
  addedAt: string;
  /** Status of the link between the group's default coach and this athlete. */
  coachLinkStatus: CoachGroupLinkStatus;
};

export type CoachGroup = {
  id: string;
  name: string;
  defaultCoach: { publicId: string; name: string } | null;
  settings: CoachGroupSettingsView;
  members: CoachGroupMember[];
  createdAt: string;
  updatedAt: string;
};

export type CoachGroupsResponse = {
  ok: true;
  configured: boolean;
  groups: CoachGroup[];
};

export type CoachCustomField = { key: string; value: string };

export type CoachAthleteZonesView = {
  ftpWatts?: number | null;
  maxHeartRate?: number | null;
  restingHeartRate?: number | null;
  lthr?: number | null;
  thresholdPaceMps?: number | null;
};

export type CoachAthleteFeaturesView = {
  directMessages?: boolean;
  activityNotes?: boolean;
  calendarPlanning?: boolean;
  planSharing?: boolean;
  groupChat?: boolean;
};

export type CoachAthleteSettingsView = {
  customFields: CoachCustomField[];
  zones: CoachAthleteZonesView;
  features: CoachAthleteFeaturesView;
  updatedAt: string | null;
};

export type CoachAthleteSettingsResponse = {
  ok: true;
  configured: boolean;
  settings: Record<string, CoachAthleteSettingsView>;
};
