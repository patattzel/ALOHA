import crypto from "node:crypto";
import http from "node:http";
import { SsrfBlockedError, validateOutboundUrl } from "./ssrf.js";

export interface VaultReader {
  getSecret(name: string): string | null | Promise<string | null>;
}

export interface RunTokenSpec {
  runId: string;
  provider: string;
  model: string;
  dailyCapUsd: number;
}

export interface LlmProxyUpstreamUrls {
  anthropic?: string;
  openai?: string;
  openrouter?: string;
  ollama?: string;
  gemini?: string;
  custom?: string;
}

export interface LlmUsageEvent {
  runId: string;
  provider: string;
  model: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
}

export interface LlmProxyOptions {
  vault: VaultReader;
  upstreamBaseUrl?: LlmProxyUpstreamUrls;
  getDynamicUpstreams?: () => LlmProxyUpstreamUrls;
  getAllowedInternalHosts?: () => string[];
  getDailySpendUsd?: (runId: string, spec: RunTokenSpec) => number | Promise<number>;
  onUsageRecorded?: (event: LlmUsageEvent) => void | Promise<void>;
  host?: string;
  port?: number;
  requestTimeoutMs?: number;
}

export type LlmProxyServerOptions = LlmProxyOptions;

type ProxyRouteKind = "anthropic" | "openai" | "gemini";

interface ModelPricing {
  inputPerMillion: number;
  outputPerMillion: number;
}

const DEFAULT_UPSTREAMS = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com",
  openrouter: "https://openrouter.ai/api",
  ollama: "http://127.0.0.1:11434",
  gemini: "https://generativelanguage.googleapis.com"
} as const;

const MODEL_PRICING_TABLE: Array<{ match: RegExp; pricing: ModelPricing }> = [
  { match: /claude-.*opus/i, pricing: { inputPerMillion: 15, outputPerMillion: 75 } },
  { match: /claude-.*haiku/i, pricing: { inputPerMillion: 0.8, outputPerMillion: 4 } },
  { match: /claude-/i, pricing: { inputPerMillion: 3, outputPerMillion: 15 } },
  { match: /gpt-4o-mini/i, pricing: { inputPerMillion: 0.15, outputPerMillion: 0.6 } },
  { match: /gpt-4o/i, pricing: { inputPerMillion: 2.5, outputPerMillion: 10 } },
  { match: /gpt-4\.1-mini/i, pricing: { inputPerMillion: 0.4, outputPerMillion: 1.6 } },
  { match: /gpt-4\.1-nano/i, pricing: { inputPerMillion: 0.1, outputPerMillion: 0.4 } },
  { match: /gpt-4\.1/i, pricing: { inputPerMillion: 2, outputPerMillion: 8 } },
  { match: /gpt-5/i, pricing: { inputPerMillion: 2.5, outputPerMillion: 10 } },
  { match: /o3-mini|o4-mini|o1-mini/i, pricing: { inputPerMillion: 1.1, outputPerMillion: 4.4 } },
  { match: /o1|o3/i, pricing: { inputPerMillion: 10, outputPerMillion: 40 } },
  { match: /gemini-.*flash-lite/i, pricing: { inputPerMillion: 0.075, outputPerMillion: 0.3 } },
  { match: /gemini-.*flash/i, pricing: { inputPerMillion: 0.15, outputPerMillion: 0.6 } },
  { match: /gemini-.*pro/i, pricing: { inputPerMillion: 1.25, outputPerMillion: 5 } }
];

const DEFAULT_FALLBACK_PRICING: ModelPricing = {
  inputPerMillion: 2.0,
  outputPerMillion: 8.0
};

function estimateCostUsd(
  provider: string,
  model: string,
  inputTokens: number,
  outputTokens: number
): number {
  if (provider === "ollama") {
    return 0;
  }
  const entry = MODEL_PRICING_TABLE.find((item) => item.match.test(model));
  const pricing = entry ? entry.pricing : DEFAULT_FALLBACK_PRICING;
  const cost =
    (Math.max(0, inputTokens) / 1_000_000) * pricing.inputPerMillion +
    (Math.max(0, outputTokens) / 1_000_000) * pricing.outputPerMillion;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

function getUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function readRequestBody(req: http.IncomingMessage, maxBytes = 16 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      total += buf.length;
      if (total > maxBytes) {
        req.destroy(new Error("Request body exceeds maximum allowed size"));
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function writeJson(
  res: http.ServerResponse,
  statusCode: number,
  body: Record<string, unknown>
): void {
  const payload = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("content-length", Buffer.byteLength(payload));
  res.end(payload);
}

function extractBearer(authHeader: string | string[] | undefined): string | null {
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!raw) return null;
  const match = raw.match(/^\s*Bearer\s+(\S+)\s*$/i);
  return match ? match[1] : null;
}

function extractHeaderString(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function joinUpstreamUrl(baseUrl: string, suffixPath: string, searchParams: URLSearchParams): string {
  const base = new URL(baseUrl);
  const basePath = base.pathname.replace(/\/+$/, "");
  let cleanSuffix = suffixPath.startsWith("/") ? suffixPath : `/${suffixPath}`;

  if (basePath.endsWith("/v1") && (cleanSuffix === "/v1" || cleanSuffix.startsWith("/v1/"))) {
    cleanSuffix = cleanSuffix.slice(3) || "/";
  }

  base.pathname = `${basePath}${cleanSuffix}` || "/";
  const qs = searchParams.toString();
  base.search = qs ? `?${qs}` : "";
  return base.toString();
}

interface ParsedUsage {
  inputTokens: number;
  outputTokens: number;
  foundExplicit: boolean;
}

function extractUsageFromJsonObject(obj: unknown): ParsedUsage {
  if (!obj || typeof obj !== "object") {
    return { inputTokens: 0, outputTokens: 0, foundExplicit: false };
  }
  const record = obj as Record<string, unknown>;

  if (record.usage && typeof record.usage === "object") {
    const u = record.usage as Record<string, unknown>;
    const inTok =
      typeof u.input_tokens === "number"
        ? u.input_tokens
        : typeof u.prompt_tokens === "number"
          ? u.prompt_tokens
          : null;
    const outTok =
      typeof u.output_tokens === "number"
        ? u.output_tokens
        : typeof u.completion_tokens === "number"
          ? u.completion_tokens
          : null;
    if (inTok !== null || outTok !== null) {
      const cacheRead =
        typeof u.cache_read_input_tokens === "number" ? u.cache_read_input_tokens : 0;
      const cacheCreate =
        typeof u.cache_creation_input_tokens === "number" ? u.cache_creation_input_tokens : 0;
      return {
        inputTokens: (inTok ?? 0) + cacheRead + cacheCreate,
        outputTokens: outTok ?? 0,
        foundExplicit: true
      };
    }
  }

  if (record.message && typeof record.message === "object") {
    const nested = extractUsageFromJsonObject(record.message);
    if (nested.foundExplicit) {
      return nested;
    }
  }

  if (record.usageMetadata && typeof record.usageMetadata === "object") {
    const m = record.usageMetadata as Record<string, unknown>;
    const inTok = typeof m.promptTokenCount === "number" ? m.promptTokenCount : null;
    const outTok = typeof m.candidatesTokenCount === "number" ? m.candidatesTokenCount : null;
    if (inTok !== null || outTok !== null) {
      return {
        inputTokens: inTok ?? 0,
        outputTokens: outTok ?? 0,
        foundExplicit: true
      };
    }
  }

  return { inputTokens: 0, outputTokens: 0, foundExplicit: false };
}

function extractTextCharsFromSseEvent(obj: unknown): number {
  if (!obj || typeof obj !== "object") return 0;
  const r = obj as Record<string, unknown>;
  let chars = 0;
  if (r.delta && typeof r.delta === "object") {
    const d = r.delta as Record<string, unknown>;
    if (typeof d.text === "string") chars += d.text.length;
    if (typeof d.partial_json === "string") chars += d.partial_json.length;
  }
  if (Array.isArray(r.choices)) {
    for (const choice of r.choices) {
      if (choice && typeof choice === "object") {
        const c = choice as Record<string, unknown>;
        if (c.delta && typeof c.delta === "object") {
          const d = c.delta as Record<string, unknown>;
          if (typeof d.content === "string") chars += d.content.length;
        }
      }
    }
  }
  return chars;
}

export class LlmProxyServer {
  private readonly vault: VaultReader;
  private readonly upstreamBaseUrl: LlmProxyUpstreamUrls;
  private readonly getDynamicUpstreams?: () => LlmProxyUpstreamUrls;
  private readonly getAllowedInternalHosts?: () => string[];
  private readonly getDailySpendUsd?: (
    runId: string,
    spec: RunTokenSpec
  ) => number | Promise<number>;
  private readonly onUsageRecorded?: (event: LlmUsageEvent) => void | Promise<void>;
  private readonly host: string;
  private readonly requestedPort: number;
  private readonly requestTimeoutMs: number;

  private readonly tokens = new Map<string, RunTokenSpec>();
  private readonly dailySpendByDate = new Map<string, number>();
  private server: http.Server | null = null;
  private boundPort = 0;

  constructor(options: LlmProxyOptions) {
    this.vault = options.vault;
    this.upstreamBaseUrl = options.upstreamBaseUrl ?? {};
    this.getDynamicUpstreams = options.getDynamicUpstreams;
    this.getAllowedInternalHosts = options.getAllowedInternalHosts;
    this.getDailySpendUsd = options.getDailySpendUsd;
    this.onUsageRecorded = options.onUsageRecorded;
    this.host = options.host ?? "127.0.0.1";
    this.requestedPort = options.port ?? 0;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 120_000;
  }

  public mintRunToken(spec: RunTokenSpec): string {
    const token = `aloha_run_${crypto.randomBytes(16).toString("hex")}`;
    this.tokens.set(token, { ...spec });
    return token;
  }

  public revokeRunToken(token: string): boolean {
    return this.tokens.delete(token);
  }

  public getActiveTokenCount(): number {
    return this.tokens.size;
  }

  public getPort(): number {
    return this.boundPort;
  }

  public getBaseUrl(): string {
    if (!this.server || this.boundPort === 0) {
      throw new Error("LlmProxyServer is not listening");
    }
    return `http://${this.host}:${this.boundPort}`;
  }

  public async start(): Promise<{ host: string; port: number; url: string }> {
    if (this.server) {
      return { host: this.host, port: this.boundPort, url: this.getBaseUrl() };
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res).catch((err) => {
        if (!res.headersSent) {
          const message = err instanceof Error ? err.message : "Internal proxy error";
          writeJson(res, 502, { error: { type: "proxy_error", message } });
        } else {
          res.destroy();
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.off("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(this.requestedPort, this.host);
    });

    const addr = server.address();
    if (!addr || typeof addr === "string") {
      server.close();
      throw new Error("Unexpected address type from LlmProxyServer");
    }

    this.server = server;
    this.boundPort = addr.port;
    return {
      host: this.host,
      port: this.boundPort,
      url: this.getBaseUrl()
    };
  }

  public async stop(): Promise<void> {
    this.tokens.clear();
    if (!this.server) {
      return;
    }
    const srv = this.server;
    this.server = null;
    this.boundPort = 0;
    await new Promise<void>((resolve, reject) => {
      srv.close((err) => (err ? reject(err) : resolve()));
    });
  }

  private hasUnsafeSuffixPath(suffixPath: string): boolean {
    if (suffixPath.includes("..") || suffixPath.includes("\\") || suffixPath.includes("\0")) {
      return true;
    }
    try {
      const decoded = decodeURIComponent(suffixPath);
      if (decoded.includes("..") || decoded.includes("\\") || decoded.includes("\0")) {
        return true;
      }
    } catch {
      return true;
    }
    return false;
  }

  private isAllowedInferencePath(routeKind: ProxyRouteKind, suffixPath: string): boolean {
    const clean = suffixPath.replace(/\/+$/, "") || "/";
    if (routeKind === "openai") {
      return (
        clean === "/v1/chat/completions" ||
        clean === "/v1/completions" ||
        clean === "/v1/responses" ||
        clean.startsWith("/v1/responses/") ||
        clean === "/v1/embeddings" ||
        clean === "/v1/models" ||
        clean.startsWith("/v1/models/") ||
        clean === "/chat/completions" ||
        clean === "/responses" ||
        clean === "/models" ||
        clean === "/api/chat" ||
        clean === "/api/generate" ||
        clean === "/api/tags" ||
        clean === "/api/embeddings"
      );
    }
    if (routeKind === "anthropic") {
      return (
        clean === "/v1/messages" ||
        clean.startsWith("/v1/messages/") ||
        clean === "/v1/complete" ||
        clean === "/v1/models" ||
        clean.startsWith("/v1/models/")
      );
    }
    if (routeKind === "gemini") {
      return (
        clean === "/v1beta/models" ||
        clean.startsWith("/v1beta/models/") ||
        clean === "/v1/models" ||
        clean.startsWith("/v1/models/")
      );
    }
    return false;
  }

  private resolveRouteAndToken(
    req: http.IncomingMessage,
    parsedUrl: URL
  ): { routeKind: ProxyRouteKind; suffixPath: string; token: string | null } | null {
    const pathname = parsedUrl.pathname;

    if (pathname === "/anthropic" || pathname.startsWith("/anthropic/")) {
      const suffixPath = pathname.slice("/anthropic".length) || "/";
      const token =
        extractHeaderString(req.headers["x-api-key"]) ??
        extractBearer(req.headers["authorization"]);
      return { routeKind: "anthropic", suffixPath, token };
    }

    if (pathname === "/openai" || pathname.startsWith("/openai/")) {
      const suffixPath = pathname.slice("/openai".length) || "/";
      const token = extractBearer(req.headers["authorization"]);
      return { routeKind: "openai", suffixPath, token };
    }

    if (pathname === "/gemini" || pathname.startsWith("/gemini/")) {
      const suffixPath = pathname.slice("/gemini".length) || "/";
      const token =
        extractHeaderString(req.headers["x-goog-api-key"]) ??
        parsedUrl.searchParams.get("key") ??
        extractBearer(req.headers["authorization"]);
      return { routeKind: "gemini", suffixPath, token };
    }

    return null;
  }

  private getExpectedRouteKind(provider: string): ProxyRouteKind | null {
    const normalized = provider.trim().toLowerCase();
    if (normalized === "anthropic") return "anthropic";
    if (normalized === "gemini") return "gemini";
    if (
      normalized === "openai" ||
      normalized === "openrouter" ||
      normalized === "ollama" ||
      normalized === "custom"
    ) {
      return "openai";
    }
    return null;
  }

  private async resolveUpstreamTarget(
    routeKind: ProxyRouteKind,
    spec: RunTokenSpec,
    suffixPath: string,
    searchParams: URLSearchParams
  ): Promise<{
    targetUrl: string;
    injectHeaderName?: string;
    injectHeaderValue?: string;
  }> {
    const dynamicUpstreams = this.getDynamicUpstreams?.();
    const allowedInternalHosts = this.getAllowedInternalHosts?.() ?? [];

    if (routeKind === "anthropic") {
      const dynamicBase = dynamicUpstreams?.anthropic?.trim();
      if (dynamicBase) {
        await validateOutboundUrl(dynamicBase, allowedInternalHosts);
      }
      const base = dynamicBase || this.upstreamBaseUrl.anthropic || DEFAULT_UPSTREAMS.anthropic;
      const secret = await Promise.resolve(this.vault.getSecret("ANTHROPIC_API_KEY"));
      if (!secret) {
        throw new Error("Missing ANTHROPIC_API_KEY in Vault");
      }
      return {
        targetUrl: joinUpstreamUrl(base, suffixPath, searchParams),
        injectHeaderName: "x-api-key",
        injectHeaderValue: secret
      };
    }

    if (routeKind === "gemini") {
      const dynamicBase = dynamicUpstreams?.gemini?.trim();
      if (dynamicBase) {
        await validateOutboundUrl(dynamicBase, allowedInternalHosts);
      }
      const base = dynamicBase || this.upstreamBaseUrl.gemini || DEFAULT_UPSTREAMS.gemini;
      const secret = await Promise.resolve(this.vault.getSecret("GEMINI_API_KEY"));
      if (!secret) {
        throw new Error("Missing GEMINI_API_KEY in Vault");
      }
      const cleanParams = new URLSearchParams(searchParams);
      cleanParams.delete("key");
      return {
        targetUrl: joinUpstreamUrl(base, suffixPath, cleanParams),
        injectHeaderName: "x-goog-api-key",
        injectHeaderValue: secret
      };
    }

    // /openai/* supports openai, openrouter, ollama, and custom OpenAI-compatible endpoints
    const provider = spec.provider.trim().toLowerCase();
    if (provider === "ollama") {
      const dynamicBase = dynamicUpstreams?.ollama?.trim();
      let base: string;
      if (dynamicBase) {
        await validateOutboundUrl(dynamicBase, allowedInternalHosts);
        base = dynamicBase;
      } else {
        base = this.upstreamBaseUrl.ollama ?? DEFAULT_UPSTREAMS.ollama;
      }
      return {
        targetUrl: joinUpstreamUrl(base, suffixPath, searchParams)
      };
    }

    if (provider === "openrouter") {
      const dynamicBase = dynamicUpstreams?.openrouter?.trim();
      if (dynamicBase) {
        await validateOutboundUrl(dynamicBase, allowedInternalHosts);
      }
      const base = dynamicBase || this.upstreamBaseUrl.openrouter || DEFAULT_UPSTREAMS.openrouter;
      const secret = await Promise.resolve(this.vault.getSecret("OPENROUTER_API_KEY"));
      if (!secret) {
        throw new Error("Missing OPENROUTER_API_KEY in Vault");
      }
      return {
        targetUrl: joinUpstreamUrl(base, suffixPath, searchParams),
        injectHeaderName: "authorization",
        injectHeaderValue: `Bearer ${secret}`
      };
    }

    if (provider === "custom") {
      const dynamicBase = dynamicUpstreams?.custom?.trim();
      let base: string;
      if (dynamicBase) {
        await validateOutboundUrl(dynamicBase, allowedInternalHosts);
        base = dynamicBase;
      } else {
        base =
          this.upstreamBaseUrl.custom ??
          this.upstreamBaseUrl.openai ??
          DEFAULT_UPSTREAMS.openai;
      }
      const secret =
        (await Promise.resolve(this.vault.getSecret("CUSTOM_API_KEY"))) ??
        (await Promise.resolve(this.vault.getSecret("OPENAI_API_KEY")));
      return {
        targetUrl: joinUpstreamUrl(base, suffixPath, searchParams),
        ...(secret
          ? { injectHeaderName: "authorization", injectHeaderValue: `Bearer ${secret}` }
          : {})
      };
    }

    const dynamicBase = dynamicUpstreams?.openai?.trim();
    if (dynamicBase) {
      await validateOutboundUrl(dynamicBase, allowedInternalHosts);
    }
    const base = dynamicBase || this.upstreamBaseUrl.openai || DEFAULT_UPSTREAMS.openai;
    const secret = await Promise.resolve(this.vault.getSecret("OPENAI_API_KEY"));
    if (!secret) {
      throw new Error("Missing OPENAI_API_KEY in Vault");
    }
    return {
      targetUrl: joinUpstreamUrl(base, suffixPath, searchParams),
      injectHeaderName: "authorization",
      injectHeaderValue: `Bearer ${secret}`
    };
  }

  private async recordUsage(event: LlmUsageEvent): Promise<void> {
    const dateKey = getUtcDateKey();
    const prev = this.dailySpendByDate.get(dateKey) ?? 0;
    this.dailySpendByDate.set(dateKey, prev + event.costUsd);

    if (this.onUsageRecorded) {
      try {
        await this.onUsageRecorded(event);
      } catch {
        // Never allow telemetry callback errors to break proxy response handling
      }
    }
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const rawUrl = req.url ?? "/";
    const rawPath = rawUrl.split(/[?#]/)[0] ?? "/";
    for (const prefix of ["/anthropic", "/openai", "/gemini"]) {
      if (rawPath === prefix || rawPath.startsWith(`${prefix}/`)) {
        const rawSuffix = rawPath.slice(prefix.length) || "/";
        if (this.hasUnsafeSuffixPath(rawSuffix)) {
          writeJson(res, 400, {
            error: { type: "invalid_path", message: "Invalid proxy request path" }
          });
          return;
        }
        break;
      }
    }

    const parsedUrl = new URL(rawUrl, "http://127.0.0.1");
    const route = this.resolveRouteAndToken(req, parsedUrl);
    if (!route) {
      writeJson(res, 404, {
        error: { type: "not_found", message: `Unknown proxy route: ${parsedUrl.pathname}` }
      });
      return;
    }

    if (this.hasUnsafeSuffixPath(route.suffixPath) || !this.isAllowedInferencePath(route.routeKind, route.suffixPath)) {
      writeJson(res, 400, {
        error: { type: "invalid_path", message: "Disallowed or unsafe upstream proxy path" }
      });
      return;
    }

    if (!route.token || !route.token.startsWith("aloha_run_")) {
      writeJson(res, 401, {
        error: { type: "authentication_error", message: "Missing ALOHA ephemeral run token" }
      });
      return;
    }

    const spec = this.tokens.get(route.token);
    if (!spec) {
      writeJson(res, 401, {
        error: { type: "authentication_error", message: "Invalid or revoked ALOHA run token" }
      });
      return;
    }

    const expectedRouteKind = this.getExpectedRouteKind(spec.provider);
    if (expectedRouteKind !== route.routeKind) {
      writeJson(res, 403, {
        error: {
          type: "provider_route_mismatch",
          message: `Run token for provider "${spec.provider}" is not permitted on /${route.routeKind} route`
        }
      });
      return;
    }

    const currentDailySpend = this.getDailySpendUsd
      ? await this.getDailySpendUsd(spec.runId, spec)
      : (this.dailySpendByDate.get(getUtcDateKey()) ?? 0);

    if (currentDailySpend >= spec.dailyCapUsd) {
      writeJson(res, 429, {
        error: {
          type: "budget_exceeded",
          message: `Daily AI spend cap ($${spec.dailyCapUsd.toFixed(2)}) reached ($${currentDailySpend.toFixed(4)} spent today)`
        }
      });
      return;
    }

    const bodyBuffer = await readRequestBody(req);
    let model = spec.model;
    if (route.routeKind === "gemini") {
      const modelMatch = route.suffixPath.match(/\/models\/([^/:]+)/);
      if (modelMatch?.[1]) {
        model = decodeURIComponent(modelMatch[1]);
      }
    }
    if (bodyBuffer.length > 0) {
      try {
        const parsedReq = JSON.parse(bodyBuffer.toString("utf8")) as { model?: unknown };
        if (typeof parsedReq.model === "string" && parsedReq.model.trim().length > 0) {
          model = parsedReq.model.trim();
        }
      } catch {
        // Non-JSON or malformed request body; forward as-is
      }
    }

    let upstreamTarget: Awaited<ReturnType<LlmProxyServer["resolveUpstreamTarget"]>>;
    try {
      upstreamTarget = await this.resolveUpstreamTarget(
        route.routeKind,
        spec,
        route.suffixPath,
        parsedUrl.searchParams
      );
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        writeJson(res, 403, {
          error: { type: "ssrf_blocked", code: err.code, message: err.message }
        });
        return;
      }
      const message = err instanceof Error ? err.message : "Missing provider configuration";
      writeJson(res, 503, { error: { type: "configuration_error", message } });
      return;
    }

    const forwardHeaders: Record<string, string> = {};
    for (const [key, val] of Object.entries(req.headers)) {
      if (val === undefined) continue;
      const lower = key.toLowerCase();
      if (
        lower === "host" ||
        lower === "connection" ||
        lower === "keep-alive" ||
        lower === "transfer-encoding" ||
        lower === "content-length" ||
        lower === "accept-encoding" ||
        lower === "authorization" ||
        lower === "x-api-key" ||
        lower === "x-goog-api-key"
      ) {
        continue;
      }
      forwardHeaders[key] = Array.isArray(val) ? val.join(", ") : val;
    }

    if (upstreamTarget.injectHeaderName && upstreamTarget.injectHeaderValue !== undefined) {
      forwardHeaders[upstreamTarget.injectHeaderName] = upstreamTarget.injectHeaderValue;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error("Upstream LLM request timed out"));
    }, this.requestTimeoutMs);
    const onClientClose = () => {
      if (!res.writableEnded) {
        controller.abort(new Error("Client closed connection"));
      }
    };
    res.on("close", onClientClose);

    try {
      const method = (req.method ?? "POST").toUpperCase();
      const upstreamRes = await fetch(upstreamTarget.targetUrl, {
        method,
        headers: forwardHeaders,
        body: method !== "GET" && method !== "HEAD" && bodyBuffer.length > 0 ? new Uint8Array(bodyBuffer) : undefined,
        redirect: "manual",
        signal: controller.signal
      });

      res.statusCode = upstreamRes.status;
      upstreamRes.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (
          lower === "transfer-encoding" ||
          lower === "connection" ||
          lower === "keep-alive" ||
          lower === "content-encoding" ||
          lower === "content-length"
        ) {
          return;
        }
        res.setHeader(key, value);
      });

      const contentType = (upstreamRes.headers.get("content-type") ?? "").toLowerCase();
      const isStream = contentType.includes("text/event-stream");

      if (isStream && upstreamRes.body) {
        let explicitInputTokens = 0;
        let explicitOutputTokens = 0;
        let foundExplicitUsage = false;
        let streamedBytes = 0;
        let streamedTextChars = 0;
        let sseBuffer = "";

        const reader = upstreamRes.body.getReader();
        const decoder = new TextDecoder();

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;

            const chunkBuf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
            streamedBytes += chunkBuf.length;
            res.write(chunkBuf);

            sseBuffer += decoder.decode(chunkBuf, { stream: true });
            const lines = sseBuffer.split(/\r?\n/);
            sseBuffer = lines.pop() ?? "";
            for (const line of lines) {
              if (!line.startsWith("data:")) continue;
              const dataStr = line.slice(5).trim();
              if (!dataStr || dataStr === "[DONE]") continue;
              try {
                const evt = JSON.parse(dataStr) as unknown;
                streamedTextChars += extractTextCharsFromSseEvent(evt);
                const usage = extractUsageFromJsonObject(evt);
                if (usage.foundExplicit) {
                  foundExplicitUsage = true;
                  if (usage.inputTokens > 0) explicitInputTokens = usage.inputTokens;
                  if (usage.outputTokens > 0) explicitOutputTokens = usage.outputTokens;
                }
              } catch {
                // Ignore partial/non-JSON SSE frames
              }
            }
          }
        } finally {
          reader.releaseLock();
          res.end();
        }

        if (foundExplicitUsage || upstreamRes.ok) {
          const inputTokens = foundExplicitUsage
            ? explicitInputTokens
            : Math.max(1, Math.ceil(bodyBuffer.length / 4));
          const outputTokens = foundExplicitUsage
            ? explicitOutputTokens
            : Math.max(1, Math.ceil((streamedTextChars > 0 ? streamedTextChars : streamedBytes) / 4));
          const costUsd = estimateCostUsd(spec.provider, model, inputTokens, outputTokens);

          await this.recordUsage({
            runId: spec.runId,
            provider: spec.provider,
            model,
            inputTokens,
            outputTokens,
            costUsd
          });
        }
        return;
      }

      const resBuf = Buffer.from(await upstreamRes.arrayBuffer());
      res.setHeader("content-length", resBuf.length);
      res.end(resBuf);

      if (contentType.includes("application/json") || resBuf.length > 0) {
        try {
          const parsedRes = JSON.parse(resBuf.toString("utf8")) as unknown;
          const usage = extractUsageFromJsonObject(parsedRes);
          if (usage.foundExplicit) {
            const costUsd = estimateCostUsd(
              spec.provider,
              model,
              usage.inputTokens,
              usage.outputTokens
            );
            await this.recordUsage({
              runId: spec.runId,
              provider: spec.provider,
              model,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              costUsd
            });
          }
        } catch {
          // Non-JSON upstream response
        }
      }
    } finally {
      res.off("close", onClientClose);
      clearTimeout(timer);
    }
  }
}
