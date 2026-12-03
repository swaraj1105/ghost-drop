import { NextResponse } from "next/server";

// Always run on the server, never cache: every response holds fresh credentials.
export const dynamic = "force-dynamic";

/**
 * SHORT-LIVED TURN CREDENTIALS
 *
 * The browser needs a TURN username and password to use the relay, but anything
 * shipped to the browser can be copied by anyone. So instead of baking a
 * permanent credential into the site, the browser asks this route for one that
 * stops working after CREDENTIAL_TTL_SECONDS. The long-lived Metered secret key
 * stays here, on the server, and is never sent to the client.
 *
 * Server-only environment variables (do NOT prefix with NEXT_PUBLIC_):
 *   METERED_APP_NAME    the first part of your Metered domain, e.g. "ghostdrop"
 *                       for ghostdrop.metered.live
 *   METERED_SECRET_KEY  your Metered secret key
 */
const CREDENTIAL_TTL_SECONDS = 60 * 60; // 1 hour: long enough for a big transfer, short enough to limit abuse

// Best-effort rate limit per IP. On serverless hosting each instance has its own
// memory, so this slows down casual abuse but is not a hard guarantee.
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 10;
const hits = new Map<string, { count: number; resetAt: number }>();

function rateLimited(ip: string): boolean {
  const now = Date.now();

  // Keep the map from growing forever.
  if (hits.size > 5000) {
    for (const [key, v] of hits) if (v.resetAt <= now) hits.delete(key);
  }

  const entry = hits.get(ip);
  if (!entry || entry.resetAt <= now) {
    hits.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_PER_WINDOW;
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}

// Light deterrent: only answer requests that come from this site's own pages.
// Headers can be faked outside a browser, so this is not security on its own;
// the short lifetime and the rate limit above do the real work.
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (rateLimited(clientIp(request))) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const appName = process.env.METERED_APP_NAME;
  const secretKey = process.env.METERED_SECRET_KEY;
  if (!appName || !secretKey) {
    console.error("[turn-credentials] METERED_APP_NAME / METERED_SECRET_KEY are not set");
    return NextResponse.json({ error: "Relay is not configured" }, { status: 503 });
  }

  try {
    // Ask Metered to mint a credential that expires by itself.
    const res = await fetch(
      `https://${encodeURIComponent(appName)}.metered.live/api/v1/turn/credential?secretKey=${encodeURIComponent(secretKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expiryInSeconds: CREDENTIAL_TTL_SECONDS,
          label: "ghostdrop-session",
        }),
        cache: "no-store",
      }
    );

    if (!res.ok) {
      console.error(`[turn-credentials] Metered responded ${res.status}`);
      return NextResponse.json({ error: "Could not get relay credentials" }, { status: 502 });
    }

    const { username, password } = (await res.json()) as { username?: string; password?: string };
    if (!username || !password) {
      console.error("[turn-credentials] Metered response had no username/password");
      return NextResponse.json({ error: "Could not get relay credentials" }, { status: 502 });
    }

    return NextResponse.json(
      {
        iceServers: [
          {
            urls: [
              "turn:global.relay.metered.ca:80",
              "turn:global.relay.metered.ca:80?transport=tcp",
              "turn:global.relay.metered.ca:443",
              "turns:global.relay.metered.ca:443?transport=tcp", // TLS on 443: gets through strict firewalls
            ],
            username,
            credential: password,
          },
        ],
        ttlSeconds: CREDENTIAL_TTL_SECONDS,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    console.error("[turn-credentials] Request to Metered failed:", e);
    return NextResponse.json({ error: "Could not get relay credentials" }, { status: 502 });
  }
}
