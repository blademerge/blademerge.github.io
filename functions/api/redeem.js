const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
};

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

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) {
    return jsonResponse({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500);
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
