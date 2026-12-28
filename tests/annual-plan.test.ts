import { describe, expect, it } from "vitest";
import {
  ANNUAL_PLAN_STORAGE_KEY,
  annualPlanToCalendarWeeks,
  applyAnnualPlanMoves,
  buildAnnualPlan,
  createGoalEvent,
  defaultAnnualPlanInput,
  estimateEventDurationMinutes,
  estimateEventLoad,
  formatAnnualEventTime,
  parseAnnualEventTime,
  parseAnnualPlanDraft,
  serializeAnnualPlanDraft,
  undoAnnualPlanMove,
  validateAnnualPlanInput,
  type AnnualGoalEvent,
  type AnnualPlan,
  type AnnualPlanInput,
} from "@/lib/annual-plan";
import { planSessionToEventInput } from "@/lib/plan-templates";

function event(
  id: string,
  date: string,
  overrides: Partial<AnnualGoalEvent> = {},
): AnnualGoalEvent {
  return {
    id,
    name: `Event ${id}`,
    date,
    priority: "A",
    sport: "run",
    distanceMeters: 42_195,
    targetTimeSeconds: 3 * 3_600 + 45 * 60,
    targetLoad: null,
    ...overrides,
  };
}

function baseInput(overrides: Partial<AnnualPlanInput> = {}): AnnualPlanInput {
  return {
    seasonStart: "2026-01-05",
    events: [event("a", "2026-04-26")],
    level: "intermediate",
    weeklyHours: 7,
    trainingDays: [1, 3, 5, 6],
    longDay: 6,
    ...overrides,
  };
}

function build(input: AnnualPlanInput): AnnualPlan {
  const result = buildAnnualPlan(input);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.plan;
}

describe("annual plan time parsing", () => {
  it("parses hours:minutes and hours:minutes:seconds", () => {
    expect(parseAnnualEventTime("")).toEqual({ ok: true, seconds: null });
    expect(parseAnnualEventTime("3:45")).toEqual({
      ok: true,
      seconds: 3 * 3_600 + 45 * 60,
    });
    expect(parseAnnualEventTime("0:42:30")).toEqual({ ok: true, seconds: 2_550 });
  });

  it("rejects malformed or unrealistic times", () => {
    expect(parseAnnualEventTime("45").ok).toBe(false);
    expect(parseAnnualEventTime("3:75").ok).toBe(false);
    expect(parseAnnualEventTime("100:00").ok).toBe(false);
    expect(parseAnnualEventTime("abc").ok).toBe(false);
  });

  it("formats goal times", () => {
    expect(formatAnnualEventTime(3 * 3_600 + 45 * 60)).toBe("3:45");
    expect(formatAnnualEventTime(2_550)).toBe("0:42:30");
    expect(formatAnnualEventTime(null)).toBe("");
  });
});

describe("annual plan validation", () => {
  it("reports missing events, bad dates, and bad training days", () => {
    const errors = validateAnnualPlanInput({
      seasonStart: "2026-01-05",
      events: [],
      level: "intermediate",
      weeklyHours: 0,
      trainingDays: [1, 1],
      longDay: 9,
    });
    expect(errors.events).toBe("Add at least one goal event.");
    expect(errors.weeklyHours).toBeTruthy();
    expect(errors.trainingDays).toBe("Choose at least 3 training days.");
    expect(errors.longDay).toBeTruthy();
  });

  it("rejects events before the season start", () => {
    const result = buildAnnualPlan(
      baseInput({ events: [event("a", "2026-01-01")] }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.events).toContain("on or after the season start");
    }
  });

  it("rejects a season longer than 53 weeks", () => {
    const result = buildAnnualPlan(
      baseInput({ events: [event("a", "2027-03-01", { name: "Too far" })] }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.events).toContain("53 weeks");
  });
});

describe("annual plan generation", () => {
  it("builds a single-event marathon season with race and taper weeks", () => {
    const plan = build(baseInput());
    expect(plan.weeks).toHaveLength(16);
    expect(plan.seasonStart).toBe("2026-01-05");
    expect(plan.endWeek).toBe("2026-04-20");

    const lastWeek = plan.weeks[plan.weeks.length - 1]!;
    expect(lastWeek.phase).toBe("race");
    const raceSession = lastWeek.sessions.find((session) => session.type === "race");
    expect(raceSession).toBeDefined();
    expect(raceSession!.date).toBe("2026-04-26");
    expect(raceSession!.durationMinutes).toBe(225);
    expect(raceSession!.distanceMeters).toBe(42_195);
    expect(raceSession!.sport).toBe("run");
    expect(raceSession!.eventId).toBe("a");

    // Three taper weeks before the race week, getting lighter.
    const taperWeeks = plan.weeks.filter((week) => week.phase === "taper");
    expect(taperWeeks).toHaveLength(3);
    expect(plan.weeks.slice(12, 15).map((week) => week.phase)).toEqual([
      "taper",
      "taper",
      "taper",
    ]);
    expect(plan.weeks[11]!.phase).toBe("recovery");

    expect(taperWeeks[0]!.targetTimeMinutes).toBeGreaterThan(
      taperWeeks[1]!.targetTimeMinutes,
    );
    expect(taperWeeks[1]!.targetTimeMinutes).toBeGreaterThan(
      taperWeeks[2]!.targetTimeMinutes,
    );
    // Recovery week is lighter than a normal build week.
    const recovery = plan.weeks[11]!;
    expect(recovery.isRecovery).toBe(true);
    expect(recovery.targetTimeMinutes).toBeLessThan(
      plan.weeks[10]!.targetTimeMinutes,
    );

    // Weekly targets always equal the sum of the week's sessions.
    for (const week of plan.weeks) {
      expect(week.targetTimeMinutes).toBe(
        week.sessions.reduce((sum, s) => sum + s.durationMinutes, 0),
      );
      expect(week.targetLoad).toBe(
        week.sessions.reduce((sum, s) => sum + s.load, 0),
      );
    }

    // Non-race weeks only train on the chosen days.
    const trainingWeekdays = new Set([1, 3, 5, 6]);
    for (const week of plan.weeks.slice(0, 12)) {
      for (const session of week.sessions) {
        const weekday = new Date(`${session.date}T00:00:00Z`).getUTCDay();
        expect(trainingWeekdays.has(weekday)).toBe(true);
      }
    }

    expect(plan.summary.totalWeeks).toBe(16);
    expect(plan.summary.sessionCount).toBe(
      plan.weeks.reduce((sum, week) => sum + week.sessions.length, 0),
    );
    expect(plan.summary.totalLoad).toBeGreaterThan(0);
    expect(plan.summary.bySport.run.sessions).toBeGreaterThan(0);
    expect(plan.summary.bySport.strength.sessions).toBeGreaterThan(0);
    expect(plan.title).toContain("annual plan");
  });

  it("is deterministic and does not mutate its input", () => {
    const input = baseInput();
    const snapshot = JSON.stringify(input);
    const first = build(input);
    const second = build(input);
    expect(second).toEqual(first);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it("supports multiple sports: triathlon A goal, cycling B goal, run C tune-up", () => {
    const input = baseInput({
      seasonStart: "2026-01-05",
      weeklyHours: 9,
      trainingDays: [1, 2, 3, 4, 5, 6],
      events: [
        event("c-run", "2026-02-15", {
          name: "Winter 10K",
          priority: "C",
          sport: "run",
          distanceMeters: 10_000,
          targetTimeSeconds: 45 * 60,
        }),
        event("b-ride", "2026-04-12", {
          name: "Spring Gran Fondo",
          priority: "B",
          sport: "ride",
          distanceMeters: 120_000,
          targetTimeSeconds: 4 * 3_600,
        }),
        event("a-tri", "2026-06-21", {
          name: "Summer 70.3",
          priority: "A",
          sport: "triathlon",
          distanceMeters: 113_000,
          targetTimeSeconds: 6 * 3_600,
        }),
      ],
    });
    const plan = build(input);

    // C race week keeps its training phase and includes the race session.
    const cWeek = plan.weeks.find((week) =>
      week.sessions.some((session) => session.eventId === "c-run"),
    )!;
    expect(cWeek.phase).not.toBe("race");
    expect(cWeek.sessions.some((session) => session.type === "race")).toBe(true);
    // The C race date is not training-day-labelled as an easy run.
    expect(
      cWeek.sessions.filter((session) => session.date === "2026-02-15"),
    ).toHaveLength(1);

    // B race: one-week taper, then race week.
    const bWeekIndex = plan.weeks.findIndex((week) =>
      week.eventIds.includes("b-ride"),
    );
    expect(bWeekIndex).toBeGreaterThan(0);
    expect(plan.weeks[bWeekIndex]!.phase).toBe("race");
    expect(plan.weeks[bWeekIndex - 1]!.phase).toBe("taper");
    const bRace = plan.weeks[bWeekIndex]!.sessions.find(
      (session) => session.eventId === "b-ride",
    )!;
    expect(bRace.sport).toBe("ride");
    expect(bRace.durationMinutes).toBe(240);

    // A race: three-week taper, race week, triathlon sessions beforehand.
    const aWeekIndex = plan.weeks.findIndex((week) =>
      week.eventIds.includes("a-tri"),
    );
    expect(plan.weeks[aWeekIndex]!.phase).toBe("race");
    expect(plan.weeks[aWeekIndex - 1]!.phase).toBe("taper");
    expect(plan.weeks[aWeekIndex - 2]!.phase).toBe("taper");
    expect(plan.weeks[aWeekIndex - 3]!.phase).toBe("taper");
    const aRace = plan.weeks[aWeekIndex]!.sessions.find(
      (session) => session.eventId === "a-tri",
    )!;
    expect(aRace.sport).toBe("triathlon");
    expect(aRace.durationMinutes).toBe(360);
    expect(aRace.distanceMeters).toBe(113_000);

    const triWeeks = plan.weeks.slice(bWeekIndex + 2, aWeekIndex - 3);
    expect(triWeeks.length).toBeGreaterThan(3);
    const sportsSeen = new Set<AnnualPlan["weeks"][number]["sessions"][number]["sport"]>();
    const typesSeen = new Set<AnnualPlan["weeks"][number]["sessions"][number]["type"]>();
    for (const week of triWeeks) {
      for (const session of week.sessions) {
        sportsSeen.add(session.sport);
        typesSeen.add(session.type);
      }
    }
    expect(sportsSeen.has("swim")).toBe(true);
    expect(sportsSeen.has("ride")).toBe(true);
    expect(sportsSeen.has("run")).toBe(true);
    expect(sportsSeen.has("strength")).toBe(true);
    expect(typesSeen.has("brick")).toBe(true);

    // Summary by sport adds up to the totals.
    const bySport = Object.values(plan.summary.bySport);
    expect(bySport.reduce((sum, bucket) => sum + bucket.sessions, 0)).toBe(
      plan.summary.sessionCount,
    );
    expect(
      bySport.reduce((sum, bucket) => sum + bucket.distanceMeters, 0),
    ).toBe(plan.summary.totalDistanceMeters);
    expect(bySport.reduce((sum, bucket) => sum + bucket.timeMinutes, 0)).toBe(
      plan.summary.totalTimeMinutes,
    );
  });

  it("plans a cycling season and a swim-only season in the right sport", () => {
    const ridePlan = build(
      baseInput({
        events: [
          event("ride", "2026-03-29", {
            name: "Spring century",
            sport: "ride",
            distanceMeters: 160_934,
            targetTimeSeconds: 6 * 3_600,
          }),
        ],
      }),
    );
    for (const week of ridePlan.weeks) {
      const main = week.sessions.filter((session) => session.sport !== "strength");
      expect(main.length).toBeGreaterThan(0);
      expect(main.every((session) => session.sport === "ride")).toBe(true);
    }

    const swimPlan = build(
      baseInput({
        events: [
          event("swim", "2026-03-01", {
            name: "Open water 5K",
            sport: "swim",
            distanceMeters: 5_000,
            targetTimeSeconds: 90 * 60,
          }),
        ],
      }),
    );
    const swimSessions = swimPlan.weeks
      .flatMap((week) => week.sessions)
      .filter((session) => session.sport === "swim");
    expect(swimSessions.length).toBeGreaterThan(10);
    expect(swimPlan.weeks.at(-1)!.sessions.some((s) => s.type === "race")).toBe(true);
  });

  it("includes activation sessions in race week before race day", () => {
    const plan = build(
      baseInput({
        events: [event("a", "2026-04-26", { priority: "B", name: "Half" })],
      }),
    );
    const raceWeek = plan.weeks.at(-1)!;
    const activations = raceWeek.sessions.filter(
      (session) => session.eventId === null,
    );
    expect(activations.length).toBeGreaterThanOrEqual(1);
    for (const session of activations) {
      expect(session.date < "2026-04-26").toBe(true);
      expect(session.durationMinutes).toBeLessThanOrEqual(20);
    }
  });

  it("adds a long session on the long day even when it is not a training day", () => {
    const plan = build(
      baseInput({ trainingDays: [1, 3, 5], longDay: 0 }),
    );
    const normalWeek = plan.weeks[2]!;
    const long = normalWeek.sessions.find((session) => session.type === "long");
    expect(long).toBeDefined();
    expect(new Date(`${long!.date}T00:00:00Z`).getUTCDay()).toBe(0);
  });
});

describe("annual plan moves", () => {
  const plan = build(baseInput());

  it("swaps sessions when moving onto an occupied day", () => {
    const week = plan.weeks[2]!;
    const source = week.sessions[0]!;
    const target = week.sessions.find(
      (session) => session.date !== source.date,
    )!;
    const moved = applyAnnualPlanMoves(plan, [
      { sessionId: source.id, date: target.date },
    ]);
    const movedSource = moved.weeks[2]!.sessions.find(
      (session) => session.id === source.id,
    )!;
    const movedTarget = moved.weeks[2]!.sessions.find(
      (session) => session.id === target.id,
    )!;
    expect(movedSource.date).toBe(target.date);
    expect(movedTarget.date).toBe(source.date);
    // Totals stay the same when sessions swap inside one week.
    expect(moved.weeks[2]!.targetLoad).toBe(week.targetLoad);
    expect(moved.weeks[2]!.targetTimeMinutes).toBe(week.targetTimeMinutes);
    // Original plan is untouched.
    expect(week.sessions.find((s) => s.id === source.id)!.date).toBe(source.date);
  });

  it("moves a session into a rest day and across weeks, updating targets", () => {
    const weekOne = plan.weeks[1]!;
    const session = weekOne.sessions.find(
      (item) => new Date(`${item.date}T00:00:00Z`).getUTCDay() === 1,
    )!;
    // Tuesday of the same week is a rest day.
    const tuesday = `${weekOne.startDate.slice(0, 8)}${String(
      Number(weekOne.startDate.slice(8, 10)) + 1,
    ).padStart(2, "0")}`;
    const moved = applyAnnualPlanMoves(plan, [
      { sessionId: session.id, date: tuesday },
    ]);
    const movedWeek = moved.weeks[1]!;
    expect(
      movedWeek.sessions.find((item) => item.id === session.id)!.date,
    ).toBe(tuesday);
    expect(movedWeek.targetTimeMinutes).toBe(weekOne.targetTimeMinutes);

    // Move the long run of week 2 into week 3's Monday (a training day with a session there): swaps across weeks.
    const sourceWeek = moved.weeks[2]!;
    const longSession = sourceWeek.sessions.find((s) => s.type === "long")!;
    const targetWeek = moved.weeks[3]!;
    const targetSession = targetWeek.sessions.find(
      (s) => new Date(`${s.date}T00:00:00Z`).getUTCDay() === 1,
    )!;
    const swapped = applyAnnualPlanMoves(moved, [
      { sessionId: longSession.id, date: targetSession.date },
    ]);
    expect(
      swapped.weeks[3]!.sessions.some((s) => s.id === longSession.id),
    ).toBe(true);
    expect(
      swapped.weeks[2]!.sessions.some((s) => s.id === targetSession.id),
    ).toBe(true);
    // Week totals still equal the sum of sessions after the cross-week swap.
    for (const week of swapped.weeks) {
      expect(week.targetTimeMinutes).toBe(
        week.sessions.reduce((sum, item) => sum + item.durationMinutes, 0),
      );
    }
    // Summary matches the moved sessions.
    expect(swapped.summary.totalTimeMinutes).toBe(plan.summary.totalTimeMinutes);
    expect(
      swapped.weeks.flatMap((w) => w.sessions).map((s) => s.id).sort(),
    ).toEqual(plan.weeks.flatMap((w) => w.sessions).map((s) => s.id).sort());
  });

  it("ignores moves outside the season and supports undo", () => {
    const session = plan.weeks[2]!.sessions[0]!;
    const ignored = applyAnnualPlanMoves(plan, [
      { sessionId: session.id, date: "2030-01-01" },
      { sessionId: "missing", date: "2026-02-02" },
    ]);
    expect(ignored.weeks).toEqual(plan.weeks);

    const moves = [
      { sessionId: session.id, date: "2026-01-20" },
      { sessionId: session.id, date: "2026-01-27" },
    ];
    expect(undoAnnualPlanMove(moves)).toEqual([moves[0]]);
    expect(undoAnnualPlanMove([])).toEqual([]);
  });

  it("replays the same move list to reproduce a board", () => {
    const session = plan.weeks[2]!.sessions[0]!;
    const moves = [{ sessionId: session.id, date: "2026-01-21" }];
    expect(applyAnnualPlanMoves(plan, moves)).toEqual(
      applyAnnualPlanMoves(plan, moves),
    );
  });
});

describe("annual plan drafts", () => {
  it("serializes and parses a draft", () => {
    const input = baseInput();
    const draft = {
      input,
      moves: [{ sessionId: "s:03:2026-01-19:run:1", date: "2026-01-20" }],
    };
    const raw = serializeAnnualPlanDraft(draft);
    expect(parseAnnualPlanDraft(raw)).toEqual(draft);
    expect(ANNUAL_PLAN_STORAGE_KEY).toBe("splitline:annual-plan:v1");
  });

  it("returns null for bad drafts", () => {
    expect(parseAnnualPlanDraft(null)).toBeNull();
    expect(parseAnnualPlanDraft("not json")).toBeNull();
    expect(parseAnnualPlanDraft(JSON.stringify({ input: { events: [] } }))).toBeNull();
  });

  it("defaults a sensible first season", () => {
    const defaults = defaultAnnualPlanInput("2026-01-08");
    expect(defaults.seasonStart).toBe("2026-01-05");
    expect(defaults.events).toHaveLength(1);
    expect(defaults.trainingDays.length).toBeGreaterThanOrEqual(3);
    expect(defaults.trainingDays).toContain(defaults.longDay);
    const result = buildAnnualPlan(defaults);
    expect(result.ok).toBe(true);
  });
});

describe("annual plan calendar conversion", () => {
  it("converts every session into a valid calendar event", () => {
    const plan = build(
      baseInput({
        events: [
          event("tri", "2026-05-17", {
            name: "Olympic tri",
            sport: "triathlon",
            distanceMeters: 51_500,
            targetTimeSeconds: 2 * 3_600 + 45 * 60,
          }),
        ],
        trainingDays: [1, 2, 4, 5, 6],
      }),
    );
    const weeks = annualPlanToCalendarWeeks(plan);
    expect(weeks).toHaveLength(plan.weeks.length);
    let converted = 0;
    for (const week of weeks) {
      for (const session of week.sessions) {
        const result = planSessionToEventInput(session);
        expect(result.ok, `${session.name}: ${result.ok ? "" : result.message}`).toBe(
          true,
        );
        if (result.ok) {
          expect(result.input.startDateLocal).toBe(session.date);
          expect(result.input.type).toBe(session.sport);
          expect(result.input.description!.length).toBeLessThanOrEqual(1_000);
        }
        converted += 1;
      }
    }
    expect(converted).toBe(plan.summary.sessionCount);
  });

  it("reflects moved sessions in the calendar weeks", () => {
    const plan = build(baseInput());
    const session = plan.weeks[3]!.sessions[0]!;
    const targetDate = "2026-02-03";
    const moved = applyAnnualPlanMoves(plan, [
      { sessionId: session.id, date: targetDate },
    ]);
    const weeks = annualPlanToCalendarWeeks(moved);
    const found = weeks
      .flatMap((week) => week.sessions)
      .find((item) => item.date === targetDate && (item.durationMinutes ?? 0) > 0);
    expect(found).toBeDefined();
  });
});

describe("event estimates", () => {
  it("uses target time when present and a sport speed otherwise", () => {
    expect(
      estimateEventDurationMinutes({
        sport: "run",
        distanceMeters: 21_097,
        targetTimeSeconds: null,
      }),
    ).toBe(121);
    expect(
      estimateEventDurationMinutes({
        sport: "ride",
        distanceMeters: 100_000,
        targetTimeSeconds: 3 * 3_600,
      }),
    ).toBe(180);
  });

  it("estimates race load and respects a given target", () => {
    const estimated = estimateEventLoad({
      sport: "run",
      distanceMeters: 42_195,
      targetTimeSeconds: 3 * 3_600,
      targetLoad: null,
    });
    expect(estimated).toBe(243);
    expect(
      estimateEventLoad({
        sport: "run",
        distanceMeters: 42_195,
        targetTimeSeconds: 3 * 3_600,
        targetLoad: 420,
      }),
    ).toBe(420);
  });

  it("creates goal events with sport-based default distances", () => {
    expect(createGoalEvent("e", "2026-05-01", "ride").distanceMeters).toBe(100_000);
    expect(createGoalEvent("e", "2026-05-01", "swim").distanceMeters).toBe(1_900);
    expect(createGoalEvent("e", "2026-05-01").name).toBe("");
  });
});
