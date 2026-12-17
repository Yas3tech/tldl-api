import { readFileSync } from "node:fs";

const base = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const withAi = !process.argv.includes("--no-ai");
const results = [];

const sample = (name) => new Blob([readFileSync(new URL(`../public/samples/${name}`, import.meta.url))]);
const fixture = (name) => new Blob([readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url))]);

async function check(name, request, expectStatus, verify = () => true) {
  const started = Date.now();
  let status = 0;
  let body;
  try {
    let response = await request();
    if (response.status === 429 && expectStatus !== 429) {
      const wait = Math.min(Number(response.headers.get("retry-after") ?? 60), 65);
      console.log(`  rate limited on "${name}", waiting ${wait}s as asked by Retry-After...`);
      await response.arrayBuffer();
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      response = await request();
    }
    status = response.status;
    const text = await response.text();
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    const ok = status === expectStatus && verify(body, response);
    results.push({ ok, name, status, ms: Date.now() - started });
    return body;
  } catch (error) {
    results.push({ ok: false, name, status, ms: Date.now() - started, error: String(error) });
    return undefined;
  }
}

const form = (fields) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value instanceof Blob) data.append(key, value, `${key}.bin`);
    else data.append(key, value);
  }
  return data;
};

const postJson = (path, body) =>
  fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

await check("GET /health", () => fetch(`${base}/health`), 200, (b) => b.status === "ok");
await check("GET /v1/meta", () => fetch(`${base}/v1/meta`), 200, (b) => b.audio_formats.includes("ogg"));
await check("GET /openapi.json", () => fetch(`${base}/openapi.json`), 200, (b) => b.openapi === "3.1.0" && "/v1/voice" in b.paths);
await check("GET /docs", () => fetch(`${base}/docs`), 200, (b) => typeof b === "string" && b.includes("swagger"));
await check("GET / (landing page)", () => fetch(`${base}/`), 200, (b) => typeof b === "string" && b.includes("TL;DL"));
await check("unknown route -> 404", () => fetch(`${base}/v1/nope`), 404, (b) => b.error.code === "not_found");
await check("voice without multipart -> 415", () => postJson("/v1/voice", { audio: "x" }), 415, (b) => b.error.code === "unsupported_media_type");
await check("voice without file -> 400", () => fetch(`${base}/v1/voice`, { method: "POST", body: form({ reply_language: "fr" }) }), 400, (b) =>
  b.error.details.some((d) => d.field === "audio"),
);
await check("voice with fake mp3 -> 415", () => fetch(`${base}/v1/voice`, { method: "POST", body: form({ audio: fixture("fake.mp3") }) }), 415, (b) =>
  b.error.code === "unsupported_audio_format",
);
await check("voice with unknown language -> 400", () =>
  fetch(`${base}/v1/voice`, { method: "POST", body: form({ audio: fixture("clip-2s.ogg"), reply_language: "klingon" }) }), 400, (b) =>
  b.error.details.some((d) => d.field === "reply_language"),
);
await check("voice with too long sender_name -> 400", () =>
  fetch(`${base}/v1/voice`, { method: "POST", body: form({ audio: fixture("clip-2s.ogg"), sender_name: "x".repeat(41) }) }), 400, (b) =>
  b.error.details.some((d) => d.field === "sender_name"),
);
await check("voice file over 4 MB -> 413", () =>
  fetch(`${base}/v1/voice`, { method: "POST", body: form({ audio: new Blob([new Uint8Array(4.5 * 1024 * 1024)]) }) }), 413, (b) =>
  b.error.code === "payload_too_large",
);
await check("text too short -> 400", () => postJson("/v1/text", { text: "hi" }), 400, (b) => b.error.details.some((d) => d.field === "text"));
await check("text with unknown field -> 400", () => postJson("/v1/text", { text: "x".repeat(30), admin: true }), 400, (b) => b.error.code === "validation_error");
await check("text malformed JSON -> 400", () =>
  fetch(`${base}/v1/text`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json" }), 400, (b) => b.error.code === "bad_request",
);
await check("text body over 48 KB -> 413", () => postJson("/v1/text", { text: "a ".repeat(30000) }), 413, (b) => b.error.code === "payload_too_large");

if (withAi) {
  const fr = await check("AI: French voice note (ogg)", () =>
    fetch(`${base}/v1/voice`, { method: "POST", body: form({ audio: sample("voice-fr.ogg"), sender_name: "Sami" }) }), 200, (b) =>
    b.input.language === "fr" && b.summary.tldr.length > 10 && b.reply.needed === true,
  );
  const nl = await check("AI: Dutch voice note, reply in French", () =>
    fetch(`${base}/v1/voice`, { method: "POST", body: form({ audio: sample("voice-nl.ogg"), reply_language: "fr", reply_tone: "neutral" }) }), 200, (b) =>
    b.input.language === "nl" && b.reply.language === "fr",
  );
  const text = await check("AI: long text message", () =>
    postJson("/v1/text", {
      text: "Hi! Quick update about the move on Sunday: the van is booked from 9:00 to 13:00 at the rental place on Avenue Louise. Can you bring tape and 10 boxes? We pay 60 euros each for the van. Please confirm tonight, I need to pay the deposit tomorrow morning.",
    }), 200, (b) => b.input.language === "en" && b.summary.requests.length > 0,
  );
  for (const [label, body] of [["fr", fr], ["nl", nl], ["text", text]]) {
    if (body?.summary) console.log(`\n[${label}] ${body.summary.tldr}\n  reply: ${body.reply.suggested}\n  saved: ${body.stats.time_saved_seconds}s, took ${body.meta.processing_ms} ms`);
  }
}

let limited = 0;
for (let i = 0; i < 25 && !limited; i++) {
  const response = await postJson("/v1/text", { text: "too short" });
  if (response.status === 429) limited = i + 1;
  await response.arrayBuffer();
}
results.push({ ok: limited > 0, name: `rate limit -> 429 (after ${limited || "no"} requests)`, status: limited ? 429 : 0, ms: 0 });

console.log(`\nSmoke test against ${base}\n`);
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${String(r.status).padEnd(3)}  ${String(r.ms).padStart(6)} ms  ${r.name}${r.error ? `  (${r.error})` : ""}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
