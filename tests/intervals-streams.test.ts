import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as proxyGet } from "@/app/api/intervals/[...path]/route";
import { REQUESTED_ACTIVITY_STREAM_TYPES } from "@/lib/intervals/proxy-policy";
import {
  fetchIntervalsActivityStreams,
  invalidStreamTypes,
} from "@/lib/intervals/streams";
import { IntervalsRequestError } from "@/lib/intervals/server";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
} from "@/lib/session";

const API_KEY = "test-api-key-123456";
const BASE = "https://intervals.test/api/v1";
const STREAMS_PATH = "/activity/i123456/streams.json";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function requestedTypes(url: unknown): string[] {
  return new URL(String(url)).searchParams.get("types")?.split(",") ?? [];
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("intervals.icu activity streams", () => {
  it("requests torque and CORE sensor streams with the chart streams", async () => {
    vi.stubEnv("INTERVALS_API_BASE_URL", BASE);
    const payload = [{ type: "time", data: [0, 1] }];
    const fetchImpl = vi.fn(async () => jsonResponse(payload));

    const result = await fetchIntervalsActivityStreams(STREAMS_PATH, API_KEY, {
      fetchImpl,
    });

    expect(result).toEqual(payload);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const types = requestedTypes(url);
    expect(types).toEqual([...REQUESTED_ACTIVITY_STREAM_TYPES]);
    for (const type of [
      "time",
      "watts",
      "heartrate",
      "torque",
      "core_temperature",
      "skin_temperature",
      "heat_strain_index",
    ]) {
      expect(types).toContain(type);
    }
  });

  it("drops a stream type intervals.icu rejects and retries", async () => {
    vi.stubEnv("INTERVALS_API_BASE_URL", BASE);
    const payload = [{ type: "torque", data: [21, 22] }];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { status: 422, error: "Invalid stream type [heat_strain_index]" },
          422,
        ),
      )
      .mockResolvedValueOnce(jsonResponse(payload));

    const result = await fetchIntervalsActivityStreams(STREAMS_PATH, API_KEY, {
      fetchImpl,
    });

    expect(result).toEqual(payload);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(requestedTypes(fetchImpl.mock.calls[0]?.[0])).toContain(
      "heat_strain_index",
    );
    const retried = requestedTypes(fetchImpl.mock.calls[1]?.[0]);
    expect(retried).not.toContain("heat_strain_index");
    expect(retried).toContain("torque");
    expect(retried).toContain("core_temperature");
    expect(retried).toContain("skin_temperature");
  });

  it("drops several rejected stream types in one retry", async () => {
    vi.stubEnv("INTERVALS_API_BASE_URL", BASE);
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            status: 422,
            error: "Invalid stream type [heat_strain_index, skin_temperature]",
          },
          422,
        ),
      )
      .mockResolvedValueOnce(jsonResponse([]));

    await expect(
      fetchIntervalsActivityStreams(STREAMS_PATH, API_KEY, { fetchImpl }),
    ).resolves.toEqual([]);
    const retried = requestedTypes(fetchImpl.mock.calls[1]?.[0]);
    expect(retried).not.toContain("heat_strain_index");
    expect(retried).not.toContain("skin_temperature");
    expect(retried).toContain("core_temperature");
  });

  it("keeps other upstream failures and unknown 422 errors", async () => {
    vi.stubEnv("INTERVALS_API_BASE_URL", BASE);
    const badRequest = vi.fn(async () =>
      jsonResponse({ status: 422, error: "Something else went wrong" }, 422),
    );
    await expect(
      fetchIntervalsActivityStreams(STREAMS_PATH, API_KEY, {
        fetchImpl: badRequest,
      }),
    ).rejects.toMatchObject({ kind: "upstream", status: 422 });
    expect(badRequest).toHaveBeenCalledTimes(1);

    const serverError = vi.fn(async () => jsonResponse({ error: "nope" }, 500));
    await expect(
      fetchIntervalsActivityStreams(STREAMS_PATH, API_KEY, {
        fetchImpl: serverError,
      }),
    ).rejects.toBeInstanceOf(IntervalsRequestError);
    expect(serverError).toHaveBeenCalledTimes(1);
  });

  it("serves recorded torque and CORE streams for a real intervals.icu session", async () => {
    vi.stubEnv("INTERVALS_API_BASE_URL", BASE);
    const rawStreams = [
      { type: "time", data: [0, 1, 2] },
      { type: "torque", data: [20.5, 21, 22] },
      { type: "core_temperature", data: [37.4, 37.8, 38.1] },
      { type: "skin_temperature", data: [33.1, 33.4, 33.6] },
    ];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { status: 422, error: "Invalid stream type [heat_strain_index]" },
          422,
        ),
      )
      .mockResolvedValueOnce(jsonResponse(rawStreams));
    vi.stubGlobal("fetch", fetchMock);
    const token = await createSessionToken({
      apiKey: API_KEY,
      athleteId: "i12345",
    });
    const request = new NextRequest(
      "http://localhost:3000/api/intervals/activity/i12345/streams",
      {
        headers: {
          host: "localhost:3000",
          cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
        },
      },
    );

    const response = await proxyGet(request, {
      params: Promise.resolve({ path: ["activity", "i12345", "streams"] }),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      streams: {
        torque?: (number | null)[];
        coreTemp?: (number | null)[];
        skinTemp?: (number | null)[];
        heatStrain?: (number | null)[];
      };
    };
    expect(body.streams.torque).toEqual([20.5, 21, 22]);
    expect(body.streams.coreTemp).toEqual([37.4, 37.8, 38.1]);
    expect(body.streams.skinTemp).toEqual([33.1, 33.4, 33.6]);
    expect(body.streams.heatStrain).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestedTypes(fetchMock.mock.calls[0]?.[0])).toContain(
      "core_temperature",
    );
    const retried = requestedTypes(fetchMock.mock.calls[1]?.[0]);
    expect(retried).not.toContain("heat_strain_index");
    expect(retried).toContain("torque");
  });

  it("reads rejected stream names from an intervals.icu 422 message", () => {
    expect(invalidStreamTypes(undefined)).toEqual([]);
    expect(invalidStreamTypes("")).toEqual([]);
    expect(invalidStreamTypes("Invalid stream type [stride_length]")).toEqual([
      "stride_length",
    ]);
    expect(
      invalidStreamTypes(
        "Invalid stream type [a] and invalid stream type [b, c]",
      ),
    ).toEqual(["a", "b", "c"]);
    expect(invalidStreamTypes("Bad request")).toEqual([]);
  });
});
