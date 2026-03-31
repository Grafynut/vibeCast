type RateLimitEntry = {
  count: number;
  resetAt: number;
};

declare global {
  var __watchPartyRateLimitMap: Map<string, RateLimitEntry> | undefined;
}

function getRateLimitState(): Map<string, RateLimitEntry> {
  if (!globalThis.__watchPartyRateLimitMap) {
    globalThis.__watchPartyRateLimitMap = new Map<string, RateLimitEntry>();
  }
  return globalThis.__watchPartyRateLimitMap;
}

function parseAllowedOrigins(): string[] {
  return (process.env.WATCH_PARTY_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function corsHeaders(request?: Request): HeadersInit {
  const origin = request?.headers.get("origin")?.trim() ?? "";
  if (!origin) return {};

  const allowedOrigins = parseAllowedOrigins();
  const requestOrigin = request ? new URL(request.url).origin : "";
  const isAllowed = allowedOrigins.length
    ? allowedOrigins.includes(origin)
    : origin === requestOrigin;

  if (!isAllowed) return {};

  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-WatchParty-Token",
    Vary: "Origin",
  };
}

function securityHeaders(): HeadersInit {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
}

export function jsonResponse(
  payload: unknown,
  status = 200,
  headers: HeadersInit = {},
  request?: Request,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...securityHeaders(),
      ...corsHeaders(request),
      ...headers,
    },
  });
}

export function optionsResponse(request?: Request): Response {
  return new Response(null, {
    status: 204,
    headers: {
      ...securityHeaders(),
      ...corsHeaders(request),
    },
  });
}

function extractClientIp(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  return "unknown";
}

export function rateLimit(
  request: Request,
  bucket: string,
  maxRequests: number,
  windowMs: number,
): { ok: boolean; retryAfterSeconds?: number } {
  const ip = extractClientIp(request);
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const state = getRateLimitState();
  const current = state.get(key);

  if (!current || current.resetAt <= now) {
    state.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true };
  }

  if (current.count >= maxRequests) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((current.resetAt - now) / 1000),
    );
    return { ok: false, retryAfterSeconds };
  }

  current.count += 1;
  state.set(key, current);
  return { ok: true };
}

export function readAccessToken(
  request: Request,
  allowQueryToken = false,
): string | null {
  const headerToken = request.headers.get("x-watchparty-token")?.trim();
  if (headerToken) return headerToken;

  const authorization = request.headers.get("authorization")?.trim() ?? "";
  if (authorization.toLowerCase().startsWith("bearer ")) {
    const bearerToken = authorization.slice("bearer ".length).trim();
    if (bearerToken) return bearerToken;
  }

  if (allowQueryToken) {
    const requestUrl = new URL(request.url);
    const queryToken = requestUrl.searchParams.get("accessToken")?.trim() ?? "";
    if (queryToken) return queryToken;
  }

  return null;
}

export function parseRange(
  rangeHeader: string | null,
  fileSize: number,
): { start: number; end: number } | null {
  if (!rangeHeader || !rangeHeader.startsWith("bytes=")) return null;

  const [rawStart, rawEnd] = rangeHeader
    .replace("bytes=", "")
    .split("-")
    .map((part) => part.trim());

  const start = rawStart ? Number(rawStart) : 0;
  const end = rawEnd ? Number(rawEnd) : fileSize - 1;

  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start < 0 || end < start || end >= fileSize) return null;

  return { start, end };
}
