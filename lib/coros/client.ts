import { CorosMcpError } from "./errors";

/**
 * Minimal stateless MCP client for COROS. Every call is a JSON-RPC POST with
 * the OAuth access token as a Bearer token; servers may answer with JSON or an
 * SSE stream. Tool names can carry a server prefix, so names resolve through a
 * cached tools/list lookup.
 */

export const COROS_MCP_PROTOCOL_VERSION = "2025-06-18";

export type CorosMcpConfig = {
  mcpUrl: string;
  accessToken: string;
};

export type CorosMcpFetchOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type CorosToolResult = {
  text: string;
  structured: unknown;
  isError: boolean;
};

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 25_000;
const TOOL_CACHE_MS = 10 * 60 * 1_000;
const MAX_TOOL_PAGES = 5;

/** Text COROS uses when the access token is rejected inside a 200 reply. */
const AUTH_TEXT =
  /authentication credentials|identity mismatch|token (?:has )?expired|invalid_grant|not authenticated|unauthori[sz]ed|invalid[_\s-]?token|please (?:log|sign) in|missing (?:access )?token/i;

/** Text COROS uses when a tool call failed inside a 200 reply. */
const TOOL_FAILURE_TEXT =
  /tool call anomalies|session context pollution|resolution strategy:|LLM capability boundary/i;

/** Text COROS uses when a tool does not exist or was renamed. */
const TOOL_MISSING_TEXT =
  /(?:unknown tool|no such tool|tool (?:\S+ )?(?:not found|does not exist|is not available|is unavailable)|method not found)/i;

/** Text COROS uses when tool arguments do not match the tool schema. */
const TOOL_ARGUMENT_TEXT =
  /(?:invalid (?:param|parameter|argument|input|date|format)|param(?:eter|s)?[^.\n]{0,40}(?:invalid|missing|required|format|must be)|missing (?:required )?(?:param|argument|field)|required (?:param|field|argument)|must be (?:a |an )?(?:string|number|date|integer|array|object)|format must be|validation (?:error|failed))/i;

type JsonRpcError = { code?: number; message?: string };

type JsonRpcResponse = {
  jsonrpc?: string;
  id?: unknown;
  result?: unknown;
  error?: JsonRpcError;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

function parseSseMessages(text: string): unknown[] {
  const messages: unknown[] = [];
  for (const chunk of text.split(/\r?\n\r?\n/)) {
    const dataLines = chunk
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") continue;
    const parsed = tryParseJson(payload);
    if (parsed !== undefined) messages.push(parsed);
  }
  return messages;
}

function parseMcpPayload(text: string, contentType: string): unknown[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (
    contentType.includes("text/event-stream") ||
    /^(?:event|data):/m.test(trimmed)
  ) {
    const events = parseSseMessages(trimmed);
    if (events.length > 0) return events;
  }
  const parsed = tryParseJson(trimmed);
  if (parsed !== undefined) return [parsed];
  const events = parseSseMessages(trimmed);
  if (events.length > 0) return events;
  throw new CorosMcpError("invalid_response", "COROS returned an unreadable reply.");
}

function parseRetryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

function rpcError(error: JsonRpcError | undefined): CorosMcpError {
  const message = error?.message ?? "";
  if (AUTH_TEXT.test(message)) {
    return new CorosMcpError("unauthorized", undefined, message);
  }
  if (/rate limit|too many requests/i.test(message)) {
    return new CorosMcpError("rate_limited", undefined, message);
  }
  if (
    error?.code === -32601 ||
    /method not found|unknown tool|tool .*not found|no such tool/i.test(message)
  ) {
    return new CorosMcpError("protocol", undefined, message);
  }
  return new CorosMcpError("rpc", undefined, message);
}

async function postMcp(
  config: CorosMcpConfig,
  body: Record<string, unknown>,
  options: CorosMcpFetchOptions,
): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetchImpl(config.mcpUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${config.accessToken}`,
          "MCP-Protocol-Version": COROS_MCP_PROTOCOL_VERSION,
        },
        body: JSON.stringify(body),
        cache: "no-store",
        redirect: "manual",
        signal: controller.signal,
      });
    } catch {
      throw new CorosMcpError(timedOut ? "timeout" : "network");
    }
    if (
      response.type === "opaqueredirect" ||
      (response.status >= 300 && response.status < 400)
    ) {
      await response.body?.cancel().catch(() => {});
      throw new CorosMcpError("upstream", "COROS MCP redirected the request.");
    }
    if (response.status === 401) {
      await response.body?.cancel().catch(() => {});
      throw new CorosMcpError("unauthorized");
    }
    if (response.status === 403) {
      await response.body?.cancel().catch(() => {});
      throw new CorosMcpError("forbidden");
    }
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      throw new CorosMcpError("upstream", "The COROS MCP endpoint was not found.");
    }
    if (response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      await response.body?.cancel().catch(() => {});
      const error = new CorosMcpError("rate_limited");
      if (retryAfterMs !== undefined) {
        (error as { retryAfterMs?: number }).retryAfterMs = retryAfterMs;
      }
      throw error;
    }
    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel().catch(() => {});
      throw new CorosMcpError("upstream", `COROS MCP answered ${response.status}.`);
    }
    const raw = await response.text().catch(() => "");
    if (raw.length > MAX_RESPONSE_BYTES) {
      throw new CorosMcpError("invalid_response", "COROS reply is too large.");
    }
    const messages = parseMcpPayload(
      raw,
      response.headers.get("content-type") ?? "",
    );
    const requestId = body.id;
    if (typeof requestId === "number") {
      const byId = messages.find(
        (message): message is JsonRpcResponse =>
          isRecord(message) && message.id === requestId,
      );
      if (byId) return byId;
    }
    const shaped = messages.find(
      (message): message is JsonRpcResponse =>
        isRecord(message) && ("result" in message || "error" in message),
    );
    if (shaped) return shaped;
    throw new CorosMcpError(
      "invalid_response",
      "COROS MCP reply did not match the request.",
    );
  } finally {
    clearTimeout(timer);
  }
}

async function rpcCall(
  config: CorosMcpConfig,
  method: string,
  params: Record<string, unknown>,
  options: CorosMcpFetchOptions,
  nextId: () => number,
): Promise<unknown> {
  const response = (await postMcp(
    config,
    { jsonrpc: "2.0", id: nextId(), method, params },
    options,
  )) as JsonRpcResponse;
  if (response.error) throw rpcError(response.error);
  return response.result ?? null;
}

function toolNamesCacheKey(mcpUrl: string): string {
  return mcpUrl.trim();
}

const toolNamesCache = new Map<string, { names: string[]; expiresAt: number }>();

let rpcCounter = 0;
function nextRpcId(): number {
  rpcCounter = (rpcCounter + 1) % 1_000_000;
  return rpcCounter + 1;
}

async function initializeCorosMcp(
  config: CorosMcpConfig,
  options: CorosMcpFetchOptions,
): Promise<void> {
  await rpcCall(
    config,
    "initialize",
    {
      protocolVersion: COROS_MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "zone2.fyi", version: "1.0.0" },
    },
    options,
    nextRpcId,
  );
}

async function listToolsPages(
  config: CorosMcpConfig,
  options: CorosMcpFetchOptions,
): Promise<string[]> {
  const names: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
    const params: Record<string, unknown> = cursor ? { cursor } : {};
    const result = (await rpcCall(
      config,
      "tools/list",
      params,
      options,
      nextRpcId,
    )) as { tools?: unknown; nextCursor?: unknown } | null;
    if (result && Array.isArray(result.tools)) {
      for (const tool of result.tools) {
        if (isRecord(tool) && typeof tool.name === "string" && tool.name.trim()) {
          names.push(tool.name.trim());
        }
      }
    }
    const next =
      result && typeof result.nextCursor === "string" && result.nextCursor.trim()
        ? result.nextCursor.trim()
        : null;
    if (!next || next === cursor) break;
    cursor = next;
  }
  return names;
}

const FATAL_TOOL_LIST_KINDS = new Set([
  "unauthorized",
  "forbidden",
  "rate_limited",
  "network",
  "timeout",
]);

/** List the tool names the server offers. Falls back to an initialize call. */
export async function listCorosToolNames(
  config: CorosMcpConfig,
  options: CorosMcpFetchOptions = {},
): Promise<string[]> {
  try {
    return await listToolsPages(config, options);
  } catch (error) {
    if (!(error instanceof CorosMcpError) || error.kind !== "protocol") {
      throw error;
    }
  }
  // Stateless servers may want an initialize request before tools/list.
  try {
    await initializeCorosMcp(config, options);
  } catch (error) {
    if (error instanceof CorosMcpError && FATAL_TOOL_LIST_KINDS.has(error.kind)) {
      throw error;
    }
    throw new CorosMcpError("protocol", "COROS MCP did not list its tools.");
  }
  return listToolsPages(config, options);
}

/** Tool names that may stand in for the requested name, preferred first. */
const TOOL_ALIASES: Record<string, readonly string[]> = {
  querySportRecords: ["querySportRecords"],
  queryActivitySummary: ["queryActivitySummary"],
  queryActivityDetail: ["queryActivityDetail"],
  queryActivityLapData: ["queryActivityLapData"],
  queryTrainingSchedule: ["queryTrainingSchedule"],
  queryDailyHealthData: ["queryDailyHealthData", "queryHealthData"],
  querySleepOverview: ["querySleepOverview", "querySleepData"],
  querySleepHrv: ["querySleepHrv", "querySleepHrvData"],
  createSingleWorkout: ["createSingleWorkout"],
  createScheduledWorkout: ["createScheduledWorkout"],
  scheduleWorkout: ["scheduleWorkout"],
};

function matchesToolName(candidate: string, wanted: string): boolean {
  const lowerCandidate = candidate.toLowerCase();
  const lowerWanted = wanted.toLowerCase();
  if (lowerCandidate === lowerWanted) return true;
  for (const separator of ["__", ".", "/", ":", "_"]) {
    if (lowerCandidate.endsWith(`${separator}${lowerWanted}`)) return true;
  }
  return false;
}

/** Pick the server's name for a tool, allowing for server name prefixes. */
export function pickCorosToolName(
  names: readonly string[],
  wanted: string,
): string | null {
  for (const alias of TOOL_ALIASES[wanted] ?? [wanted]) {
    if (names.includes(alias)) return alias;
    const matches = names.filter((name) => matchesToolName(name, alias));
    if (matches.length === 0) continue;
    const corosPrefixed = matches.find((name) =>
      name.toLowerCase().includes("coros"),
    );
    return corosPrefixed ?? matches[0] ?? null;
  }
  return null;
}

async function resolveCorosToolName(
  config: CorosMcpConfig,
  wanted: string,
  options: CorosMcpFetchOptions,
): Promise<string> {
  const key = toolNamesCacheKey(config.mcpUrl);
  const now = Date.now();
  const cached = toolNamesCache.get(key);
  if (cached && cached.expiresAt > now) {
    return pickCorosToolName(cached.names, wanted) ?? wanted;
  }
  let names: string[];
  try {
    names = await listCorosToolNames(config, options);
  } catch (error) {
    if (
      error instanceof CorosMcpError &&
      (FATAL_TOOL_LIST_KINDS.has(error.kind) || error.kind === "forbidden")
    ) {
      throw error;
    }
    return wanted;
  }
  if (names.length > 0) {
    toolNamesCache.set(key, { names, expiresAt: now + TOOL_CACHE_MS });
  }
  return pickCorosToolName(names, wanted) ?? wanted;
}

async function callResolvedTool(
  config: CorosMcpConfig,
  name: string,
  args: Record<string, unknown>,
  options: CorosMcpFetchOptions,
): Promise<CorosToolResult> {
  const result = await rpcCall(
    config,
    "tools/call",
    { name, arguments: args },
    options,
    nextRpcId,
  );
  const record = isRecord(result) ? result : {};
  const content = Array.isArray(record.content) ? record.content : [];
  const parts = content
    .map((item) =>
      isRecord(item) && item.type === "text" && typeof item.text === "string"
        ? item.text
        : null,
    )
    .filter((value): value is string => value !== null);
  let text = parts.join("\n").trim();
  if (!text && record.structuredContent !== undefined) {
    text = JSON.stringify(record.structuredContent);
  }
  // Results can be a JSON string encoded twice.
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    const decoded = tryParseJson(text);
    if (typeof decoded === "string") text = decoded.trim();
  }
  const isError = record.isError === true;
  if (isError && TOOL_FAILURE_TEXT.test(text)) {
    throw new CorosMcpError("rpc", "COROS reported a tool failure.", text);
  }
  if ((isError || text.length < 600) && AUTH_TEXT.test(text)) {
    throw new CorosMcpError("unauthorized", undefined, text);
  }
  if (isError && TOOL_MISSING_TEXT.test(text)) {
    throw new CorosMcpError("protocol", "COROS does not offer this tool.", text);
  }
  if (isError && TOOL_ARGUMENT_TEXT.test(text)) {
    throw new CorosMcpError("rpc", "COROS rejected the tool arguments.", text);
  }
  const parsed = tryParseJson(text);
  const structured =
    record.structuredContent !== undefined ? record.structuredContent : parsed;
  return { text, structured, isError };
}

/** Call one COROS MCP tool, resolving prefixed tool names first. */
export async function callCorosTool(
  config: CorosMcpConfig,
  name: string,
  args: Record<string, unknown> = {},
  options: CorosMcpFetchOptions = {},
): Promise<CorosToolResult> {
  const resolved = await resolveCorosToolName(config, name, options);
  try {
    return await callResolvedTool(config, resolved, args, options);
  } catch (error) {
    if (error instanceof CorosMcpError && error.kind === "protocol") {
      // The cached tool list may be stale or a tool was renamed. Resolve once
      // more without the cache before giving up.
      toolNamesCache.delete(toolNamesCacheKey(config.mcpUrl));
      const retry = await resolveCorosToolName(config, name, options);
      if (retry !== resolved) {
        return callResolvedTool(config, retry, args, options);
      }
    }
    throw error;
  }
}

/** Test hook: forget cached tool names. */
export function clearCorosToolCache(): void {
  toolNamesCache.clear();
}
