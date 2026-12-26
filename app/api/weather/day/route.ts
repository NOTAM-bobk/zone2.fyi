import { NextResponse, type NextRequest } from "next/server";
import { isValidDateKey } from "@/lib/date-keys";
import { jsonError } from "@/lib/http";
import { weatherRateLimiter } from "@/lib/security/rate-limit";
import { readSessionFromCookies } from "@/lib/session-server";
import {
  fetchDayForecast,
  isValidCoordinate,
  WeatherRequestError,
} from "@/lib/weather";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

/**
 * Forecast for one calendar day from the National Weather Service, with an
 * Open-Meteo fallback. Requires a signed-in session so the endpoint cannot be
 * used as an open proxy. Returns 200 with `{ ok: false, message }` when no
 * forecast covers the date.
 */
export async function GET(request: NextRequest) {
  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(401, "unauthorized", "Sign in to load weather.");
  }

  const params = request.nextUrl.searchParams;
  const latValue = params.get("lat") ?? "";
  const lonValue = params.get("lon") ?? "";
  const dateKey = params.get("date") ?? "";
  const latitude = Number(latValue);
  const longitude = Number(lonValue);
  if (
    latValue.trim() === "" ||
    lonValue.trim() === "" ||
    !isValidCoordinate(latitude, longitude)
  ) {
    return jsonError(
      400,
      "invalid_query",
      "Provide a valid latitude and longitude.",
    );
  }
  if (!isValidDateKey(dateKey)) {
    return jsonError(400, "invalid_query", "Provide a valid date.");
  }

  const limit = weatherRateLimiter.check(session.sid);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many weather requests. Wait a minute, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  try {
    const result = await fetchDayForecast({
      latitude,
      longitude,
      date: dateKey,
    });
    const response = NextResponse.json(result);
    response.headers.set("Cache-Control", "private, max-age=300");
    response.headers.set("Vary", "Cookie");
    return response;
  } catch (error) {
    if (error instanceof WeatherRequestError && error.status === 400) {
      return jsonError(400, error.code, error.message);
    }
    return jsonError(
      502,
      "weather_unavailable",
      "Forecast data is not available right now. Try again soon.",
    );
  }
}
