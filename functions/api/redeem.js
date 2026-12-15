const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
};
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_SEC = 600;

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function isRateLimited(env, request, scope, limit, windowSec) {
  try {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const key = await sha256Hex(`${scope}:${ip}`);
    const nowSec = Math.floor(Date.now() / 1000);
    const row = await env.DB.prepare("SELECT count, window_start FROM rate_limits WHERE key = ?")
      .bind(key)
      .first();

    if (!row || nowSec - Number(row.window_start) >= windowSec) {
      await env.DB.prepare(
        "INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start"
      )
        .bind(key, nowSec)
        .run();
      return false;
    }

    if (Number(row.count) >= limit) {
      return true;
    }

    await env.DB.prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?").bind(key).run();
    return false;
  } catch {
    return false;
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) {
    return jsonResponse({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500);
  }

  if (await isRateLimited(env, request, "redeem", RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_SEC)) {
    return jsonResponse(
      { success: false, error: "Çok fazla kod denemesi yaptın. Lütfen birkaç dakika sonra tekrar dene." },
      429
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ success: false, error: "Geçersiz JSON isteği." }, 400);
  }

  const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
  if (!code) {
    return jsonResponse({ success: false, error: "Geçersiz kod." }, 404);
  }

  try {
    const upd = await env.DB.prepare(
      "UPDATE registrations SET claimed = 1, claimed_at = datetime('now') WHERE reward_code = ? AND claimed = 0"
    )
      .bind(code)
      .run();

    if ((upd?.meta?.changes ?? 0) === 1) {
      return jsonResponse(
        {
          success: true,
          rewards: {
            gems: 500,
            chests: 3,
            epicWeapon: true,
            founderBadge: true,
          },
        },
        200
      );
    }

    const row = await env.DB.prepare("SELECT claimed FROM registrations WHERE reward_code = ?")
      .bind(code)
      .first();

    if (!row) {
      return jsonResponse({ success: false, error: "Geçersiz kod." }, 404);
    }

    return jsonResponse({ success: false, error: "Bu kod daha önce kullanılmış." }, 409);
  } catch {
    return jsonResponse({ success: false, error: "Kod doğrulama sırasında sunucu hatası oluştu." }, 500);
  }
}
