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

function generateFounderCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let part1 = "";
  let part2 = "";
  for (let i = 0; i < 4; i++) {
    part1 += alphabet[bytes[i] % alphabet.length];
    part2 += alphabet[bytes[i + 4] % alphabet.length];
  }
  return `BM-${part1}-${part2}`;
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

  // Honeypot bot protection
  if (typeof body?.website === "string" && body.website.trim().length > 0) {
    return jsonResponse({ success: false, error: "Geçersiz form gönderimi." }, 400);
  }

  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!email || email.length > 160 || !emailRegex.test(email)) {
    return jsonResponse({ success: false, error: "Lütfen geçerli bir e-posta adresi gir." }, 400);
  }

  const platform = typeof body?.platform === "string" ? body.platform.trim().toLowerCase() : "";
  if (platform !== "android" && platform !== "ios") {
    return jsonResponse({ success: false, error: "Lütfen geçerli bir platform seç (Android veya iOS)." }, 400);
  }

  if (body?.consent !== true) {
    return jsonResponse({ success: false, error: "Devam etmek için bilgilendirme onay kutusunu işaretlemelisin." }, 400);
  }

  let nickname = null;
  if (typeof body?.nickname === "string") {
    const trimmedNick = body.nickname.trim();
    if (trimmedNick.length > 0) {
      nickname = trimmedNick.slice(0, 32);
    }
  }

  try {
    const existing = await env.DB.prepare("SELECT id FROM registrations WHERE email = ?")
      .bind(email)
      .first();
    if (existing) {
      return jsonResponse({ success: false, error: "Bu e-posta zaten kayıtlı." }, 409);
    }

    let createdCode = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = generateFounderCode();
      try {
        await env.DB.prepare(
          "INSERT INTO registrations (email, platform, nickname, reward_code) VALUES (?, ?, ?, ?)"
        )
          .bind(email, platform, nickname, candidate)
          .run();
        createdCode = candidate;
        break;
      } catch (insertErr) {
        const msg = String(insertErr?.message || insertErr);
        if (msg.includes("registrations.email")) {
          return jsonResponse({ success: false, error: "Bu e-posta zaten kayıtlı." }, 409);
        }
        if (msg.includes("registrations.reward_code")) {
          continue;
        }
        throw insertErr;
      }
    }

    if (!createdCode) {
      return jsonResponse({ success: false, error: "Kod üretilemedi, lütfen tekrar dene." }, 500);
    }

    const statsRow = await env.DB.prepare("SELECT COUNT(*) AS count FROM registrations").first();
    return jsonResponse(
      {
        success: true,
        code: createdCode,
        count: Number(statsRow?.count ?? 0),
      },
      201
    );
  } catch (err) {
    return jsonResponse({ success: false, error: "Kayıt sırasında sunucu hatası oluştu." }, 500);
  }
}
