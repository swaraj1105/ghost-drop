import { NextResponse } from "next/server";

// Always run on the server, never cache.
export const dynamic = "force-dynamic";

/**
 * TURN CREDENTIALS, CREATED AHEAD OF TIME AND REUSED
 *
 * The browser needs a TURN username and password to use the relay. Anything in
 * the browser can be copied, so instead of baking a permanent credential into
 * the site, this route hands out credentials that expire by themselves. The
 * long-lived Metered secret key stays on the server and is never sent out.
 *
 * IMPORTANT (from Metered's docs): a brand-new credential takes up to ~2
 * minutes to start working worldwide. Handing out a credential the moment it is
 * created makes the relay fail with "400 TURN allocate error". So this route:
 *   1. creates a credential in advance and keeps it in memory,
 *   2. only hands it out once it is old enough to be active (PROPAGATION_MS),
 *   3. creates the next one while the current one is still valid (rotation),
 *   4. only hands out credentials with plenty of life left, so a file transfer
 *      can never be cut off by the credential expiring half-way.
 * One credential is shared by everyone, which is exactly what Metered recommends.
 *
 * Server-only environment variables (never prefix these with NEXT_PUBLIC_):
 *   METERED_APP_NAME     first part of your Metered domain (ghostdrop for ghostdrop.metered.live)
 *   METERED_SECRET_KEY   your Metered secret key
 *   METERED_RELAY_HOST   optional, defaults to global.relay.metered.ca
 *                        (on the free plan you may need standard.relay.metered.ca)
 */
const LIFETIME_S = 12 * 60 * 60;                 // each credential lives 12 hours
const ROTATE_AFTER_MS = 6 * 60 * 60 * 1000;      // start a replacement after 6 hours
const MIN_REMAINING_MS = 3 * 60 * 60 * 1000;     // only hand out credentials with 3+ hours left
const PROPAGATION_MS = 3 * 60 * 1000;            // wait 3 minutes after creation (Metered says up to 2)
const RETRY_CREATE_AFTER_MS = 30 * 1000;         // after a failed creation, wait before trying again

const RELAY_HOST = process.env.METERED_RELAY_HOST || "global.relay.metered.ca";

type Credential = { username: string; password: string; createdAt: number; expiresAt: number };

// In-memory pool. On serverless hosting each running instance has its own copy;
// a fresh instance simply creates its own credential and waits for it to activate.
let pool: Credential[] = [];
let creating: Promise<void> | null = null;
let lastCreateFailureAt = 0;

async function createCredential(appName: string, secretKey: string): Promise<void> {
  const res = await fetch(
    `https://${encodeURIComponent(appName)}.metered.live/api/v1/turn/credential?secretKey=${encodeURIComponent(secretKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expiryInSeconds: LIFETIME_S, label: "ghostdrop" }),
      cache: "no-store",
    }
  );
  if (!res.ok) throw new Error(`Metered responded ${res.status}`);

  const { username, password } = (await res.json()) as { username?: string; password?: string };
  if (!username || !password) throw new Error("Metered response had no username/password");

  const now = Date.now();
  pool.push({ username, password, createdAt: now, expiresAt: now + LIFETIME_S * 1000 });
}

/** Makes sure a replacement is on its way when the pool is empty or getting old. */
async function maintainPool(appName: string, secretKey: string): Promise<void> {
  const now = Date.now();
  pool = pool.filter((c) => c.expiresAt > now);

  const newest = pool.reduce<Credential | null>((a, c) => (!a || c.createdAt > a.createdAt ? c : a), null);
  const needNew = !newest || now - newest.createdAt >= ROTATE_AFTER_MS;
  if (!needNew) return;

  if (!creating) {
    if (now - lastCreateFailureAt < RETRY_CREATE_AFTER_MS) return; // don't hammer Metered after a failure
    creating = createCredential(appName, secretKey)
      .catch((e) => {
        lastCreateFailureAt = Date.now();
        console.error("[turn-credentials] Could not create credential:", e instanceof Error ? e.message : e);
      })
      .finally(() => {
        creating = null;
      });
  }
  await creating; // this request waits for it, so it isn't lost when the function goes idle
}

// --- abuse protection (light deterrents; the short lifetime is the real protection) ---

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 10;
const hits = new Map<string, { count: number; resetAt: number }>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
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

// Only answer requests that come from this site's own pages. Headers can be
// faked outside a browser, so this is a deterrent, not real security.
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

  await maintainPool(appName, secretKey);

  const now = Date.now();
  // The newest credential that has had time to activate and still has plenty of life left.
  const ready = pool
    .filter((c) => now - c.createdAt >= PROPAGATION_MS && c.expiresAt - now >= MIN_REMAINING_MS)
    .sort((a, b) => b.createdAt - a.createdAt)[0];

  if (!ready) {
    if (pool.length === 0) {
      return NextResponse.json({ error: "Could not get relay credentials" }, { status: 502 });
    }
    // A credential exists but is still activating. Tell the browser to try again shortly.
    const newest = pool.reduce((a, c) => (c.createdAt > a.createdAt ? c : a));
    const waitSeconds = Math.max(5, Math.ceil((newest.createdAt + PROPAGATION_MS - now) / 1000));
    return NextResponse.json(
      { iceServers: [], retryAfterSeconds: waitSeconds },
      { status: 202, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    {
      iceServers: [
        {
          urls: [
            `turn:${RELAY_HOST}:80`,
            `turn:${RELAY_HOST}:80?transport=tcp`,
            `turn:${RELAY_HOST}:443`,
            `turns:${RELAY_HOST}:443?transport=tcp`, // TLS on 443: gets through strict firewalls
          ],
          username: ready.username,
          credential: ready.password,
        },
      ],
      ttlSeconds: Math.floor((ready.expiresAt - now) / 1000),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
