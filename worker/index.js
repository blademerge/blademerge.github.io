const ALLOWED_ORIGINS = new Set([
  "https://mhmtkara1461.github.io",
  "https://blademerge.github.io",
  "https://blademerge-site.pages.dev",
]);
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.blademerge-site\.pages\.dev$/;
const WORKER_ORIGIN_RE = /^https:\/\/blademerge-api\.[a-z0-9-]+\.workers\.dev$/;

const REQUIRED_CALENDAR_DAYS = 14;
const REQUIRED_ACTIVE_DAYS = 8;
const REQUIRED_MERGES = 15;
const TESTER_CODE_RE = /^BM-[A-Z0-9]{4,8}$/;
const EMAIL_RE = /^[^\s@<>"'`]+@[^\s@<>"'`]+\.[^\s@<>"'`]{2,}$/;
const BLOCKED_NICK_TERMS = [
  "fuck", "shit", "bitch", "asshole", "nigger", "faggot", "cunt", "dick", "pussy",
  "orospu", "siktir", "yarak", "yarrak", "amcik", "amk", "piç", "göt", "ibne", "kahpe", "pezevenk"
];

function sanitizeNickname(raw) {
  const cleaned = String(raw || "").replace(/[\u0000-\u001F\u007F<>]/g, "").trim().slice(0, 18);
  if (!cleaned) return "Şövalye";
  const low = cleaned.toLowerCase();
  for (const bad of BLOCKED_NICK_TERMS) {
    if (low.includes(bad)) return "Şövalye";
  }
  return cleaned;
}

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
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

function getUtcDateStr(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function calcDaysElapsed(firstUtc, todayUtc) {
  const t1 = Date.parse(`${firstUtc}T00:00:00Z`);
  const t2 = Date.parse(`${todayUtc}T00:00:00Z`);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 0;
  return Math.max(0, Math.floor((t2 - t1) / 86400000));
}

function parseActiveDays(raw) {
  try {
    const arr = JSON.parse(raw || "[]");
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    for (const d of arr) {
      if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
        seen.add(d);
      }
    }
    return Array.from(seen).sort();
  } catch {
    return [];
  }
}

function formatTesterStatus(row, todayUtc) {
  const activeDays = parseActiveDays(row.active_days_json);
  const daysElapsed = calcDaysElapsed(row.first_seen_utc, todayUtc);
  const daysRemaining = Math.max(0, REQUIRED_CALENDAR_DAYS - daysElapsed);
  const totalMerges = Number(row.total_merges ?? 0);
  const sessionsCount = Number(row.sessions_count ?? 0);
  const isCompleted =
    Number(row.is_completed ?? 0) === 1 ||
    (daysElapsed >= REQUIRED_CALENDAR_DAYS &&
      activeDays.length >= REQUIRED_ACTIVE_DAYS &&
      totalMerges >= REQUIRED_MERGES);

  return {
    found: true,
    success: true,
    tester_code: row.tester_code,
    first_seen_utc: row.first_seen_utc,
    last_seen_utc: row.last_seen_utc,
    server_utc_date: todayUtc,
    days_elapsed: daysElapsed,
    days_remaining: daysRemaining,
    required_days: REQUIRED_CALENDAR_DAYS,
    active_days_count: activeDays.length,
    required_active_days: REQUIRED_ACTIVE_DAYS,
    total_merges: totalMerges,
    required_merges: REQUIRED_MERGES,
    sessions_count: sessionsCount,
    is_completed: isCompleted,
    reward_claimed: Number(row.reward_claimed ?? 0) === 1,
    email_linked: Boolean(row.early_access_email),
  };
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
      if (!email || email.length > 160 || !EMAIL_RE.test(email)) {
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

    if (path === "/api/checkin") {
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: OPEN_CORS });
      if (method !== "POST") return jsonRes({ success: false, error: "Method not allowed" }, 405, OPEN_CORS);
      if (!env || !env.DB) {
        return jsonRes({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500, OPEN_CORS);
      }
      if (await isRateLimited(env, request, "checkin", 30, 600)) {
        return jsonRes(
          { success: false, error: "Çok sık kontrol isteği gönderildi." },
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

      const testerCode = typeof body?.tester_code === "string" ? body.tester_code.trim().toUpperCase() : "";
      if (!TESTER_CODE_RE.test(testerCode)) {
        return jsonRes({ success: false, error: "Geçersiz tester kodu formatı." }, 400, OPEN_CORS);
      }

      const events = body?.session_events && typeof body.session_events === "object" ? body.session_events : {};
      const mergesDelta = Math.max(0, Math.min(500, Math.floor(Number(events.merges_delta ?? 0) || 0)));
      const clientTotalMerges = Math.max(0, Math.min(1000000, Math.floor(Number(events.total_merges ?? 0) || 0)));
      const sessionsDelta = Math.max(0, Math.min(10, Math.floor(Number(events.sessions_delta ?? 1) || 0)));
      const appVersion = typeof body?.app_version === "string" ? body.app_version.trim().slice(0, 32) : "";
      const todayUtc = getUtcDateStr();

      try {
        const existing = await env.DB.prepare("SELECT * FROM testers WHERE tester_code = ?")
          .bind(testerCode)
          .first();

        if (!existing) {
          const initialDays = JSON.stringify([todayUtc]);
          const initMerges = Math.max(mergesDelta, clientTotalMerges);
          const initSessions = Math.max(1, sessionsDelta);
          await env.DB.prepare(
            "INSERT INTO testers (tester_code, first_seen_utc, last_seen_utc, active_days_json, total_merges, sessions_count, app_version, is_completed, reward_claimed) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)"
          )
            .bind(testerCode, todayUtc, todayUtc, initialDays, initMerges, initSessions, appVersion)
            .run();

          const freshRow = await env.DB.prepare("SELECT * FROM testers WHERE tester_code = ?")
            .bind(testerCode)
            .first();
          return jsonRes(formatTesterStatus(freshRow, todayUtc), 200, OPEN_CORS);
        }

        const activeDays = parseActiveDays(existing.active_days_json);
        if (!activeDays.includes(todayUtc)) {
          activeDays.push(todayUtc);
          activeDays.sort();
        }
        const nextMerges = Math.max(Number(existing.total_merges ?? 0) + mergesDelta, clientTotalMerges);
        const nextSessions = Number(existing.sessions_count ?? 0) + sessionsDelta;
        const daysElapsed = calcDaysElapsed(existing.first_seen_utc, todayUtc);
        const nextCompleted =
          Number(existing.is_completed ?? 0) === 1 ||
          (daysElapsed >= REQUIRED_CALENDAR_DAYS &&
            activeDays.length >= REQUIRED_ACTIVE_DAYS &&
            nextMerges >= REQUIRED_MERGES)
            ? 1
            : 0;

        await env.DB.prepare(
          "UPDATE testers SET last_seen_utc = ?, active_days_json = ?, total_merges = ?, sessions_count = ?, app_version = ?, is_completed = ? WHERE tester_code = ?"
        )
          .bind(
            todayUtc,
            JSON.stringify(activeDays),
            nextMerges,
            nextSessions,
            appVersion || existing.app_version || "",
            nextCompleted,
            testerCode
          )
          .run();

        const updatedRow = await env.DB.prepare("SELECT * FROM testers WHERE tester_code = ?")
          .bind(testerCode)
          .first();
        return jsonRes(formatTesterStatus(updatedRow, todayUtc), 200, OPEN_CORS);
      } catch {
        return jsonRes({ success: false, error: "Check-in sırasında sunucu hatası oluştu." }, 500, OPEN_CORS);
      }
    }

    if (path === "/api/status") {
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: OPEN_CORS });
      if (method !== "GET") return jsonRes({ success: false, error: "Method not allowed" }, 405, OPEN_CORS);
      if (!env || !env.DB) {
        return jsonRes({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500, OPEN_CORS);
      }

      const testerCode = (url.searchParams.get("code") || "").trim().toUpperCase();
      if (!TESTER_CODE_RE.test(testerCode)) {
        return jsonRes({ found: false, success: false, error: "Geçersiz tester kodu (Örn: BM-4829)." }, 400, OPEN_CORS);
      }

      try {
        const row = await env.DB.prepare("SELECT * FROM testers WHERE tester_code = ?")
          .bind(testerCode)
          .first();
        if (!row) {
          return jsonRes(
            { found: false, success: false, error: "Bu tester kodu henüz sunucuya giriş yapmamış." },
            404,
            OPEN_CORS
          );
        }
        return jsonRes(formatTesterStatus(row, getUtcDateStr()), 200, OPEN_CORS);
      } catch {
        return jsonRes({ found: false, success: false, error: "Durum sorgulanırken hata oluştu." }, 500, OPEN_CORS);
      }
    }

    if (path === "/api/link-email") {
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: OPEN_CORS });
      if (method !== "POST") return jsonRes({ success: false, error: "Method not allowed" }, 405, OPEN_CORS);
      if (!env || !env.DB) {
        return jsonRes({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500, OPEN_CORS);
      }
      if (await isRateLimited(env, request, "link_email", 10, 600)) {
        return jsonRes(
          { success: false, error: "Çok fazla eşleştirme denemesi yaptın. Lütfen biraz bekle." },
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

      const testerCode = typeof body?.tester_code === "string" ? body.tester_code.trim().toUpperCase() : "";
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      if (!TESTER_CODE_RE.test(testerCode)) {
        return jsonRes({ success: false, error: "Geçersiz tester kodu (Örn: BM-4829)." }, 400, OPEN_CORS);
      }
      if (!email || email.length > 160 || !EMAIL_RE.test(email)) {
        return jsonRes({ success: false, error: "Lütfen geçerli bir e-posta adresi gir." }, 400, OPEN_CORS);
      }

      try {
        const tester = await env.DB.prepare("SELECT tester_code FROM testers WHERE tester_code = ?")
          .bind(testerCode)
          .first();
        if (!tester) {
          return jsonRes(
            { success: false, error: "Bu tester kodu henüz bulunamadı. Önce oyunu açıp internete bağlan." },
            404,
            OPEN_CORS
          );
        }

        await env.DB.prepare("UPDATE testers SET early_access_email = ? WHERE tester_code = ?")
          .bind(email, testerCode)
          .run();

        return jsonRes(
          {
            success: true,
            linked: true,
            tester_code: testerCode,
          },
          200,
          OPEN_CORS
        );
      } catch {
        return jsonRes({ success: false, error: "E-posta eşleştirme sırasında hata oluştu." }, 500, OPEN_CORS);
      }
    }

    if (path === "/api/claim") {
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: OPEN_CORS });
      if (method !== "POST") return jsonRes({ success: false, error: "Method not allowed" }, 405, OPEN_CORS);
      if (!env || !env.DB) {
        return jsonRes({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500, OPEN_CORS);
      }
      if (await isRateLimited(env, request, "claim", 10, 600)) {
        return jsonRes({ success: false, error: "Çok fazla talep gönderildi. Lütfen biraz bekle." }, 429, OPEN_CORS);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonRes({ success: false, error: "Geçersiz JSON isteği." }, 400, OPEN_CORS);
      }

      const testerCode = typeof body?.tester_code === "string" ? body.tester_code.trim().toUpperCase() : "";
      if (!TESTER_CODE_RE.test(testerCode)) {
        return jsonRes({ success: false, error: "Geçersiz tester kodu." }, 400, OPEN_CORS);
      }

      try {
        const upd = await env.DB.prepare(
          "UPDATE testers SET reward_claimed = 1, claimed_at = datetime('now') WHERE tester_code = ? AND is_completed = 1 AND reward_claimed = 0"
        )
          .bind(testerCode)
          .run();

        if ((upd?.meta?.changes ?? 0) === 1) {
          return jsonRes(
            {
              success: true,
              reward_claimed: true,
              rewards: {
                gems: 1000,
                gold: 500,
                chests: 5,
                adTickets: 5,
                legendaryWeaponLevel: 5,
                founderTesterBadge: true,
              },
            },
            200,
            OPEN_CORS
          );
        }

        const row = await env.DB.prepare("SELECT is_completed, reward_claimed FROM testers WHERE tester_code = ?")
          .bind(testerCode)
          .first();
        if (!row) return jsonRes({ success: false, error: "Tester kodu bulunamadı." }, 404, OPEN_CORS);
        if (Number(row.reward_claimed ?? 0) === 1 && Number(row.is_completed ?? 0) === 1) {
          return jsonRes(
            {
              success: true,
              reward_claimed: true,
              already_claimed_on_server: true,
              rewards: {
                gems: 1000,
                gold: 500,
                chests: 5,
                adTickets: 5,
                legendaryWeaponLevel: 5,
                founderTesterBadge: true,
              },
            },
            200,
            OPEN_CORS
          );
        }
        return jsonRes({ success: false, error: "14 günlük Kurucu Tester şartları henüz tamamlanmadı." }, 403, OPEN_CORS);
      } catch {
        return jsonRes({ success: false, error: "Ödül teslimi sırasında sunucu hatası oluştu." }, 500, OPEN_CORS);
      }
    }

    if (path === "/api/feedback") {
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: OPEN_CORS });
      if (method !== "POST") return jsonRes({ success: false, error: "Method not allowed" }, 405, OPEN_CORS);
      if (!env || !env.DB) {
        return jsonRes({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500, OPEN_CORS);
      }
      if (await isRateLimited(env, request, "feedback", 8, 600)) {
        return jsonRes(
          { success: false, error: "Çok fazla geri bildirim gönderdin. Lütfen biraz sonra tekrar dene." },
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

      const rawCode = typeof body?.tester_code === "string" ? body.tester_code.trim().toUpperCase() : "";
      const testerCode = rawCode && TESTER_CODE_RE.test(rawCode) ? rawCode : null;

      const ALLOWED_CATS = new Set(["bug", "balance", "performance", "suggestion", "general"]);
      const rawCat = typeof body?.category === "string" ? body.category.trim().toLowerCase() : "general";
      const category = ALLOWED_CATS.has(rawCat) ? rawCat : "general";

      const rawMsg = typeof body?.message === "string" ? body.message.trim() : "";
      if (rawMsg.length < 5) {
        return jsonRes({ success: false, error: "Lütfen en az 5 karakterlik bir mesaj yaz." }, 400, OPEN_CORS);
      }
      const message = rawMsg.slice(0, 1000);
      const appVersion = typeof body?.app_version === "string" ? body.app_version.trim().slice(0, 32) : "";
      const deviceInfo = typeof body?.device_info === "string" ? body.device_info.trim().slice(0, 120) : "";

      try {
        const res = await env.DB.prepare(
          "INSERT INTO feedback (tester_code, category, message, app_version, device_info) VALUES (?, ?, ?, ?, ?)"
        )
          .bind(testerCode, category, message, appVersion, deviceInfo)
          .run();
        return jsonRes({ success: true, id: res?.meta?.last_row_id ?? null }, 201, OPEN_CORS);
      } catch {
        return jsonRes({ success: false, error: "Geri bildirim kaydedilirken sunucu hatası oluştu." }, 500, OPEN_CORS);
      }
    }

    if (path === "/api/track") {
      const cors = corsHeadersFor(request, "POST, OPTIONS");
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (method !== "POST") return jsonRes({ ok: false, error: "Method not allowed" }, 405, cors);

      const origin = request.headers.get("Origin");
      if (origin && !isAllowedOrigin(origin)) {
        return jsonRes({ ok: false }, 403, cors);
      }
      if (!env || !env.DB) {
        return jsonRes({ ok: false }, 500, cors);
      }
      if (await isRateLimited(env, request, "track", 40, 600)) {
        return jsonRes({ ok: false }, 429, cors);
      }

      let body = {};
      try {
        const rawText = await request.text();
        body = rawText ? JSON.parse(rawText) : {};
      } catch {
        return jsonRes({ ok: false }, 400, cors);
      }

      const ALLOWED_EVENTS = new Set([
        "page_view",
        "click_google_group",
        "click_play_store",
        "click_check_status",
        "click_register_submit",
      ]);
      const eventType = typeof body?.event_type === "string" ? body.event_type.trim() : "";
      if (!ALLOWED_EVENTS.has(eventType)) {
        return jsonRes({ ok: false }, 400, cors);
      }

      const referrer = typeof body?.referrer === "string" ? body.referrer.trim().slice(0, 120) : "";
      let source = typeof body?.source === "string" ? body.source.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40) : "";
      if (!source) {
        const refLow = referrer.toLowerCase();
        if (refLow.includes("instagram")) source = "instagram";
        else if (refLow.includes("whatsapp")) source = "whatsapp";
        else if (refLow.includes("discord")) source = "discord";
        else source = "direct";
      }

      const ua = (request.headers.get("User-Agent") || "").toLowerCase();
      let deviceType = "other";
      if (ua.includes("android")) deviceType = "android";
      else if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ipod")) deviceType = "ios";
      else if (ua.includes("windows") || ua.includes("macintosh") || ua.includes("linux")) deviceType = "desktop";

      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const visitorHash = (await sha256Hex(`pv:${getUtcDateStr()}:${ip}`)).slice(0, 16);

      try {
        await env.DB.prepare(
          "INSERT INTO page_events (event_type, source, referrer, device_type, visitor_hash) VALUES (?, ?, ?, ?, ?)"
        )
          .bind(eventType, source, referrer, deviceType, visitorHash)
          .run();
        return jsonRes({ ok: true }, 200, cors);
      } catch {
        return jsonRes({ ok: false }, 500, cors);
      }
    }

    if (path === "/api/leaderboard/submit") {
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: OPEN_CORS });
      if (method !== "POST") return jsonRes({ success: false, error: "Method not allowed" }, 405, OPEN_CORS);
      if (!env || !env.DB) {
        return jsonRes({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500, OPEN_CORS);
      }
      if (await isRateLimited(env, request, "lb_submit", 20, 600)) {
        return jsonRes({ success: false, error: "Çok sık sıralama güncellemesi." }, 429, OPEN_CORS);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonRes({ success: false, error: "Geçersiz JSON isteği." }, 400, OPEN_CORS);
      }

      const playerId = typeof body?.player_id === "string" ? body.player_id.trim().toUpperCase() : "";
      if (!TESTER_CODE_RE.test(playerId)) {
        return jsonRes({ success: false, error: "Geçersiz oyuncu kodu." }, 400, OPEN_CORS);
      }

      const rawNick = typeof body?.nickname === "string" ? body.nickname : "";
      const cleanNick = sanitizeNickname(rawNick);
      const powerScore = Math.max(0, Math.min(50000000, Math.floor(Number(body?.power_score ?? 0) || 0)));
      const towerFloor = Math.max(0, Math.min(500, Math.floor(Number(body?.tower_floor ?? 0) || 0)));
      const clearedBiomes = Math.max(0, Math.min(54, Math.floor(Number(body?.cleared_biomes ?? 0) || 0)));
      const prestigeCount = Math.max(0, Math.min(100, Math.floor(Number(body?.prestige_count ?? 0) || 0)));
      const heroLevel = Math.max(1, Math.min(500, Math.floor(Number(body?.hero_level ?? 1) || 1)));
      const petId = typeof body?.pet_id === "string" ? body.pet_id.trim().replace(/[^a-z0-9_]/g, "").slice(0, 32) : "";
      const isFounder = Number(body?.is_founder ?? 0) ? 1 : 0;

      try {
        await env.DB.prepare(
          `INSERT INTO leaderboard (player_id, nickname, power_score, tower_floor, cleared_biomes, prestige_count, hero_level, pet_id, is_founder, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(player_id) DO UPDATE SET
             nickname = excluded.nickname,
             power_score = MAX(leaderboard.power_score, excluded.power_score),
             tower_floor = MAX(leaderboard.tower_floor, excluded.tower_floor),
             cleared_biomes = MAX(leaderboard.cleared_biomes, excluded.cleared_biomes),
             prestige_count = MAX(leaderboard.prestige_count, excluded.prestige_count),
             hero_level = MAX(leaderboard.hero_level, excluded.hero_level),
             pet_id = excluded.pet_id,
             is_founder = MAX(leaderboard.is_founder, excluded.is_founder),
             updated_at = datetime('now')`
        )
          .bind(playerId, cleanNick, powerScore, towerFloor, clearedBiomes, prestigeCount, heroLevel, petId, isFounder)
          .run();
        return jsonRes({ success: true }, 200, OPEN_CORS);
      } catch {
        return jsonRes({ success: false, error: "Sıralama kaydedilemedi." }, 500, OPEN_CORS);
      }
    }

    if (path === "/api/leaderboard") {
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: OPEN_CORS });
      if (method !== "GET") return jsonRes({ success: false, error: "Method not allowed" }, 405, OPEN_CORS);
      if (!env || !env.DB) {
        return jsonRes({ success: false, error: "Veritabanı bağlantısı (DB) yapılandırılmamış." }, 500, OPEN_CORS);
      }
      if (await isRateLimited(env, request, "lb_get", 60, 600)) {
        return jsonRes({ success: false, error: "Çok fazla sıralama isteği." }, 429, OPEN_CORS);
      }

      const sortParam = (url.searchParams.get("sort") || "power").trim().toLowerCase();
      const SORT_COLUMNS = {
        power: "power_score",
        tower: "tower_floor",
        biomes: "cleared_biomes",
      };
      const sortKey = SORT_COLUMNS[sortParam] ? sortParam : "power";
      const sortCol = SORT_COLUMNS[sortKey];
      const playerId = (url.searchParams.get("player_id") || "").trim().toUpperCase();

      try {
        const listRes = await env.DB.prepare(
          `SELECT player_id, nickname, power_score, tower_floor, cleared_biomes, prestige_count, hero_level, pet_id, is_founder
           FROM leaderboard
           ORDER BY ${sortCol} DESC, power_score DESC
           LIMIT 50`
        ).all();

        const rawEntries = Array.isArray(listRes?.results) ? listRes.results : [];
        const entries = rawEntries.map((r) => ({
          nickname: r.nickname,
          power_score: r.power_score,
          tower_floor: r.tower_floor,
          cleared_biomes: r.cleared_biomes,
          prestige_count: r.prestige_count,
          hero_level: r.hero_level,
          pet_id: r.pet_id,
          is_founder: r.is_founder,
          is_me: Boolean(playerId && r.player_id === playerId),
        }));
        const totalRow = await env.DB.prepare("SELECT COUNT(*) AS total FROM leaderboard").first();
        const totalPlayers = Number(totalRow?.total ?? entries.length);

        let myEntry = null;
        let myRank = 0;
        if (TESTER_CODE_RE.test(playerId)) {
          const myRow = await env.DB.prepare(
            "SELECT player_id, nickname, power_score, tower_floor, cleared_biomes, prestige_count, hero_level, pet_id, is_founder FROM leaderboard WHERE player_id = ?"
          )
            .bind(playerId)
            .first();
          if (myRow) {
            const myVal = Number(myRow[sortCol] ?? 0);
            const myPower = Number(myRow.power_score ?? 0);
            const rankRow = await env.DB.prepare(
              `SELECT COUNT(*) + 1 AS rank FROM leaderboard WHERE ${sortCol} > ? OR (${sortCol} = ? AND power_score > ?)`
            )
              .bind(myVal, myVal, myPower)
              .first();
            myRank = Number(rankRow?.rank ?? 1);
            myEntry = {
              nickname: myRow.nickname,
              power_score: myRow.power_score,
              tower_floor: myRow.tower_floor,
              cleared_biomes: myRow.cleared_biomes,
              prestige_count: myRow.prestige_count,
              hero_level: myRow.hero_level,
              pet_id: myRow.pet_id,
              is_founder: myRow.is_founder,
              is_me: true,
            };
          }
        }

        return jsonRes(
          {
            success: true,
            sort: sortKey,
            entries,
            my_rank: myRank,
            my_entry: myEntry,
            total_players: totalPlayers,
          },
          200,
          OPEN_CORS
        );
      } catch {
        return jsonRes({ success: false, error: "Sıralama yüklenemedi." }, 500, OPEN_CORS);
      }
    }

    return jsonRes({ error: "Not found" }, 404, OPEN_CORS);
  },
};
