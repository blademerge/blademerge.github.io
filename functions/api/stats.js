const ALLOWED_ORIGINS = new Set([
  "https://mhmtkara1461.github.io",
  "https://blademerge-site.pages.dev",
]);
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.blademerge-site\.pages\.dev$/;

function isAllowedOrigin(origin) {
  if (!origin) return false;
  return ALLOWED_ORIGINS.has(origin) || PREVIEW_ORIGIN_RE.test(origin);
}

function corsHeadersFor(request) {
  const origin = request.headers.get("Origin") || "";
  const allowOrigin = isAllowedOrigin(origin) ? origin : "https://mhmtkara1461.github.io";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Vary": "Origin",
  };
}

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: corsHeadersFor(request) });
}

export async function onRequestGet({ request, env }) {
  if (!env || !env.DB) {
    return new Response(JSON.stringify({ count: 0, error: "DB binding missing" }), {
      status: 500,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...corsHeadersFor(request),
      },
    });
  }

  try {
    const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM registrations").first();
    return new Response(JSON.stringify({ count: Number(row?.count ?? 0) }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...corsHeadersFor(request),
      },
    });
  } catch {
    return new Response(JSON.stringify({ count: 0 }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...corsHeadersFor(request),
      },
    });
  }
}
