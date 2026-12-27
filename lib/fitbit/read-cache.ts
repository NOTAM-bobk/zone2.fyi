/**
 * Short-lived, in-process day-window cache for Fitbit (Google Health) reads.
 *
 * The Fitness page asks for overlapping ranges (a training range and an
 * all-time range) and asks for the same workouts as both activities and
 * activity zones. Windows let those reads share one Google Health fetch per
 * day, and concurrent reads of the same window share one request.
 *
 * Like the other server read caches, each server instance keeps its own copy.
 * It is a speed layer only and never the source of truth.
 */
import { isValidDateKey } from "@/lib/date-keys";

const DAY_MS = 86_400_000;

export type FitbitDayRange = { from: string; to: string };

type Window<T> = {
  fromDay: number;
  toDay: number;
  expiresAt: number;
  items: T[];
};

type Pending<T> = {
  fromDay: number;
  toDay: number;
  promise: Promise<T[]>;
};

type UserWindows<T> = {
  windows: Window<T>[];
  pending: Map<string, Pending<T>>;
};

export type DayWindowCacheOptions<T> = {
  /** How long a fetched window stays fresh. */
  ttlMs: number;
  /** Local date key of an item, or null when the item has no date. */
  dateOf: (item: T) => string | null;
  /** Identity of an item, used to drop duplicates across windows. */
  keyOf: (item: T) => string;
  /** Sort order for collected results. */
  compare?: (a: T, b: T) => number;
  maxWindowsPerUser?: number;
  maxUsers?: number;
  now?: () => number;
};

function dayNumber(key: string): number | null {
  if (!isValidDateKey(key)) return null;
  const ms = Date.parse(`${key}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / DAY_MS) : null;
}

function dayKey(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Day-window cache keyed by user. See the file comment for the purpose. */
export class DayWindowCache<T> {
  private readonly users = new Map<string, UserWindows<T>>();
  private readonly ttlMs: number;
  private readonly dateOf: (item: T) => string | null;
  private readonly keyOf: (item: T) => string;
  private readonly compare?: (a: T, b: T) => number;
  private readonly maxWindowsPerUser: number;
  private readonly maxUsers: number;
  private readonly now: () => number;

  constructor(options: DayWindowCacheOptions<T>) {
    this.ttlMs = Math.max(1, options.ttlMs);
    this.dateOf = options.dateOf;
    this.keyOf = options.keyOf;
    this.compare = options.compare;
    this.maxWindowsPerUser = Math.max(1, options.maxWindowsPerUser ?? 6);
    this.maxUsers = Math.max(1, options.maxUsers ?? 200);
    this.now = options.now ?? Date.now;
  }

  clear(): void {
    this.users.clear();
  }

  /**
   * Return the items dated in [from, to]. Days that no live window covers are
   * read through `loader` in contiguous ranges, so an overlapping request only
   * fetches the days it does not have yet.
   */
  async load(
    userKey: string,
    from: string,
    to: string,
    loader: (range: FitbitDayRange) => Promise<T[]>,
    options: { bypass?: boolean } = {},
  ): Promise<T[]> {
    const fromDay = dayNumber(from);
    const toDay = dayNumber(to);
    if (fromDay === null || toDay === null || fromDay > toDay) return [];
    const user = this.getUser(userKey);
    this.prune(user);

    if (options.bypass) {
      await this.fetchWindow(user, fromDay, toDay, loader, true);
      return this.collect(user, fromDay, toDay);
    }

    const awaited = new Set<string>();
    for (let round = 0; round < 4; round += 1) {
      this.prune(user);
      const missing = this.missingRanges(user, fromDay, toDay);
      if (missing.length === 0) break;

      // A read of overlapping days is already in flight. Let it land first so
      // this request only fetches the days it still does not have, instead of
      // reading the shared days a second time.
      const waits: Promise<unknown>[] = [];
      for (const [key, pending] of user.pending) {
        if (awaited.has(key)) continue;
        if (pending.fromDay <= toDay && pending.toDay >= fromDay) {
          awaited.add(key);
          waits.push(pending.promise.then(() => undefined, () => undefined));
        }
      }
      if (waits.length > 0) {
        await Promise.all(waits);
        continue;
      }

      await Promise.all(
        missing.map((part) =>
          this.fetchWindow(user, part.fromDay, part.toDay, loader, false),
        ),
      );
      break;
    }
    return this.collect(user, fromDay, toDay);
  }

  private getUser(userKey: string): UserWindows<T> {
    const existing = this.users.get(userKey);
    if (existing) {
      // Move to the end so the least recently used user is evicted first.
      this.users.delete(userKey);
      this.users.set(userKey, existing);
      return existing;
    }
    const created: UserWindows<T> = { windows: [], pending: new Map() };
    this.users.set(userKey, created);
    while (this.users.size > this.maxUsers) {
      const oldest = this.users.keys().next().value;
      if (oldest === undefined || oldest === userKey) break;
      this.users.delete(oldest);
    }
    return created;
  }

  private prune(user: UserWindows<T>): void {
    const now = this.now();
    if (user.windows.some((window) => window.expiresAt <= now)) {
      user.windows = user.windows.filter((window) => window.expiresAt > now);
    }
  }

  private missingRanges(
    user: UserWindows<T>,
    fromDay: number,
    toDay: number,
  ): Array<{ fromDay: number; toDay: number }> {
    const missing: Array<{ fromDay: number; toDay: number }> = [];
    let start: number | null = null;
    for (let day = fromDay; day <= toDay; day += 1) {
      const covered = user.windows.some(
        (window) => window.fromDay <= day && window.toDay >= day,
      );
      if (!covered) {
        if (start === null) start = day;
        if (day === toDay) missing.push({ fromDay: start, toDay: day });
      } else if (start !== null) {
        missing.push({ fromDay: start, toDay: day - 1 });
        start = null;
      }
    }
    return missing;
  }

  private fetchWindow(
    user: UserWindows<T>,
    fromDay: number,
    toDay: number,
    loader: (range: FitbitDayRange) => Promise<T[]>,
    fresh: boolean,
  ): Promise<T[]> {
    const key = `${fromDay}:${toDay}`;
    if (!fresh) {
      const pending = user.pending.get(key);
      if (pending) return pending.promise;
    }
    const promise = (async () => {
      const items = await loader({ from: dayKey(fromDay), to: dayKey(toDay) });
      this.storeWindow(user, fromDay, toDay, items);
      return items;
    })();
    user.pending.set(key, { fromDay, toDay, promise });
    const cleanup = () => {
      if (user.pending.get(key)?.promise === promise) user.pending.delete(key);
    };
    promise.then(cleanup, cleanup);
    return promise;
  }

  private storeWindow(
    user: UserWindows<T>,
    fromDay: number,
    toDay: number,
    items: T[],
  ): void {
    const now = this.now();
    // Drop expired windows and any window the new one covers completely.
    user.windows = user.windows.filter(
      (window) =>
        window.expiresAt > now &&
        !(window.fromDay >= fromDay && window.toDay <= toDay),
    );
    user.windows.push({
      fromDay,
      toDay,
      expiresAt: now + this.ttlMs,
      items,
    });
    if (user.windows.length > this.maxWindowsPerUser) {
      user.windows.splice(0, user.windows.length - this.maxWindowsPerUser);
    }
  }

  private collect(
    user: UserWindows<T>,
    fromDay: number,
    toDay: number,
  ): T[] {
    const seen = new Set<string>();
    const result: T[] = [];
    for (const window of user.windows) {
      if (window.toDay < fromDay || window.fromDay > toDay) continue;
      for (const item of window.items) {
        const date = this.dateOf(item);
        const day = date === null ? null : dayNumber(date);
        if (day === null || day < fromDay || day > toDay) continue;
        const key = this.keyOf(item);
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(item);
      }
    }
    return this.compare ? result.sort(this.compare) : result;
  }
}

/** Tests stub repeated Google Health calls directly, so the cache stays off there. */
export function isFitbitReadCacheEnabled(): boolean {
  return process.env.NODE_ENV !== "test";
}
