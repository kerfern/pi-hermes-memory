import type { Api, Model, ProviderHeaders } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isMemoryChildProcess } from "./pi-child-process.ts";

export const COMMANDCODE_SESSION_HEADER = "commandcode-session-id";

function sessionHeaderError(reason: string): Error {
  return new Error(`CommandCode requires a valid ${COMMANDCODE_SESSION_HEADER} header (${reason})`);
}

function isValidSessionHeaderValue(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.trim().length === 0) return false;
  if (value !== value.trim()) return false;
  // Fetch requires a ByteString; exclude ASCII controls and DEL as well.
  return !/[^\x20-\x7e\x80-\xff]/.test(value);
}

function matchingSessionHeaders(
  source: Record<string, unknown> | undefined,
): Array<[string, unknown]> {
  const entries: Array<[string, unknown]> = [];
  for (const [key, value] of Object.entries(source ?? {})) {
    if (key.toLowerCase() === COMMANDCODE_SESSION_HEADER) entries.push([key, value]);
  }
  return entries;
}

/**
 * Pi's getAuth merges model-level headers into auth headers, so an operator
 * header appears in both sources. Deduplicate identical values only; two
 * entries within one source or conflicting values are real duplicates.
 */
function sessionHeaderEntries(
  model: Pick<Model<Api>, "headers">,
  headers: ProviderHeaders | undefined,
): Array<[string, unknown]> {
  const fromModel = matchingSessionHeaders(model.headers);
  const fromHeaders = matchingSessionHeaders(headers);
  if (fromModel.length > 1 || fromHeaders.length > 1) throw sessionHeaderError("duplicate headers");
  if (fromModel.length === 1 && fromHeaders.length === 1) {
    if (fromModel[0]![1] !== fromHeaders[0]![1]) throw sessionHeaderError("duplicate headers");
    return [fromModel[0]!];
  }
  return fromModel.length === 1 ? fromModel : fromHeaders;
}

/**
 * Returns the CommandCode session header to add, or undefined for another
 * provider or an operator-supplied header. Errors never include header values.
 */
export function commandCodeSessionHeader(
  model: Pick<Model<Api>, "provider" | "headers">,
  headers: ProviderHeaders | undefined,
  sessionId: string | undefined,
): string | undefined {
  if (model.provider !== "commandcode") return undefined;

  const entries = sessionHeaderEntries(model, headers);
  if (entries.length > 1) throw sessionHeaderError("duplicate headers");
  if (entries.length === 1) {
    const value = entries[0]![1];
    if (value === null) throw sessionHeaderError("explicitly suppressed");
    if (!isValidSessionHeaderValue(value)) throw sessionHeaderError("invalid operator value");
    return undefined;
  }

  if (sessionId === undefined) throw sessionHeaderError("missing session id");
  if (!isValidSessionHeaderValue(sessionId)) throw sessionHeaderError("invalid session id");
  return sessionId;
}

function readChildSessionId(sessionManager: { getSessionId(): string } | undefined): string | undefined {
  try {
    return sessionManager?.getSessionId() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Adds the child session's own ID to CommandCode requests in isolated memory
 * subprocesses. Registration is intentionally gated on the watchdog marker so
 * the parent extension never changes its own provider headers.
 */
export function registerMemoryChildHeaders(pi: Pick<ExtensionAPI, "on">): void {
  if (!isMemoryChildProcess()) return;
  // The 0.80 dev SDK accepts event names but predates this Pi 1.x hook.
  // Keep the newer overload local; only hosts emitting it can inject headers.
  type HeaderHandler = (event: { headers: ProviderHeaders }, ctx: ExtensionContext) => void;
  const child = pi as typeof pi & { on(event: "before_provider_headers", handler: HeaderHandler): void };
  child.on("before_provider_headers", (event, ctx) => {
    const model = ctx.model;
    if (!model || model.provider !== "commandcode") return;
    let value: string | undefined;
    try {
      value = commandCodeSessionHeader(model, event.headers, readChildSessionId(ctx.sessionManager));
    } catch (error) {
      // Pi reports hook exceptions but continues dispatch unless we abort.
      if (typeof ctx.abort === "function") ctx.abort();
      throw error;
    }
    if (value !== undefined) event.headers[COMMANDCODE_SESSION_HEADER] = value;
  });
}
