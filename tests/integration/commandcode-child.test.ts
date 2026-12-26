import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerMemoryChildHeaders } from "../../src/handlers/commandcode-session.js";
import { execChildPrompt } from "../../src/handlers/pi-child-process.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OWN_EXTENSION = path.join(REPO_ROOT, "src/index.ts");
// The 0.80 dev CLI does not emit before_provider_headers. Use only an
// explicitly selected SDK or the managed host, never the dev dependency.
function resolveTestCli(): string | undefined {
  const sdk = process.env.PI_ROUTE_TEST_SDK;
  if (sdk) return path.resolve(sdk, "dist/cli.js");
  const root = process.env.PI_MANAGED_INSTALL_ROOT;
  if (root) {
    const version = readFileSync(path.join(root, "current-version"), "utf8").trim();
    assert.match(version, /^\d+\.\d+\.\d+[-+.\w]*$/);
    return path.resolve(root, "releases", version, "node_modules/@earendil-works/pi-coding-agent/dist/cli.js");
  }
  return undefined;
}
const PI_CLI = resolveTestCli();
const sdkTest = {
  timeout: 60000,
  skip: PI_CLI ? false : "Set PI_ROUTE_TEST_SDK to a Pi 1.x package directory or provide PI_MANAGED_INSTALL_ROOT",
};

interface SeenRequest {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: any;
}

function sseText(res: http.ServerResponse, text: string): void {
  const base = {
    id: "chatcmpl-commandcode-child",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "deepseek/deepseek-v4.1-flash",
  };
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "close",
  });
  res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}

function sseMemoryToolCall(res: http.ServerResponse): void {
  const base = {
    id: "chatcmpl-commandcode-child",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "deepseek/deepseek-v4.1-flash",
  };
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "close",
  });
  res.write(`data: ${JSON.stringify({
    ...base,
    choices: [{
      index: 0,
      delta: {
        role: "assistant",
        tool_calls: [{
          index: 0,
          id: "call_child_memory",
          type: "function",
          function: {
            name: "memory_add",
            arguments: JSON.stringify({ target: "memory", content: "child session probe" }),
          },
        }],
      },
      finish_reason: null,
    }],
  })}\n\n`);
  res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] })}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}

function isSafeSessionHeader(value: unknown): value is string {
  return typeof value === "string"
    && value.trim().length > 0
    && value === value.trim()
    && !/[^\x20-\x7e\x80-\xff]/.test(value);
}

async function startGateway(): Promise<{
  url: string;
  seen: SeenRequest[];
  close: () => Promise<void>;
}> {
  const seen: SeenRequest[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      let parsedBody: any = undefined;
      try { parsedBody = body ? JSON.parse(body) : undefined; } catch {}
      seen.push({ path: req.url ?? "", headers: req.headers, body: parsedBody });
      if (req.method !== "POST") {
        res.writeHead(404);
        res.end();
        return;
      }
      if (req.url === "/commandcode/v1/chat/completions") {
        const sessionId = req.headers["commandcode-session-id"];
        if (!isSafeSessionHeader(sessionId)) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "session_id_required", type: "invalid_request_error" } }));
          return;
        }
        if (seen.filter((entry) => entry.path === "/commandcode/v1/chat/completions").length === 1) {
          sseMemoryToolCall(res);
        } else {
          sseText(res, "ok");
        }
        return;
      }
      if (req.url === "/other/v1/chat/completions") {
        sseText(res, "other ok");
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return {
    url: `http://127.0.0.1:${address.port}`,
    seen,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function runChild(options: {
  modelRef: string;
  baseUrl: string;
}): Promise<{
  code: number;
  stdout: string;
  stderr: string;
  childArgs: string[];
  promptPath: string;
}> {
  const cli = PI_CLI;
  assert.ok(cli);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "commandcode-child-test-"));
  const agentDir = path.join(temp, "agent");
  const binDir = path.join(temp, "bin");
  await fs.mkdir(agentDir, { recursive: true });
  await fs.mkdir(binDir, { recursive: true });
  await fs.writeFile(path.join(agentDir, "models.json"), JSON.stringify({
    providers: {
      commandcode: {
        baseUrl: `${options.baseUrl}/commandcode/v1`,
        api: "openai-completions",
        apiKey: "test-key",
        models: [{
          id: "deepseek/deepseek-v4.1-flash",
          name: "DeepSeek",
          reasoning: false,
          input: ["text"],
          contextWindow: 128000,
          maxTokens: 4096,
        }],
      },
      other: {
        baseUrl: `${options.baseUrl}/other/v1`,
        api: "openai-completions",
        apiKey: "test-key",
        models: [{
          id: "test-model",
          name: "Other",
          reasoning: false,
          input: ["text"],
          contextWindow: 128000,
          maxTokens: 4096,
        }],
      },
    },
  }));
  await fs.writeFile(path.join(agentDir, "hermes-memory-config.json"), JSON.stringify({
    reviewEnabled: false,
    flushOnShutdown: false,
    correctionDetection: false,
    skillsEnabled: false,
    standingInstructionsEnabled: false,
    autoConsolidate: false,
  }));
  await fs.writeFile(path.join(agentDir, "settings.json"), JSON.stringify({ packages: [] }));
  await fs.writeFile(path.join(agentDir, "mcp.json"), JSON.stringify({}));
  const shim = `#!/bin/sh\nexec "$TEST_NODE" "$TEST_PI_CLI" "$@"\n`;
  await fs.writeFile(path.join(binDir, "pi"), shim, { mode: 0o755 });
  const env: NodeJS.ProcessEnv = {
    TEST_NODE: process.execPath,
    TEST_PI_CLI: cli,
    HOME: temp,
    USERPROFILE: temp,
    PATH: process.platform === "win32" ? binDir : `${binDir}:/usr/bin:/bin:/usr/sbin:/sbin`,
    TMPDIR: os.tmpdir(),
    PI_CODING_AGENT_DIR: agentDir,
    PI_OFFLINE: "1",
  };
  let childArgs: string[] = [];
  let promptPath = "";
  const pi = {
    async exec(command: string, args: string[], execOptions: { cwd?: string }) {
      // Windows resolves the dev CLI directly instead of using the PATH shim.
      if (process.platform === "win32") {
        assert.equal(args[3], process.execPath);
        assert.equal(path.basename(args[4]!), "cli.js");
        args = [...args.slice(0, 4), cli, ...args.slice(5)];
      }
      childArgs = args.slice(4);
      const promptArg = childArgs.at(-1) ?? "";
      promptPath = promptArg.startsWith("@") ? promptArg.slice(1) : "";
      if (promptPath) {
        const stat = await fs.stat(promptPath);
        if (process.platform !== "win32") assert.equal(stat.mode & 0o777, 0o600);
      }
      return await new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
        const child = spawn(command, args, {
          cwd: execOptions.cwd ?? temp,
          env,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => { stdout += chunk; });
        child.stderr.on("data", (chunk) => { stderr += chunk; });
        child.on("error", reject);
        child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
      });
    },
  };
  try {
    const result = await execChildPrompt(pi as any, "hello", {
      llmModelOverride: options.modelRef,
      llmFallbackModels: [],
      llmThinkingOverride: "off",
      llmAllowImplicitFallback: false,
      childExtensionPaths: [],
    }, { cwd: temp, timeoutMs: 30000, retryWithoutOverrides: false });
    if (promptPath) {
      await assert.rejects(fs.access(promptPath));
    }
    return { ...result, childArgs, promptPath };
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

describe("CommandCode memory child session headers", () => {
  it("sends one child-owned session header across every request in -p --no-session mode", sdkTest, async () => {
    const gateway = await startGateway();
    try {
      const result = await runChild({
        modelRef: "commandcode/deepseek/deepseek-v4.1-flash",
        baseUrl: gateway.url,
      });
      assert.equal(result.code, 0, `child failed: ${result.stderr}`);
      assert.match(result.stdout, /ok/);
      assert.equal(gateway.seen.length, 2, `expected tool call + final response, got ${JSON.stringify(gateway.seen)}`);
      const sessionIds = gateway.seen.map((entry) => entry.headers["commandcode-session-id"]);
      assert.ok(sessionIds.every(isSafeSessionHeader));
      assert.equal(sessionIds[0], sessionIds[1]);
      assert.equal(gateway.seen[0]!.body?.model, "deepseek/deepseek-v4.1-flash");
      assert.ok(gateway.seen.every((entry) => !entry.path.includes("/go/")));
      assert.equal(gateway.seen[0]!.headers.authorization, "Bearer test-key");
      assert.equal(gateway.seen[0]!.headers["x-opencode-session"], undefined);
      assert.ok(result.childArgs.includes("-p"));
      assert.ok(result.childArgs.includes("--no-session"));
      assert.ok(result.childArgs.includes("--no-extensions"));
      assert.ok(result.childArgs.includes(OWN_EXTENSION));
      assert.equal(result.childArgs[result.childArgs.indexOf("--model") + 1], "commandcode/deepseek/deepseek-v4.1-flash");
      assert.equal(result.childArgs[result.childArgs.indexOf("--thinking") + 1], "off");
      assert.equal(result.childArgs[result.childArgs.indexOf("--tools") + 1], "memory_add,memory_replace,memory_remove");
      assert.equal(result.childArgs[result.childArgs.indexOf("--exclude-tools") + 1], "mcp__*");

      const second = await runChild({
        modelRef: "commandcode/deepseek/deepseek-v4.1-flash",
        baseUrl: gateway.url,
      });
      assert.equal(second.code, 0, `second child failed: ${second.stderr}`);
      const secondSessionId = gateway.seen.at(-1)!.headers["commandcode-session-id"];
      assert.ok(isSafeSessionHeader(secondSessionId));
      assert.notEqual(secondSessionId, sessionIds[0]);
    } finally {
      await gateway.close();
    }
  });

  it("leaves non-CommandCode provider requests untouched", sdkTest, async () => {
    const gateway = await startGateway();
    try {
      const result = await runChild({ modelRef: "other/test-model", baseUrl: gateway.url });
      assert.equal(result.code, 0, `child failed: ${result.stderr}`);
      assert.match(result.stdout, /other ok/);
      assert.equal(gateway.seen.length, 1);
      assert.equal(gateway.seen[0]!.headers["commandcode-session-id"], undefined);
    } finally {
      await gateway.close();
    }
  });

  it("aborts invalid CommandCode sessions through Pi's real header dispatcher", sdkTest, async () => {
    assert.ok(PI_CLI);
    const core = path.join(path.dirname(PI_CLI), "core");
    const { createExtensionRuntime, ExtensionRunner, loadExtensionFromFactory } = await import(
      pathToFileURL(path.join(core, "extensions/index.js")).href
    );
    const { createEventBus } = await import(pathToFileURL(path.join(core, "event-bus.js")).href);
    const runtime = createExtensionRuntime();
    const previous = process.env.PI_HERMES_MEMORY_CHILD;
    process.env.PI_HERMES_MEMORY_CHILD = "1";
    try {
      const extension = await loadExtensionFromFactory(registerMemoryChildHeaders, REPO_ROOT, createEventBus(), runtime);
      let sessionId = "ses_child";
      let provider = "commandcode";
      let aborts = 0;
      const errors: string[] = [];
      const runner = new ExtensionRunner([extension], runtime, REPO_ROOT, { getSessionId: () => sessionId }, {});
      runner.bindCore({}, { getModel: () => ({ provider }), abort: () => { aborts++; } });
      runner.onError(({ error }: { error: string }) => errors.push(error));

      assert.deepStrictEqual(await runner.emitBeforeProviderHeaders({}), { "commandcode-session-id": sessionId });
      assert.equal(aborts, 0);
      assert.deepStrictEqual(errors, []);

      for (const [id, headers, reason] of [
        ["", {}, "missing session id"],
        ["ses\nsecret", {}, "invalid session id"],
        ["test-Ā", {}, "invalid session id"],
        ["ses_child", { "commandcode-session-id": null }, "explicitly suppressed"],
        ["ses_child", { "CommandCode-Session-Id": "secret", "commandcode-session-id": "other" }, "duplicate headers"],
        ["ses_child", { "CommandCode-Session-Id": "secret-😀" }, "invalid operator value"],
      ] as const) {
        sessionId = id;
        const result = await runner.emitBeforeProviderHeaders({ ...headers });
        assert.equal(aborts, 1, reason);
        assert.deepStrictEqual(result, headers);
        assert.deepStrictEqual(errors, [`CommandCode requires a valid commandcode-session-id header (${reason})`]);
        aborts = 0;
        errors.length = 0;
      }

      provider = "other";
      sessionId = "";
      assert.deepStrictEqual(await runner.emitBeforeProviderHeaders({}), {});
      assert.equal(aborts, 0);
      assert.deepStrictEqual(errors, []);
    } finally {
      if (previous === undefined) delete process.env.PI_HERMES_MEMORY_CHILD;
      else process.env.PI_HERMES_MEMORY_CHILD = previous;
    }
  });

  it("registers the hook only for a watchdog-marked memory child", () => {
    const previous = process.env.PI_HERMES_MEMORY_CHILD;
    const registrations: Array<{ event: string; handler: (event: any, ctx: any) => void }> = [];
    const pi = {
      on(event: "before_provider_headers", handler: (event: any, ctx: any) => void) {
        registrations.push({ event, handler });
        return () => {};
      },
    };
    try {
      delete process.env.PI_HERMES_MEMORY_CHILD;
      registerMemoryChildHeaders(pi);
      assert.equal(registrations.length, 0);

      process.env.PI_HERMES_MEMORY_CHILD = "1";
      registerMemoryChildHeaders(pi);
      assert.equal(registrations.length, 1);
      assert.equal(registrations[0]!.event, "before_provider_headers");
    } finally {
      if (previous === undefined) delete process.env.PI_HERMES_MEMORY_CHILD;
      else process.env.PI_HERMES_MEMORY_CHILD = previous;
    }
  });

  it("adds the child's own session ID and honors explicit operator values", () => {
    const previous = process.env.PI_HERMES_MEMORY_CHILD;
    process.env.PI_HERMES_MEMORY_CHILD = "1";
    try {
      let handler: ((event: any, ctx: any) => void) | undefined;
      const pi = {
        on(_event: "before_provider_headers", candidate: (event: any, ctx: any) => void) {
          handler = candidate;
          return () => {};
        },
      };
      registerMemoryChildHeaders(pi);
      assert.ok(handler);

      const event = { headers: {} as Record<string, string | null> };
      handler(event, {
        model: { provider: "commandcode", headers: undefined },
        sessionManager: { getSessionId: () => "ses_child" },
      });
      assert.deepStrictEqual(event.headers, { "commandcode-session-id": "ses_child" });

      const operatorEvent = { headers: {} as Record<string, string | null> };
      handler(operatorEvent, {
        model: { provider: "commandcode", headers: { "CommandCode-Session-Id": "operator" } },
        sessionManager: { getSessionId: () => "ses_child" },
      });
      assert.deepStrictEqual(operatorEvent.headers, {});

      const authHeaderEvent = { headers: { "commandcode-session-id": "operator" } as Record<string, string | null> };
      handler(authHeaderEvent, {
        model: { provider: "commandcode", headers: undefined },
        sessionManager: { getSessionId: () => "ses_child" },
      });
      assert.deepStrictEqual(authHeaderEvent.headers, { "commandcode-session-id": "operator" });

      const otherEvent = { headers: {} as Record<string, string | null> };
      handler(otherEvent, {
        model: { provider: "other", headers: undefined },
        sessionManager: { getSessionId: () => "ses_child" },
      });
      assert.deepStrictEqual(otherEvent.headers, {});
    } finally {
      if (previous === undefined) delete process.env.PI_HERMES_MEMORY_CHILD;
      else process.env.PI_HERMES_MEMORY_CHILD = previous;
    }
  });

  it("rejects missing, invalid, suppressed, and duplicate session IDs in the hook", () => {
    const previous = process.env.PI_HERMES_MEMORY_CHILD;
    process.env.PI_HERMES_MEMORY_CHILD = "1";
    try {
      let handler: ((event: any, ctx: any) => void) | undefined;
      const pi = {
        on(_event: "before_provider_headers", candidate: (event: any, ctx: any) => void) {
          handler = candidate;
          return () => {};
        },
      };
      registerMemoryChildHeaders(pi);
      assert.ok(handler);

      const call = (model: any, sessionManager: any, headers: Record<string, string | null> = {}) => {
        const event = { headers };
        handler!(event, { model, sessionManager });
        return event.headers;
      };

      assert.throws(
        () => call({ provider: "commandcode", headers: undefined }, { getSessionId: () => "" }),
        /missing session id/,
      );
      assert.throws(
        () => call({ provider: "commandcode", headers: undefined }, { getSessionId: () => { throw new Error("closed"); } }),
        /missing session id/,
      );
      assert.throws(
        () => call({ provider: "commandcode", headers: undefined }, { getSessionId: () => "ses\nchild" }),
        /invalid session id/,
      );
      assert.throws(
        () => call({ provider: "commandcode", headers: { "commandcode-session-id": null } }, { getSessionId: () => "ses_child" }),
        /suppressed/,
      );
      assert.throws(
        () => call(
          { provider: "commandcode", headers: undefined },
          { getSessionId: () => "ses_child" },
          { "CommandCode-Session-Id": "one", "commandcode-session-id": "two" },
        ),
        /duplicate/,
      );
    } finally {
      if (previous === undefined) delete process.env.PI_HERMES_MEMORY_CHILD;
      else process.env.PI_HERMES_MEMORY_CHILD = previous;
    }
  });
});
