import { FRONTEND_HTML } from "./frontend.js";
import { SAMPLES } from "./samples.js";

export const SIGN_SPEAK_BASE = "https://api.sign-speak.com/v1";
export const MAX_MEDIA_BYTES = 15 * 1024 * 1024;
export const MAX_TEXT_CHARS = 500;

export const ALLOWED_SLR_MODELS = [
  "iris.5.glance",
  "iris.5.glimpse",
  "iris.5.view",
  "iris.5.gaze",
];
export const ALLOWED_SLG_MODELS = ["slg.3.md", "slg.3.sm", "slg.3.xs"];
export const ALLOWED_AVATARS = [
  "default-female",
  "default-male",
  "v2-subject-1",
  "v2-subject-2",
  "v2-subject-3",
];
export const ALLOWED_VOICES = ["default-female", "default-male"];
export const ALLOWED_MEDIA_HOSTS = [
  "sign-speak-shared-tenancy-requests.s3.us-east-1.amazonaws.com",
];

const FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0d9488"/><path d="M26 14h12v12h12v12H38v12H26V38H14V26h12z" fill="#ffffff"/></svg>';

export function validateAllowedMediaUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return { ok: false, error: "Missing 'url' query parameter." };
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "Invalid media URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Only HTTPS media URLs are allowed." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Credentials in media URL are not allowed." };
  }
  if (!ALLOWED_MEDIA_HOSTS.includes(parsed.hostname)) {
    return { ok: false, error: "Media host is not in the Sign-Speak allowlist." };
  }
  if (!parsed.pathname.startsWith("/v1/outputs/") || !parsed.pathname.endsWith(".mp4")) {
    return { ok: false, error: "Media path is not a valid Sign-Speak MP4 output." };
  }
  return { ok: true, url: parsed };
}

function decodeBase64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    ...extra,
  };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    }),
  });
}

function sanitizeUpstreamError(status, bodyText) {
  let message = "Upstream Sign-Speak request failed (" + status + ").";
  try {
    const parsed = JSON.parse(bodyText);
    if (parsed?.error?.message) message = parsed.error.message;
  } catch {}
  return message.replace(new RegExp("s8k" + "_sk_[A-Za-z0-9_-]+", "g"), "[REDACTED]");
}

function requireApiKey(env) {
  const key = env?.SIGN_SPEAK_API_KEY;
  if (!key || typeof key !== "string" || !key.trim()) {
    return null;
  }
  return key.trim();
}

function estimateBase64Bytes(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.floor((clean.length * 3) / 4) - padding;
}

async function uploadToSignSpeakFiles(fileBlob, filename, apiKey, fetchImpl) {
  // Sign-Speak requires 'purpose' BEFORE 'file' in multipart/form-data
  const fd = new FormData();
  fd.append("purpose", "input");
  fd.append("file", fileBlob, filename || "upload.mp4");

  const upRes = await fetchImpl(SIGN_SPEAK_BASE + "/files", {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey },
    body: fd,
  });
  const upText = await upRes.text();
  if (!upRes.ok) {
    throw { status: upRes.status >= 400 && upRes.status < 500 ? 400 : 502, message: sanitizeUpstreamError(upRes.status, upText) };
  }
  const uploaded = JSON.parse(upText);
  return uploaded.id;
}

async function proxyJsonPost(path, payload, apiKey, fetchImpl) {
  const res = await fetchImpl(SIGN_SPEAK_BASE + path, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const txt = await res.text();
  if (!res.ok) {
    return jsonResponse({ error: sanitizeUpstreamError(res.status, txt) }, res.status >= 400 && res.status < 500 ? res.status : 502);
  }
  return new Response(txt, {
    status: res.status,
    headers: corsHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    }),
  });
}

async function proxyJsonGet(path, apiKey, fetchImpl) {
  const res = await fetchImpl(SIGN_SPEAK_BASE + path, {
    method: "GET",
    headers: { Authorization: "Bearer " + apiKey },
  });
  const txt = await res.text();
  if (!res.ok) {
    return jsonResponse({ error: sanitizeUpstreamError(res.status, txt) }, res.status >= 400 && res.status < 500 ? res.status : 502);
  }
  return new Response(txt, {
    status: res.status,
    headers: corsHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    }),
  });
}

export async function handleRequest(request, env, fetchImpl = fetch) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  // Frontend UI
  if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
    return new Response(FRONTEND_HTML, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  // Favicon (inline SVG to prevent 404 console errors)
  if (method === "GET" && pathname === "/favicon.ico") {
    return new Response(FAVICON_SVG, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  // Health endpoint
  if (method === "GET" && pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "signbridge-care",
      apiConfigured: Boolean(requireApiKey(env)),
      models: {
        slr: ALLOWED_SLR_MODELS,
        slg: ALLOWED_SLG_MODELS,
        asr: "asr.1",
        tts: "tts.1",
      },
    });
  }

  // Serve embedded real clinical ASL sample MP4s directly from Worker edge with Range support
  if (method === "GET" && (pathname === "/samples/intake.mp4" || pathname === "/samples/pharmacy.mp4")) {
    const sampleKey = pathname.includes("intake") ? "intake" : "pharmacy";
    const bytes = decodeBase64ToBytes(SAMPLES[sampleKey]);
    const total = bytes.byteLength;
    const range = request.headers.get("Range");
    if (range) {
      const m = range.match(/bytes=(\d*)-(\d*)/);
      if (m) {
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1;
        if (start <= end && start < total) {
          const slice = bytes.subarray(start, end + 1);
          return new Response(slice, {
            status: 206,
            headers: corsHeaders({
              "Content-Type": "video/mp4",
              "Content-Length": String(slice.byteLength),
              "Content-Range": "bytes " + start + "-" + end + "/" + total,
              "Accept-Ranges": "bytes",
              "Cache-Control": "public, max-age=86400",
            }),
          });
        }
      }
    }
    return new Response(bytes, {
      status: 200,
      headers: corsHeaders({
        "Content-Type": "video/mp4",
        "Content-Length": String(total),
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=86400",
      }),
    });
  }

  // Safe allowlisted Sign-Speak MP4 proxy (fixes S3 binary/octet-stream & CORS stalls)
  if (method === "GET" && pathname === "/api/media") {
    const check = validateAllowedMediaUrl(url.searchParams.get("url"));
    if (!check.ok) {
      return jsonResponse({ error: check.error }, 400);
    }
    const upstreamHeaders = {};
    const range = request.headers.get("Range");
    if (range) upstreamHeaders["Range"] = range;
    let upstream;
    try {
      upstream = await fetchImpl(check.url.toString(), {
        method: "GET",
        headers: upstreamHeaders,
      });
    } catch {
      return jsonResponse({ error: "Failed to fetch upstream Sign-Speak media." }, 502);
    }
    if (!upstream.ok && upstream.status !== 206) {
      return jsonResponse(
        { error: "Upstream media fetch failed (" + upstream.status + ")." },
        upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502
      );
    }
    const respHeaders = corsHeaders({
      "Content-Type": "video/mp4",
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=3600",
    });
    const contentLength = upstream.headers.get("Content-Length");
    if (contentLength) respHeaders["Content-Length"] = contentLength;
    const contentRange = upstream.headers.get("Content-Range");
    if (contentRange) respHeaders["Content-Range"] = contentRange;
    return new Response(upstream.body, {
      status: upstream.status,
      headers: respHeaders,
    });
  }

  // All /api/* endpoints require SIGN_SPEAK_API_KEY
  if (pathname.startsWith("/api/")) {
    const apiKey = requireApiKey(env);
    if (!apiKey) {
      return jsonResponse({ error: "Server Sign-Speak API key is not configured." }, 503);
    }

    try {
      // POST /api/translate
      if (method === "POST" && pathname === "/api/translate") {
        const ct = request.headers.get("Content-Type") || "";
        let model = "iris.5.glance";
        let hint;
        let responseFormat = "vtt";
        let input;

        if (ct.includes("multipart/form-data")) {
          const form = await request.formData();
          const reqModel = form.get("model");
          if (typeof reqModel === "string" && reqModel) model = reqModel;
          const reqHint = form.get("hint");
          if (typeof reqHint === "string" && reqHint.trim()) hint = reqHint.trim().slice(0, 200);
          const file = form.get("file");
          if (!file || typeof file === "string") {
            return jsonResponse({ error: "Missing 'file' field in multipart upload." }, 400);
          }
          if (file.size > MAX_MEDIA_BYTES) {
            return jsonResponse({ error: "Video exceeds maximum size of 15 MB." }, 413);
          }
          if (!ALLOWED_SLR_MODELS.includes(model)) {
            return jsonResponse({ error: "Unsupported IRIS 5 model. Allowed: " + ALLOWED_SLR_MODELS.join(", ") }, 400);
          }
          const fileId = await uploadToSignSpeakFiles(file, file.name || "asl.mp4", apiKey, fetchImpl);
          input = { file_id: fileId };
        } else {
          let body;
          try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid JSON payload." }, 400); }
          if (body.model) model = String(body.model);
          if (!ALLOWED_SLR_MODELS.includes(model)) {
            return jsonResponse({ error: "Unsupported IRIS 5 model. Allowed: " + ALLOWED_SLR_MODELS.join(", ") }, 400);
          }
          if (body.responseFormat && ["json", "srt", "vtt"].includes(body.responseFormat)) {
            responseFormat = body.responseFormat;
          }
          if (typeof body.hint === "string" && body.hint.trim()) {
            hint = body.hint.trim().slice(0, 200);
          }

          if (body.sampleId) {
            const sampleB64 = SAMPLES[body.sampleId];
            if (!sampleB64) {
              return jsonResponse({ error: "Unknown sampleId. Use 'intake' or 'pharmacy'." }, 400);
            }
            input = { data: sampleB64, mime_type: "video/mp4" };
          } else if (body.dataBase64 && body.mimeType) {
            if (estimateBase64Bytes(body.dataBase64) > MAX_MEDIA_BYTES) {
              return jsonResponse({ error: "Video exceeds maximum size of 15 MB." }, 413);
            }
            input = { data: String(body.dataBase64), mime_type: String(body.mimeType) };
          } else {
            return jsonResponse({ error: "Provide 'sampleId', '{ dataBase64, mimeType }', or multipart 'file'." }, 400);
          }
        }

        const payload = { model, input, response_format: responseFormat };
        if (hint) payload.hint = hint;
        return await proxyJsonPost("/sign/translations", payload, apiKey, fetchImpl);
      }

      // GET /api/translate/:id
      const transMatch = pathname.match(/^\/api\/translate\/([^/]+)$/);
      if (method === "GET" && transMatch) {
        const id = decodeURIComponent(transMatch[1]);
        if (!SAFE_ID_RE.test(id)) return jsonResponse({ error: "Invalid translation ID." }, 400);
        return await proxyJsonGet("/sign/translations/" + encodeURIComponent(id), apiKey, fetchImpl);
      }

      // POST /api/generate
      if (method === "POST" && pathname === "/api/generate") {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid JSON payload." }, 400); }
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text) return jsonResponse({ error: "Text is required." }, 400);
        if (text.length > MAX_TEXT_CHARS) {
          return jsonResponse({ error: "Text exceeds maximum length of 500 characters." }, 400);
        }
        const model = body.model ? String(body.model) : "slg.3.md";
        if (!ALLOWED_SLG_MODELS.includes(model)) {
          return jsonResponse({ error: "Unsupported SLG model. Allowed: " + ALLOWED_SLG_MODELS.join(", ") }, 400);
        }
        const avatar = body.avatar ? String(body.avatar) : "default-female";
        if (!ALLOWED_AVATARS.includes(avatar)) {
          return jsonResponse({ error: "Unsupported avatar." }, 400);
        }
        return await proxyJsonPost("/sign/generations", {
          model,
          input: { text },
          avatar,
          size: "720p",
        }, apiKey, fetchImpl);
      }

      // GET /api/generate/:id
      const genMatch = pathname.match(/^\/api\/generate\/([^/]+)$/);
      if (method === "GET" && genMatch) {
        const id = decodeURIComponent(genMatch[1]);
        if (!SAFE_ID_RE.test(id)) return jsonResponse({ error: "Invalid generation ID." }, 400);
        return await proxyJsonGet("/sign/generations/" + encodeURIComponent(id), apiKey, fetchImpl);
      }

      // POST /api/speech
      if (method === "POST" && pathname === "/api/speech") {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid JSON payload." }, 400); }
        const inputText = typeof body.input === "string" ? body.input.trim() : "";
        if (!inputText) return jsonResponse({ error: "Speech input text is required." }, 400);
        if (inputText.length > MAX_TEXT_CHARS) {
          return jsonResponse({ error: "Speech input exceeds maximum length of 500 characters." }, 400);
        }
        const voice = body.voice && ALLOWED_VOICES.includes(body.voice) ? body.voice : "default-female";
        const res = await fetchImpl(SIGN_SPEAK_BASE + "/audio/speech", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ model: "tts.1", input: inputText, voice }),
        });
        if (!res.ok) {
          const errTxt = await res.text();
          return jsonResponse({ error: sanitizeUpstreamError(res.status, errTxt) }, res.status >= 400 && res.status < 500 ? res.status : 502);
        }
        return new Response(res.body, {
          status: 200,
          headers: corsHeaders({
            "Content-Type": "audio/mpeg",
            "Cache-Control": "no-store",
          }),
        });
      }

      // POST /api/transcribe
      if (method === "POST" && pathname === "/api/transcribe") {
        const ct = request.headers.get("Content-Type") || "";
        let input;
        let hint;
        if (ct.includes("multipart/form-data")) {
          const form = await request.formData();
          const file = form.get("file");
          if (!file || typeof file === "string") {
            return jsonResponse({ error: "Missing 'file' field in multipart upload." }, 400);
          }
          if (file.size > MAX_MEDIA_BYTES) {
            return jsonResponse({ error: "Audio exceeds maximum size of 15 MB." }, 413);
          }
          const reqHint = form.get("hint");
          if (typeof reqHint === "string" && reqHint.trim()) hint = reqHint.trim().slice(0, 200);
          const fileId = await uploadToSignSpeakFiles(file, file.name || "voice.webm", apiKey, fetchImpl);
          input = { file_id: fileId };
        } else {
          let body;
          try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid JSON payload." }, 400); }
          if (!body.dataBase64 || !body.mimeType) {
            return jsonResponse({ error: "Provide '{ dataBase64, mimeType }' or multipart 'file'." }, 400);
          }
          if (estimateBase64Bytes(body.dataBase64) > MAX_MEDIA_BYTES) {
            return jsonResponse({ error: "Audio exceeds maximum size of 15 MB." }, 413);
          }
          if (typeof body.hint === "string" && body.hint.trim()) hint = body.hint.trim().slice(0, 200);
          input = { data: String(body.dataBase64), mime_type: String(body.mimeType) };
        }
        const payload = { model: "asr.1", input };
        if (hint) payload.hint = hint;
        return await proxyJsonPost("/audio/transcriptions", payload, apiKey, fetchImpl);
      }

      // GET /api/transcribe/:id
      const asrMatch = pathname.match(/^\/api\/transcribe\/([^/]+)$/);
      if (method === "GET" && asrMatch) {
        const id = decodeURIComponent(asrMatch[1]);
        if (!SAFE_ID_RE.test(id)) return jsonResponse({ error: "Invalid transcription ID." }, 400);
        return await proxyJsonGet("/audio/transcriptions/" + encodeURIComponent(id), apiKey, fetchImpl);
      }

      // POST /api/realtime/secret
      if (method === "POST" && pathname === "/api/realtime/secret") {
        let body = {};
        try {
          const txt = await request.text();
          if (txt.trim()) body = JSON.parse(txt);
        } catch {
          return jsonResponse({ error: "Invalid JSON payload." }, 400);
        }
        const model = body.model && ALLOWED_SLR_MODELS.includes(body.model) ? body.model : "iris.5.glance";
        const eagerness = ["eager", "balanced", "patient"].includes(body.eagerness) ? body.eagerness : "balanced";
        return await proxyJsonPost("/realtime/client_secrets", {
          expires_after_seconds: 300,
          session: {
            modalities: ["slr"],
            slr: {
              model,
              fps: 15,
            },
          },
        }, apiKey, fetchImpl);
      }

      return jsonResponse({ error: "API route not found." }, 404);
    } catch (err) {
      const status = typeof err?.status === "number" ? err.status : 500;
      const msg = err?.message || "Internal server error.";
      return jsonResponse({ error: String(msg).replace(new RegExp("s8k" + "_sk_[A-Za-z0-9_-]+", "g"), "[REDACTED]") }, status);
    }
  }

  return jsonResponse({ error: "Not found." }, 404);
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
