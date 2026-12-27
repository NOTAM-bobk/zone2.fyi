"use client";

import { useQuery } from "@tanstack/react-query";
import type { RoutePoint } from "@/lib/activity-route";

const LOCATION_STALE_MS = 30 * 60 * 1_000;
const LOCATION_MAX_AGE_MS = 15 * 60 * 1_000;
const LOCATION_TIMEOUT_MS = 10_000;

export type UserLocationUnavailableReason =
  | "denied"
  | "unavailable"
  | "timeout"
  | "unsupported";

export type UserLocationResult =
  | { point: RoutePoint; reason: null }
  | { point: null; reason: UserLocationUnavailableReason };

export function userLocationQueryKey() {
  return ["weather", "user-location"] as const;
}

/**
 * The browser's current position. The browser asks for permission on first
 * use, remembers the choice, and React Query keeps the result for 30 minutes.
 * A missing or refused location resolves to a reason instead of an error so
 * callers can explain it in plain words.
 */
export function useUserLocation(enabled: boolean) {
  return useQuery<UserLocationResult, Error>({
    queryKey: userLocationQueryKey(),
    queryFn: () =>
      new Promise<UserLocationResult>((resolve) => {
        if (
          typeof navigator === "undefined" ||
          !("geolocation" in navigator)
        ) {
          resolve({ point: null, reason: "unsupported" });
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (position) => {
            resolve({
              point: {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
              },
              reason: null,
            });
          },
          (error) => {
            resolve({
              point: null,
              reason:
                error.code === error.PERMISSION_DENIED
                  ? "denied"
                  : error.code === error.TIMEOUT
                    ? "timeout"
                    : "unavailable",
            });
          },
          {
            enableHighAccuracy: false,
            maximumAge: LOCATION_MAX_AGE_MS,
            timeout: LOCATION_TIMEOUT_MS,
          },
        );
      }),
    enabled,
    staleTime: LOCATION_STALE_MS,
    gcTime: 60 * 60 * 1_000,
    retry: false,
  });
}

export function userLocationMessage(
  reason: UserLocationUnavailableReason,
): string {
  switch (reason) {
    case "denied":
      return "Location access is off. Allow location access for zone2.fyi in your browser, then try again.";
    case "timeout":
      return "Your location took too long to find. Try again.";
    case "unsupported":
      return "This browser cannot share your location.";
    default:
      return "Your location is not available right now. Try again.";
  }
}
