const ALLOWED_ORIGINS = new Set([
  "https://mhmtkara1461.github.io",
  "https://blademerge-site.pages.dev",
]);
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.blademerge-site\.pages\.dev$/;
const WORKER_ORIGIN_RE = /^https:\/\/blademerge-api\.[a-z0-9-]+\.workers\.dev$/;

function isAllowedOrigin(origin) {
  if (!origin) return false;
  return ALLOWED_ORIGINS.has(origin) || PREVIEW_ORIGIN_RE.test(origin) || WORKER_ORIGIN_RE.test(origin);
}

function corsHeadersFor(request, methods) {
  const origin = request.headers.get("Origin") || "";
  const allowOrigin = isAllowedOrigin(origin) ? origin : "https://mhmtkara1461.github.io";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Vary": "Origin",
  };
}

const OPEN_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
};

function jsonRes(payload, status, extraHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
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

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function sendFounderCodeEmail(env, { email, code, nickname, platform }) {
  if (!env?.BREVO_API_KEY) return false;
  const senderEmail = env.BREVO_SENDER_EMAIL || "mhmtkara1461@gmail.com";
  const senderName = env.BREVO_SENDER_NAME || "BladeMerge: Kingdom Raid";
  const safeNick = nickname ? escapeHtml(nickname) : "Kurucu Şövalye";
  const safeCode = escapeHtml(code);
  const platLabel = platform === "ios" ? "iOS" : "Android";

  const htmlContent = `
    <div style="font-family:Arial,sans-serif;background:#0b0918;color:#f1f5f9;padding:24px;border-radius:12px;max-width:560px;margin:0 auto;border:2px solid #f59e0b;">
      <h2 style="color:#fde047;margin-top:0;">BladeMerge: Kingdom Raid — Kurucu Kodun Hazır!</h2>
      <p>Merhaba <strong>${safeNick}</strong>,</p>
      <p>Erken kaydın (${platLabel}) başarıyla alındı. Oyuna giriş yaptığında aşağıdaki tek kullanımlık Kurucu Kodunu kullanabilirsin:</p>
      <div style="background:#15112b;border:2px dashed #fde047;border-radius:10px;padding:16px;text-align:center;margin:18px 0;">
        <span style="font-family:monospace;font-size:24px;font-weight:bold;letter-spacing:2px;color:#fde047;">${safeCode}</span>
      </div>
      <p><strong>Kurucu Ödüllerin:</strong></p>
      <ul>
        <li>+500 Elmas (Rün Taşı)</li>
        <li>3x Demirci Kasası Bileti</li>
        <li>1x Garantili Epik Silah</li>
        <li>★ Özel Kurucu Profil Rozeti</li>
      </ul>
      <p style="color:#cbd5e1;font-size:13px;"><strong>Oyunda Nasıl Kullanılır?</strong> Ayarlar → Hediye Kodu &amp; Kurucu Ödülü bölümüne kodu yapıştır.</p>
    </div>
  `;

  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": env.BREVO_API_KEY,
        "Content-Type": "application/json",
        "Accept": "application/json",
      },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email }],
        subject: `BladeMerge: Kingdom Raid Kurucu Kodun (${code})`,
        htmlContent,
        textContent: `Merhaba ${nickname || "Kurucu Şövalye"},\n\nBladeMerge: Kingdom Raid Kurucu Kodun: ${code}\nÖdüller: +500 Elmas, 3x Demirci Kasası, 1x Garantili Epik Silah, ★ Özel Kurucu Rozeti.\nOyunda Kullanım: Ayarlar -> Hediye Kodu & Kurucu Ödülü.\n`,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (path === "/" && method === "GET") {
      return jsonRes({ service: "blademerge-api", status: "ok" }, 200, {});
    }

    if (path === "/api/stats") {
      const cors = corsHeadersFor(request, "GET, OPTIONS");
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (method !== "GET") return jsonRes({ error: "Method not allowed" }, 405, cors);
      if (!env || !env.DB) return jsonRes({ count: 0, error: "DB binding missing" }, 500, cors);
      try {
        const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM registrations").first();
        return jsonRes({ count: Number(row?.count ?? 0) }, 200, cors);
      } catch {
        return jsonRes({ count: 0 }, 200, cors);
      }
    }

    if (path === "/api/register") {
      const cors = corsHeadersFor(request, "POST, OPTIONS");
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (method !== "POST") return jsonRes({ success: false, error: "Method not allowed" }, 405, cors);

      const origin = request.headers.get("Origin");
      if (origin && !isAllowedOrigin(origin)) {
        return jsonRes({ success: false, error: "Yetkisiz kaynak." }, 403, cors);
      }
      if (!env || !env.DB) {
        return jsonRes({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500, cors);
      }
      if (await isRateLimited(env, request, "register", 5, 600)) {
        return jsonRes(
          { success: false, error: "Çok fazla deneme yaptın. Lütfen birkaç dakika sonra tekrar dene." },
          429,
          cors
        );
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonRes({ success: false, error: "Geçersiz JSON isteği." }, 400, cors);
      }

      if (typeof body?.website === "string" && body.website.trim().length > 0) {
        return jsonRes({ success: false, error: "Geçersiz form gönderimi." }, 400, cors);
      }

      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      if (!email || email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return jsonRes({ success: false, error: "Lütfen geçerli bir e-posta adresi gir." }, 400, cors);
      }

      const platform = typeof body?.platform === "string" ? body.platform.trim().toLowerCase() : "";
      if (platform !== "android" && platform !== "ios") {
        return jsonRes({ success: false, error: "Lütfen geçerli bir platform seç (Android veya iOS)." }, 400, cors);
      }

      if (body?.consent !== true) {
        return jsonRes({ success: false, error: "Devam etmek için bilgilendirme onay kutusunu işaretlemelisin." }, 400, cors);
      }

      let nickname = null;
      if (typeof body?.nickname === "string") {
        const t = body.nickname.trim();
        if (t.length > 0) nickname = t.slice(0, 32);
      }

      try {
        const existing = await env.DB.prepare("SELECT id FROM registrations WHERE email = ?").bind(email).first();
        if (existing) {
          return jsonRes({ success: false, error: "Bu e-posta zaten kayıtlı." }, 409, cors);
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
              return jsonRes({ success: false, error: "Bu e-posta zaten kayıtlı." }, 409, cors);
            }
            if (msg.includes("registrations.reward_code")) continue;
            throw insertErr;
          }
        }

        if (!createdCode) {
          return jsonRes({ success: false, error: "Kod üretilemedi, lütfen tekrar dene." }, 500, cors);
        }

        const emailSent = await sendFounderCodeEmail(env, { email, code: createdCode, nickname, platform });
        const statsRow = await env.DB.prepare("SELECT COUNT(*) AS count FROM registrations").first();
        return jsonRes({ success: true, code: createdCode, count: Number(statsRow?.count ?? 0), emailSent }, 201, cors);
      } catch {
        return jsonRes({ success: false, error: "Kayıt sırasında sunucu hatası oluştu." }, 500, cors);
      }
    }

    if (path === "/api/redeem") {
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: OPEN_CORS });
      if (method !== "POST") return jsonRes({ success: false, error: "Method not allowed" }, 405, OPEN_CORS);
      if (!env || !env.DB) {
        return jsonRes({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500, OPEN_CORS);
      }
      if (await isRateLimited(env, request, "redeem", 10, 600)) {
        return jsonRes(
          { success: false, error: "Çok fazla kod denemesi yaptın. Lütfen birkaç dakika sonra tekrar dene." },
          429,
          OPEN_CORS
        );
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonRes({ success: false, error: "Geçersiz JSON isteği." }, 400, OPEN_CORS);
      }

      const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
      if (!code) return jsonRes({ success: false, error: "Geçersiz kod." }, 404, OPEN_CORS);

      try {
        const upd = await env.DB.prepare(
          "UPDATE registrations SET claimed = 1, claimed_at = datetime('now') WHERE reward_code = ? AND claimed = 0"
        )
          .bind(code)
          .run();

        if ((upd?.meta?.changes ?? 0) === 1) {
          return jsonRes(
            { success: true, rewards: { gems: 500, chests: 3, epicWeapon: true, founderBadge: true } },
            200,
            OPEN_CORS
          );
        }

        const row = await env.DB.prepare("SELECT claimed FROM registrations WHERE reward_code = ?")
          .bind(code)
          .first();
        if (!row) return jsonRes({ success: false, error: "Geçersiz kod." }, 404, OPEN_CORS);
        return jsonRes({ success: false, error: "Bu kod daha önce kullanılmış." }, 409, OPEN_CORS);
      } catch {
        return jsonRes({ success: false, error: "Kod doğrulama sırasında sunucu hatası oluştu." }, 500, OPEN_CORS);
      }
    }

    return jsonRes({ error: "Not found" }, 404, OPEN_CORS);
  },
};
