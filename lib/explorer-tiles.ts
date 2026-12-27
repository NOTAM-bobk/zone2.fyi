/**
 * Explorer tiles: the geohash-6 grid from the RUNALYZE Tiles counter.
 *
 * A six-character geohash covers about 1.2 × 0.6 km. Two tiles are connected
 * when they share an edge (north, east, south, or west). The max square is
 * the largest full k × k block of visited tiles.
 */
import { addDays, type DateKey } from "@/lib/date-keys";

export const GEOHASH_PRECISION = 6;
export const TILE_BITS = 15;
export const TILE_LAT_STEP = 180 / 2 ** TILE_BITS;
export const TILE_LNG_STEP = 360 / 2 ** TILE_BITS;
export const MAX_TILE_INDEX = 2 ** TILE_BITS - 1;
export const RECENT_TILE_DAYS = 30;

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

export type TilePoint = { x: number; y: number };

export function tileKey(x: number, y: number): string {
  return `${x}:${y}`;
}

export function parseTileKey(key: string): TilePoint | null {
  const [rawX, rawY] = key.split(":");
  const x = Number(rawX);
  const y = Number(rawY);
  if (
    rawX === undefined ||
    rawY === undefined ||
    !Number.isInteger(x) ||
    !Number.isInteger(y)
  ) {
    return null;
  }
  return { x, y };
}

/** The geohash-6 tile that contains a latitude/longitude pair. */
export function tileForPoint(
  latitude: number,
  longitude: number,
): TilePoint | null {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }
  const x = Math.min(
    MAX_TILE_INDEX,
    Math.max(0, Math.floor((longitude + 180) / TILE_LNG_STEP)),
  );
  const y = Math.min(
    MAX_TILE_INDEX,
    Math.max(0, Math.floor((latitude + 90) / TILE_LAT_STEP)),
  );
  return { x, y };
}

/** Six-character geohash of a tile (the same cell as the tile grid). */
export function encodeTileGeohash(x: number, y: number): string {
  const cx = Math.min(MAX_TILE_INDEX, Math.max(0, Math.round(x)));
  const cy = Math.min(MAX_TILE_INDEX, Math.max(0, Math.round(y)));
  let value = 0;
  for (let bit = TILE_BITS - 1; bit >= 0; bit -= 1) {
    value = value * 2 + ((cx >> bit) & 1);
    value = value * 2 + ((cy >> bit) & 1);
  }
  let hash = "";
  for (let charIndex = 5; charIndex >= 0; charIndex -= 1) {
    hash += BASE32[Math.floor(value / 2 ** (charIndex * 5)) % 32];
  }
  return hash;
}

/** Convert a six-character geohash back to its tile indices. */
export function tileFromGeohash(hash: string): TilePoint | null {
  if (hash.length !== GEOHASH_PRECISION) return null;
  let value = 0;
  for (const char of hash.toLowerCase()) {
    const index = BASE32.indexOf(char);
    if (index < 0) return null;
    value = value * 32 + index;
  }
  let x = 0;
  let y = 0;
  for (let bit = 0; bit < TILE_BITS; bit += 1) {
    const lonBit = Math.floor(value / 2 ** (2 * bit + 1)) % 2;
    const latBit = Math.floor(value / 2 ** (2 * bit)) % 2;
    x += lonBit * 2 ** bit;
    y += latBit * 2 ** bit;
  }
  return { x, y };
}

export type TileBounds = {
  south: number;
  west: number;
  north: number;
  east: number;
};

export function tileBounds(tile: TilePoint): TileBounds {
  const west = -180 + tile.x * TILE_LNG_STEP;
  const south = -90 + tile.y * TILE_LAT_STEP;
  return {
    south,
    west,
    north: south + TILE_LAT_STEP,
    east: west + TILE_LNG_STEP,
  };
}

export type TileRouteInput = {
  points: readonly (readonly [number, number])[];
  date: DateKey | null;
};

export type VisitedTile = {
  x: number;
  y: number;
  key: string;
  geohash: string;
  firstDate: DateKey | null;
  lastDate: DateKey | null;
  /** Number of activities that passed through this tile. */
  visits: number;
};

/** A GPS jump bigger than this many tiles is not connected across. */
const MAX_CONNECTED_TILE_JUMP = 60;

function collectSegmentTiles(
  from: TilePoint,
  to: TilePoint,
  emit: (tile: TilePoint) => void,
): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  emit(from);
  if (dx === 0 && dy === 0) return;
  // Grid traversal in tile space, with both points treated as cell centres.
  // Every cell the straight segment crosses is emitted, so sparse GPS samples
  // do not skip tiles or jump diagonally over an edge-connected neighbour.
  const stepX = Math.sign(dx);
  const stepY = Math.sign(dy);
  const tDeltaX = dx !== 0 ? 1 / Math.abs(dx) : Infinity;
  const tDeltaY = dy !== 0 ? 1 / Math.abs(dy) : Infinity;
  let tMaxX = dx !== 0 ? 0.5 / Math.abs(dx) : Infinity;
  let tMaxY = dy !== 0 ? 0.5 / Math.abs(dy) : Infinity;
  let x = from.x;
  let y = from.y;
  for (let guard = 0; guard < 1_000; guard += 1) {
    if (tMaxX > 1 && tMaxY > 1) break;
    if (tMaxX < tMaxY) {
      x += stepX;
      tMaxX += tDeltaX;
    } else if (tMaxY < tMaxX) {
      y += stepY;
      tMaxY += tDeltaY;
    } else {
      // The segment passes exactly through a corner: emit the diagonal cell.
      x += stepX;
      y += stepY;
      tMaxX += tDeltaX;
      tMaxY += tDeltaY;
    }
    emit({ x, y });
    if (x === to.x && y === to.y) break;
  }
}

/**
 * Collect the geohash-6 tiles visited by routes. Each route counts once per
 * tile; consecutive points fill the tiles between them so sparse streams leave
 * no gaps.
 */
export function collectVisitedTiles(
  routes: readonly TileRouteInput[],
): VisitedTile[] {
  const tiles = new Map<string, VisitedTile>();
  for (const route of routes) {
    const routeTiles = new Map<string, TilePoint>();
    let previous: TilePoint | null = null;
    for (const point of route.points) {
      const tile = tileForPoint(point[0], point[1]);
      if (!tile) continue;
      if (previous) {
        const jump =
          Math.abs(tile.x - previous.x) + Math.abs(tile.y - previous.y);
        if (jump <= MAX_CONNECTED_TILE_JUMP) {
          collectSegmentTiles(previous, tile, (current) => {
            routeTiles.set(tileKey(current.x, current.y), current);
          });
        } else {
          routeTiles.set(tileKey(tile.x, tile.y), tile);
        }
      } else {
        routeTiles.set(tileKey(tile.x, tile.y), tile);
      }
      previous = tile;
    }
    for (const [key, tile] of routeTiles) {
      const existing = tiles.get(key);
      if (!existing) {
        tiles.set(key, {
          x: tile.x,
          y: tile.y,
          key,
          geohash: encodeTileGeohash(tile.x, tile.y),
          firstDate: route.date,
          lastDate: route.date,
          visits: 1,
        });
      } else {
        existing.visits += 1;
        if (route.date) {
          if (!existing.firstDate || route.date < existing.firstDate) {
            existing.firstDate = route.date;
          }
          if (!existing.lastDate || route.date > existing.lastDate) {
            existing.lastDate = route.date;
          }
        }
      }
    }
  }
  return [...tiles.values()];
}

/** Largest 4-connected group of tiles. */
export function largestConnectedCluster(tiles: readonly TilePoint[]): number {
  const remaining = new Set<string>();
  for (const tile of tiles) remaining.add(tileKey(tile.x, tile.y));
  let largest = 0;
  const queue: TilePoint[] = [];
  while (remaining.size > 0) {
    const firstKey = remaining.values().next().value as string;
    const first = parseTileKey(firstKey);
    if (!first) {
      remaining.delete(firstKey);
      continue;
    }
    remaining.delete(firstKey);
    queue.length = 0;
    queue.push(first);
    let size = 0;
    while (queue.length > 0) {
      const current = queue.pop()!;
      size += 1;
      const neighbors: TilePoint[] = [
        { x: current.x + 1, y: current.y },
        { x: current.x - 1, y: current.y },
        { x: current.x, y: current.y + 1 },
        { x: current.x, y: current.y - 1 },
      ];
      for (const neighbor of neighbors) {
        const key = tileKey(neighbor.x, neighbor.y);
        if (remaining.delete(key)) queue.push(neighbor);
      }
    }
    if (size > largest) largest = size;
  }
  return largest;
}

export type MaxSquare = {
  size: number;
  /** South-west tile of the best square. */
  origin: TilePoint | null;
};

/**
 * Largest k × k block of visited tiles without gaps, via dynamic programming
 * over rows from south to north.
 */
export function largestVisitedSquare(tiles: readonly TilePoint[]): MaxSquare {
  const sorted = [...tiles].sort((a, b) => a.y - b.y || a.x - b.x);
  const dp = new Map<string, number>();
  let bestSize = 0;
  let bestOrigin: TilePoint | null = null;
  for (const tile of sorted) {
    const left = dp.get(tileKey(tile.x - 1, tile.y)) ?? 0;
    const below = dp.get(tileKey(tile.x, tile.y - 1)) ?? 0;
    const belowLeft = dp.get(tileKey(tile.x - 1, tile.y - 1)) ?? 0;
    const size = 1 + Math.min(left, below, belowLeft);
    dp.set(tileKey(tile.x, tile.y), size);
    if (size > bestSize) {
      bestSize = size;
      bestOrigin = { x: tile.x - size + 1, y: tile.y - size + 1 };
    }
  }
  return { size: bestSize, origin: bestOrigin };
}

export type TileTimePoint = {
  month: string;
  added: number;
  cumulative: number;
};

export type ExplorerStats = {
  total: number;
  recentCount: number;
  maxConnected: number;
  maxSquare: MaxSquare;
  overTime: TileTimePoint[];
  firstDate: DateKey | null;
  lastDate: DateKey | null;
};

export function buildExplorerStats(
  tiles: readonly VisitedTile[],
  today: DateKey,
): ExplorerStats {
  const recentStart = addDays(today, -(RECENT_TILE_DAYS - 1));
  let recentCount = 0;
  let firstDate: DateKey | null = null;
  let lastDate: DateKey | null = null;
  const addedByMonth = new Map<string, number>();
  for (const tile of tiles) {
    if (tile.lastDate && tile.lastDate >= recentStart) recentCount += 1;
    if (tile.firstDate) {
      if (!firstDate || tile.firstDate < firstDate) firstDate = tile.firstDate;
      addedByMonth.set(
        tile.firstDate.slice(0, 7),
        (addedByMonth.get(tile.firstDate.slice(0, 7)) ?? 0) + 1,
      );
    }
    if (tile.lastDate) {
      if (!lastDate || tile.lastDate > lastDate) lastDate = tile.lastDate;
    }
  }
  const overTime: TileTimePoint[] = [];
  let cumulative = 0;
  for (const month of [...addedByMonth.keys()].sort()) {
    const added = addedByMonth.get(month) ?? 0;
    cumulative += added;
    overTime.push({ month, added, cumulative });
  }
  return {
    total: tiles.length,
    recentCount,
    maxConnected: largestConnectedCluster(tiles),
    maxSquare: largestVisitedSquare(tiles),
    overTime,
    firstDate,
    lastDate,
  };
}
