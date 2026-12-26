import type { ActivityStreams } from "@/lib/intervals/types";

export type RoutePoint = { latitude: number; longitude: number };

/** First GPS point in the streams, used as the place for weather. */
export function firstRoutePoint(
  streams: Pick<ActivityStreams, "latitude" | "longitude"> | null,
): RoutePoint | null {
  if (!streams) return null;
  for (let index = 0; index < streams.latitude.length; index += 1) {
    const latitude = streams.latitude[index];
    const longitude = streams.longitude[index];
    if (
      typeof latitude === "number" &&
      typeof longitude === "number" &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180
    ) {
      return { latitude, longitude };
    }
  }
  return null;
}
