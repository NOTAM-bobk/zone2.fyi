import { describe, expect, it } from "vitest";
import {
  buildExplorerStats,
  collectVisitedTiles,
  encodeTileGeohash,
  largestConnectedCluster,
  largestVisitedSquare,
  tileBounds,
  tileForPoint,
  tileFromGeohash,
  tileKey,
} from "@/lib/explorer-tiles";

describe("geohash-6 tiles", () => {
  it("matches the standard geohash for a known point", () => {
    const tile = tileForPoint(57.64911, 10.40744);
    expect(tile).not.toBeNull();
    expect(encodeTileGeohash(tile!.x, tile!.y)).toBe("u4pruy");
    expect(tileFromGeohash("u4pruy")).toEqual(tile);
  });

  it("rejects invalid coordinates and round-trips tile bounds", () => {
    expect(tileForPoint(91, 0)).toBeNull();
    expect(tileForPoint(0, 181)).toBeNull();
    expect(tileFromGeohash("bad")).toBeNull();
    const tile = tileForPoint(47.3769, 8.5417)!;
    const bounds = tileBounds(tile);
    expect(tileForPoint(bounds.south + 0.0001, bounds.west + 0.0001)).toEqual(tile);
    expect(bounds.north - bounds.south).toBeCloseTo(0.005493164, 8);
    expect(bounds.east - bounds.west).toBeCloseTo(0.010986328, 8);
  });
});

describe("visited tiles", () => {
  it("fills every tile along a route segment", () => {
    const start = tileForPoint(47.37, 8.54)!;
    const bounds = tileBounds(start);
    const end = { x: start.x + 3, y: start.y };
    const endBounds = tileBounds(end);
    const tiles = collectVisitedTiles([
      {
        date: "2026-12-01",
        points: [
          [bounds.south + 0.001, bounds.west + 0.001],
          [endBounds.south + 0.001, endBounds.west + 0.001],
        ],
      },
    ]);
    const keys = new Set(tiles.map((tile) => tile.key));
    for (let x = start.x; x <= end.x; x += 1) {
      expect(keys.has(tileKey(x, start.y))).toBe(true);
    }
    expect(tiles).toHaveLength(4);
    expect(tiles[0]!.geohash).toHaveLength(6);
  });

  it("covers every crossed tile on a diagonal jump", () => {
    const start = tileForPoint(47.37, 8.54)!;
    const end = { x: start.x + 2, y: start.y + 1 };
    const startBounds = tileBounds(start);
    const endBounds = tileBounds(end);
    const tiles = collectVisitedTiles([
      {
        date: "2026-12-01",
        points: [
          [startBounds.south + 0.001, startBounds.west + 0.001],
          [endBounds.south + 0.001, endBounds.west + 0.001],
        ],
      },
    ]);
    const keys = new Set(tiles.map((tile) => tile.key));
    expect(keys.has(tileKey(start.x, start.y))).toBe(true);
    expect(keys.has(tileKey(start.x + 1, start.y))).toBe(true);
    expect(keys.has(tileKey(start.x + 1, start.y + 1))).toBe(true);
    expect(keys.has(tileKey(end.x, end.y))).toBe(true);
    expect(tiles).toHaveLength(4);
  });

  it("counts visits and first/last dates per tile", () => {
    const tile = tileForPoint(47.37, 8.54)!;
    const bounds = tileBounds(tile);
    const point: [number, number] = [bounds.south + 0.001, bounds.west + 0.001];
    const tiles = collectVisitedTiles([
      { date: "2026-11-01", points: [point, point] },
      { date: "2026-12-20", points: [point, point] },
      { date: "2026-12-22", points: [point, point] },
    ]);
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toMatchObject({
      visits: 3,
      firstDate: "2026-11-01",
      lastDate: "2026-12-22",
    });
  });
});

describe("cluster and square statistics", () => {
  it("finds the largest 4-connected cluster", () => {
    const tiles = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 1 },
      { x: 10, y: 10 },
      { x: 11, y: 10 },
    ];
    expect(largestConnectedCluster(tiles)).toBe(4);
    // Diagonal neighbours do not connect.
    expect(largestConnectedCluster([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe(1);
  });

  it("finds the largest square without gaps", () => {
    const square: { x: number; y: number }[] = [];
    for (let x = 0; x < 3; x += 1) {
      for (let y = 0; y < 3; y += 1) square.push({ x: x + 5, y: y + 4 });
    }
    const result = largestVisitedSquare(square);
    expect(result.size).toBe(3);
    expect(result.origin).toEqual({ x: 5, y: 4 });

    // A missing corner prevents a 3×3 square.
    const withHole = square.filter((tile) => !(tile.x === 7 && tile.y === 6));
    expect(largestVisitedSquare(withHole).size).toBe(2);
  });

  it("builds explorer stats, recent tiles, and growth over time", () => {
    const start = tileForPoint(47.37, 8.54)!;
    const tiles = collectVisitedTiles([
      {
        date: "2026-11-10",
        points: [
          [tileBounds(start).south + 0.001, tileBounds(start).west + 0.001],
          [tileBounds(start).south + 0.001, tileBounds({ x: start.x + 1, y: start.y }).west + 0.001],
        ],
      },
      {
        date: "2026-12-20",
        points: [
          [tileBounds(start).south + 0.001, tileBounds(start).west + 0.001],
          [tileBounds({ x: start.x, y: start.y + 1 }).south + 0.001, tileBounds(start).west + 0.001],
        ],
      },
    ]);
    const stats = buildExplorerStats(tiles, "2026-12-27");
    expect(stats.total).toBe(3);
    expect(stats.maxConnected).toBe(3);
    expect(stats.maxSquare.size).toBe(1);
    expect(stats.recentCount).toBe(2);
    expect(stats.overTime).toEqual([
      { month: "2026-11", added: 2, cumulative: 2 },
      { month: "2026-12", added: 1, cumulative: 3 },
    ]);
    expect(stats.firstDate).toBe("2026-11-10");
    expect(stats.lastDate).toBe("2026-12-20");
  });
});
