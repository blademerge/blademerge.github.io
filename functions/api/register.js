const ALLOWED_ORIGINS = new Set([
  "https://mhmtkara1461.github.io",
  "https://blademerge-site.pages.dev",
]);
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.blademerge-site\.pages\.dev$/;
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_SEC = 600;

function isAllowedOrigin(origin) {
  if (!origin) return false;
  return ALLOWED_ORIGINS.has(origin) || PREVIEW_ORIGIN_RE.test(origin);
}

function corsHeadersFor(request) {
  const origin = request.headers.get("Origin") || "";
  const allowOrigin = isAllowedOrigin(origin) ? origin : "https://mhmtkara1461.github.io";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Vary": "Origin",
  };
}

function jsonResponse(request, payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeadersFor(request),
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

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: corsHeadersFor(request) });
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin");
  if (origin && !isAllowedOrigin(origin)) {
    return jsonResponse(request, { success: false, error: "Yetkisiz kaynak." }, 403);
  }

  if (!env || !env.DB) {
    return jsonResponse(request, { success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500);
  }

  if (await isRateLimited(env, request, "register", RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_SEC)) {
    return jsonResponse(
      request,
      { success: false, error: "Çok fazla deneme yaptın. Lütfen birkaç dakika sonra tekrar dene." },
      429
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(request, { success: false, error: "Geçersiz JSON isteği." }, 400);
  }

  if (typeof body?.website === "string" && body.website.trim().length > 0) {
    return jsonResponse(request, { success: false, error: "Geçersiz form gönderimi." }, 400);
  }

  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!email || email.length > 160 || !emailRegex.test(email)) {
    return jsonResponse(request, { success: false, error: "Lütfen geçerli bir e-posta adresi gir." }, 400);
  }

  const platform = typeof body?.platform === "string" ? body.platform.trim().toLowerCase() : "";
  if (platform !== "android" && platform !== "ios") {
    return jsonResponse(request, { success: false, error: "Lütfen geçerli bir platform seç (Android veya iOS)." }, 400);
  }

  if (body?.consent !== true) {
    return jsonResponse(request, { success: false, error: "Devam etmek için bilgilendirme onay kutusunu işaretlemelisin." }, 400);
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
      return jsonResponse(request, { success: false, error: "Bu e-posta zaten kayıtlı." }, 409);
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
          return jsonResponse(request, { success: false, error: "Bu e-posta zaten kayıtlı." }, 409);
        }
        if (msg.includes("registrations.reward_code")) {
          continue;
        }
        throw insertErr;
      }
    }

    if (!createdCode) {
      return jsonResponse(request, { success: false, error: "Kod üretilemedi, lütfen tekrar dene." }, 500);
    }

    const emailSent = await sendFounderCodeEmail(env, { email, code: createdCode, nickname, platform });
    const statsRow = await env.DB.prepare("SELECT COUNT(*) AS count FROM registrations").first();
    return jsonResponse(
      request,
      {
        success: true,
        code: createdCode,
        count: Number(statsRow?.count ?? 0),
        emailSent,
      },
      201
    );
  } catch {
    return jsonResponse(request, { success: false, error: "Kayıt sırasında sunucu hatası oluştu." }, 500);
  }
}
