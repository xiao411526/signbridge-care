import test from "node:test";
import assert from "node:assert/strict";
import { handleRequest, MAX_TEXT_CHARS, MAX_MEDIA_BYTES } from "../src/worker.js";

const ENV = { SIGN_SPEAK_API_KEY: ["s8k", "sk", "test_dummy_key_12345"].join("_") };

test("GET /health reports apiConfigured accurately", async () => {
  const resOk = await handleRequest(new Request("https://example.com/health"), ENV);
  assert.equal(resOk.status, 200);
  const bodyOk = await resOk.json();
  assert.equal(bodyOk.ok, true);
  assert.equal(bodyOk.service, "signbridge-care");
  assert.equal(bodyOk.apiConfigured, true);
  assert.ok(bodyOk.models.slr.includes("iris.5.glance"));

  const resNoKey = await handleRequest(new Request("https://example.com/health"), {});
  const bodyNoKey = await resNoKey.json();
  assert.equal(bodyNoKey.apiConfigured, false);
});

test("GET / serves SignBridge Care HTML", async () => {
  const res = await handleRequest(new Request("https://example.com/"), ENV);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Type"), /text\/html/);
  const html = await res.text();
  assert.match(html, /SignBridge Care/);
  assert.match(html, /iris\.5\.glance/);
});

test("POST /api/translate rejects unconfigured key with 503", async () => {
  const res = await handleRequest(
    new Request("https://example.com/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sampleId: "intake" }),
    }),
    {}
  );
  assert.equal(res.status, 503);
});

test("POST /api/translate validates model and sampleId", async () => {
  const badModel = await handleRequest(
    new Request("https://example.com/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sampleId: "intake", model: "invalid.model" }),
    }),
    ENV
  );
  assert.equal(badModel.status, 400);

  const badSample = await handleRequest(
    new Request("https://example.com/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sampleId: "nonexistent" }),
    }),
    ENV
  );
  assert.equal(badSample.status, 400);
});

test("POST /api/translate forwards sampleId to Sign-Speak with iris.5.glance", async () => {
  let capturedUrl = "";
  let capturedBody = null;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ id: "slrtx_mock123", status: "queued", model: "iris.5.glance" }), { status: 202 });
  };
  const res = await handleRequest(
    new Request("https://example.com/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sampleId: "intake" }),
    }),
    ENV,
    mockFetch
  );
  assert.equal(res.status, 202);
  assert.equal(capturedUrl, "https://api.sign-speak.com/v1/sign/translations");
  assert.equal(capturedBody.model, "iris.5.glance");
  assert.equal(capturedBody.input.mime_type, "video/mp4");
  assert.ok(capturedBody.input.data.length > 1000);
});

test("POST /api/translate multipart puts purpose BEFORE file", async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/files")) {
      const keys = Array.from(init.body.keys());
      assert.deepEqual(keys.slice(0, 2), ["purpose", "file"]);
      return new Response(JSON.stringify({ id: "file_mock1", status: "ready" }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: "slrtx_mock2", status: "queued" }), { status: 202 });
  };

  const fd = new FormData();
  fd.append("model", "iris.5.view");
  fd.append("file", new Blob(["fake-mp4"], { type: "video/mp4" }), "clip.mp4");
  const res = await handleRequest(
    new Request("https://example.com/api/translate", { method: "POST", body: fd }),
    ENV,
    mockFetch
  );
  assert.equal(res.status, 202);
  assert.equal(calls.length, 2);
});

test("POST /api/generate enforces 500 char limit", async () => {
  const res = await handleRequest(
    new Request("https://example.com/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "a".repeat(MAX_TEXT_CHARS + 1) }),
    }),
    ENV
  );
  assert.equal(res.status, 400);
});

test("POST /api/speech returns audio/mpeg and redacts any key in upstream errors", async () => {
  const okFetch = async () => new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x64]), { status: 200 });
  const res = await handleRequest(
    new Request("https://example.com/api/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: "Hello", voice: "default-male" }),
    }),
    ENV,
    okFetch
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "audio/mpeg");

  const leakFetch = async () => new Response(JSON.stringify({ error: { message: "Bad key " + ["s8k", "sk", "secret999"].join("_") } }), { status: 401 });
  const errRes = await handleRequest(
    new Request("https://example.com/api/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: "Hello" }),
    }),
    ENV,
    leakFetch
  );
  assert.equal(errRes.status, 401);
  const errJson = await errRes.json();
  assert.doesNotMatch(errJson.error, new RegExp("s8k" + "_sk_"));
});

test("POST /api/realtime/secret requests slr modality with SAD enabled", async () => {
  let captured = null;
  const mockFetch = async (_url, init) => {
    captured = JSON.parse(init.body);
    return new Response(JSON.stringify({ client_secret: { value: "s8k_cs_mock" } }), { status: 200 });
  };
  const res = await handleRequest(
    new Request("https://example.com/api/realtime/secret", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "iris.5.glimpse" }),
    }),
    ENV,
    mockFetch
  );
  assert.equal(res.status, 200);
  assert.deepEqual(captured.session.modalities, ["slr"]);
  assert.equal(captured.session.slr.model, "iris.5.glimpse");
  assert.equal(captured.session.slr.fps, 15);
});

test("GET /api/translate/:id rejects path traversal / invalid IDs", async () => {
  const res = await handleRequest(new Request("https://example.com/api/translate/bad%20id!"), ENV);
  assert.equal(res.status, 400);
});

test("GET /samples/intake.mp4 serves embedded MP4 with Range support", async () => {
  const resFull = await handleRequest(new Request("https://example.com/samples/intake.mp4"), ENV);
  assert.equal(resFull.status, 200);
  assert.equal(resFull.headers.get("Content-Type"), "video/mp4");
  const buf = await resFull.arrayBuffer();
  assert.ok(buf.byteLength > 100000);

  const resRange = await handleRequest(
    new Request("https://example.com/samples/intake.mp4", { headers: { Range: "bytes=0-1023" } }),
    ENV
  );
  assert.equal(resRange.status, 206);
  assert.equal(resRange.headers.get("Content-Length"), "1024");
});

test("GET /favicon.ico returns 200 inline SVG icon", async () => {
  const res = await handleRequest(new Request("https://example.com/favicon.ico"), ENV);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "image/svg+xml");
  const svg = await res.text();
  assert.match(svg, /<svg[^>]*>/);
});

test("GET /api/media rejects missing, non-HTTPS, non-allowlisted host, and invalid paths", async () => {
  const cases = [
    "https://example.com/api/media",
    "https://example.com/api/media?url=not-a-url",
    "https://example.com/api/media?url=" + encodeURIComponent("http://sign-speak-shared-tenancy-requests.s3.us-east-1.amazonaws.com/v1/outputs/file_1.mp4"),
    "https://example.com/api/media?url=" + encodeURIComponent("https://evil.example.com/v1/outputs/file_1.mp4"),
    "https://example.com/api/media?url=" + encodeURIComponent("https://sign-speak-shared-tenancy-requests.s3.us-east-1.amazonaws.com/v1/secrets/file_1.mp4"),
    "https://example.com/api/media?url=" + encodeURIComponent("https://sign-speak-shared-tenancy-requests.s3.us-east-1.amazonaws.com/v1/outputs/file_1.txt"),
  ];
  for (const u of cases) {
    const res = await handleRequest(new Request(u), ENV);
    assert.equal(res.status, 400, "Expected 400 for " + u);
  }
});

test("GET /api/media proxies allowlisted Sign-Speak S3 MP4 with video/mp4, Accept-Ranges, and Cache-Control", async () => {
  const validS3 = "https://sign-speak-shared-tenancy-requests.s3.us-east-1.amazonaws.com/v1/outputs/file_abc123.mp4?X-Amz-Signature=deadbeef";
  let seenUrl = "";
  let seenRange = null;
  const mockFetch = async (u, init) => {
    seenUrl = u;
    seenRange = init?.headers?.Range || null;
    const body = new Uint8Array([0, 0, 0, 32, 102, 116, 121, 112]);
    return new Response(body, {
      status: seenRange ? 206 : 200,
      headers: {
        "Content-Type": "binary/octet-stream",
        "Content-Length": String(body.byteLength),
        ...(seenRange ? { "Content-Range": "bytes 0-7/8" } : {}),
      },
    });
  };
  const res = await handleRequest(
    new Request("https://example.com/api/media?url=" + encodeURIComponent(validS3), {
      headers: { Range: "bytes=0-7" },
    }),
    ENV,
    mockFetch
  );
  assert.equal(seenUrl, validS3);
  assert.equal(seenRange, "bytes=0-7");
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("Content-Type"), "video/mp4");
  assert.equal(res.headers.get("Accept-Ranges"), "bytes");
  assert.match(res.headers.get("Cache-Control") || "", /max-age=/);
  assert.equal(res.headers.get("Content-Range"), "bytes 0-7/8");
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.equal(bytes.byteLength, 8);
});
