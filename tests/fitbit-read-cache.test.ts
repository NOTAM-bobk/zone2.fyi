import { describe, expect, it, vi } from "vitest";
import { addDays } from "@/lib/date-keys";
import { DayWindowCache, type FitbitDayRange } from "@/lib/fitbit/read-cache";

type Item = { id: string; date: string };

function itemsFor(range: FitbitDayRange): Item[] {
  const items: Item[] = [];
  for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
    items.push({ id: `day-${day}`, date: day });
  }
  return items;
}

function createCache(now: { value: number }) {
  return new DayWindowCache<Item>({
    ttlMs: 60_000,
    dateOf: (item) => item.date,
    keyOf: (item) => item.id,
    compare: (a, b) =>
      a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
    now: () => now.value,
    maxWindowsPerUser: 4,
    maxUsers: 2,
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Fitbit day-window read cache", () => {
  it("serves a subset range from the stored window without another read", async () => {
    const now = { value: 1_000 };
    const cache = createCache(now);
    const loader = vi.fn(async (range: FitbitDayRange) => itemsFor(range));

    const first = await cache.load("user-a", "2026-12-01", "2026-12-05", loader);
    expect(first.map((item) => item.date)).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
    ]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenLastCalledWith({
      from: "2026-12-01",
      to: "2026-12-05",
    });

    const subset = await cache.load("user-a", "2026-12-02", "2026-12-04", loader);
    expect(subset.map((item) => item.date)).toEqual([
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
    ]);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("fetches only the missing days for overlapping and gapped windows", async () => {
    const now = { value: 1_000 };
    const cache = createCache(now);
    const loader = vi.fn(async (range: FitbitDayRange) => itemsFor(range));

    await cache.load("user-a", "2026-12-01", "2026-12-05", loader);
    const extended = await cache.load("user-a", "2026-12-04", "2026-12-08", loader);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(loader).toHaveBeenLastCalledWith({
      from: "2026-12-06",
      to: "2026-12-08",
    });
    expect(extended.map((item) => item.date)).toEqual([
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
    ]);

    await cache.load("user-a", "2026-12-10", "2026-12-12", loader);
    const bridged = await cache.load("user-a", "2026-12-01", "2026-12-12", loader);
    expect(loader).toHaveBeenCalledTimes(4);
    expect(loader).toHaveBeenLastCalledWith({
      from: "2026-12-09",
      to: "2026-12-09",
    });
    expect(bridged.map((item) => item.date)).toEqual(
      Array.from({ length: 12 }, (_, index) => addDays("2026-12-01", index)),
    );
  });

  it("shares one read for concurrent requests of the same range", async () => {
    const now = { value: 1_000 };
    const cache = createCache(now);
    const gate = deferred<Item[]>();
    const loader = vi.fn(() => gate.promise);

    const first = cache.load("user-a", "2026-12-01", "2026-12-03", loader);
    const second = cache.load("user-a", "2026-12-01", "2026-12-03", loader);
    expect(loader).toHaveBeenCalledTimes(1);
    gate.resolve(itemsFor({ from: "2026-12-01", to: "2026-12-03" }));
    const [a, b] = await Promise.all([first, second]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(a).toHaveLength(3);
  });

  it("waits for a broader in-flight read instead of fetching the same days twice", async () => {
    const now = { value: 1_000 };
    const cache = createCache(now);
    const gate = deferred<Item[]>();
    const loader = vi.fn(() => gate.promise);

    const broad = cache.load("user-a", "2026-12-01", "2026-12-10", loader);
    const narrow = cache.load("user-a", "2026-12-04", "2026-12-06", loader);
    expect(loader).toHaveBeenCalledTimes(1);
    gate.resolve(itemsFor({ from: "2026-12-01", to: "2026-12-10" }));
    const [wide, part] = await Promise.all([broad, narrow]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(wide).toHaveLength(10);
    expect(part.map((item) => item.date)).toEqual([
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
  });

  it("waits for an overlapping in-flight read and then fetches only the rest", async () => {
    const now = { value: 1_000 };
    const cache = createCache(now);
    const gate = deferred<Item[]>();
    const ranges: FitbitDayRange[] = [];
    const loader = vi.fn((range: FitbitDayRange) => {
      ranges.push(range);
      return ranges.length === 1 ? gate.promise : Promise.resolve(itemsFor(range));
    });

    const small = cache.load("user-a", "2026-12-03", "2026-12-06", loader);
    const big = cache.load("user-a", "2026-12-01", "2026-12-08", loader);
    gate.resolve(itemsFor({ from: "2026-12-03", to: "2026-12-06" }));
    const [narrow, wide] = await Promise.all([small, big]);

    expect(narrow).toHaveLength(4);
    expect(wide.map((item) => item.date)).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
    ]);
    // Shared days were read once; only the two uncovered ends were fetched.
    expect(ranges).toEqual([
      { from: "2026-12-03", to: "2026-12-06" },
      { from: "2026-12-01", to: "2026-12-02" },
      { from: "2026-12-07", to: "2026-12-08" },
    ]);
  });

  it("refreshes expired windows and replaces them on bypass", async () => {
    const now = { value: 1_000 };
    const cache = createCache(now);
    const loader = vi.fn(async (range: FitbitDayRange) => itemsFor(range));

    await cache.load("user-a", "2026-12-01", "2026-12-03", loader);
    expect(loader).toHaveBeenCalledTimes(1);
    now.value += 60_001;
    await cache.load("user-a", "2026-12-01", "2026-12-03", loader);
    expect(loader).toHaveBeenCalledTimes(2);

    const freshLoader = vi.fn(async (range: FitbitDayRange) =>
      itemsFor(range).map((item) => ({ ...item, id: `fresh-${item.id}` })),
    );
    const fresh = await cache.load(
      "user-a",
      "2026-12-01",
      "2026-12-03",
      freshLoader,
      { bypass: true },
    );
    expect(fresh.map((item) => item.id)).toEqual([
      "fresh-day-2026-12-01",
      "fresh-day-2026-12-02",
      "fresh-day-2026-12-03",
    ]);
    const afterBypass = await cache.load(
      "user-a",
      "2026-12-02",
      "2026-12-02",
      loader,
    );
    expect(afterBypass.map((item) => item.id)).toEqual([
      "fresh-day-2026-12-02",
    ]);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(freshLoader).toHaveBeenCalledTimes(1);
  });

  it("drops duplicate items and items outside the requested days", async () => {
    const now = { value: 1_000 };
    const cache = createCache(now);
    const loader = vi.fn(async () => [
      { id: "b", date: "2026-12-03" },
      { id: "a", date: "2026-12-01" },
      { id: "a", date: "2026-12-01" },
      { id: "out", date: "2026-11-30" },
      { id: "nodate", date: "" },
    ]);

    const result = await cache.load("user-a", "2026-12-01", "2026-12-03", loader);

    expect(result).toEqual([
      { id: "a", date: "2026-12-01" },
      { id: "b", date: "2026-12-03" },
    ]);
  });

  it("does not keep a failed read so the next call retries", async () => {
    const now = { value: 1_000 };
    const cache = createCache(now);
    const loader = vi
      .fn<(range: FitbitDayRange) => Promise<Item[]>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockImplementation(async (range) => itemsFor(range));

    await expect(
      cache.load("user-a", "2026-12-01", "2026-12-02", loader),
    ).rejects.toThrow("boom");
    const items = await cache.load("user-a", "2026-12-01", "2026-12-02", loader);
    expect(items).toHaveLength(2);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("keeps users apart and evicts the least recently used user", async () => {
    const now = { value: 1_000 };
    const cache = createCache(now);
    const loader = vi.fn(async (range: FitbitDayRange) => itemsFor(range));

    await cache.load("user-a", "2026-12-01", "2026-12-01", loader);
    await cache.load("user-b", "2026-12-01", "2026-12-01", loader);
    await cache.load("user-a", "2026-12-01", "2026-12-01", loader);
    expect(loader).toHaveBeenCalledTimes(2);

    await cache.load("user-c", "2026-12-01", "2026-12-01", loader);
    expect(loader).toHaveBeenCalledTimes(3);
    await cache.load("user-a", "2026-12-01", "2026-12-01", loader);
    expect(loader).toHaveBeenCalledTimes(3);

    await cache.load("user-b", "2026-12-01", "2026-12-01", loader);
    expect(loader).toHaveBeenCalledTimes(4);
  });

  it("returns nothing and skips the loader for invalid or reversed ranges", async () => {
    const now = { value: 1_000 };
    const cache = createCache(now);
    const loader = vi.fn(async (range: FitbitDayRange) => itemsFor(range));

    expect(
      await cache.load("user-a", "2026-12-05", "2026-12-01", loader),
    ).toEqual([]);
    expect(
      await cache.load("user-a", "nope", "2026-12-01", loader),
    ).toEqual([]);
    expect(loader).not.toHaveBeenCalled();
  });
});
