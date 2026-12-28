import { PEER_BESTS_DIGEST_KEY } from "@/lib/peer/compare";

/**
 * Small browser helpers for peer comparison. The digest remembers the last
 * best-time set sent to the server so the Fitness page only sends again when
 * the athlete's answers, group, or times change (or a new day starts, which
 * keeps 90-day groups fresh).
 */

let memoryDigest: string | null | undefined;

export function readPeerDigest(): string | null {
  if (memoryDigest !== undefined) return memoryDigest;
  try {
    memoryDigest = window.localStorage.getItem(PEER_BESTS_DIGEST_KEY);
  } catch {
    memoryDigest = null;
  }
  return memoryDigest;
}

export function writePeerDigest(value: string): void {
  memoryDigest = value;
  try {
    window.localStorage.setItem(PEER_BESTS_DIGEST_KEY, value);
  } catch {
    // Storage is off. The in-memory digest still stops repeat sends.
  }
}

export function clearPeerDigest(): void {
  memoryDigest = null;
  try {
    window.localStorage.removeItem(PEER_BESTS_DIGEST_KEY);
  } catch {
    // Nothing else to clear.
  }
}

function digestOf(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

export function peerBestsDigest(input: {
  ageBand: string;
  gender: string;
  heightBand: string | null;
  today: string;
  bestsJson: string;
}): string {
  return digestOf(
    `${input.ageBand}|${input.gender}|${input.heightBand ?? ""}|${input.today}|${input.bestsJson}`,
  );
}
