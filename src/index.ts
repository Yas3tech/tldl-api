import { OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { swaggerUI } from "@hono/swagger-ui";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { requestId, type RequestIdVariables } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { analyze, transcribe, type Analysis } from "./ai.ts";
import { AUDIO_FORMATS, estimateDurationSec, sniffAudioFormat } from "./audio.ts";
import { LIMITS, READING_WORDS_PER_SECOND, REPLY_LANGUAGES, REPLY_TONES, SERVICE, type ReplyLanguage, type ReplyTone } from "./config.ts";
import { ApiError, type ErrorDetail } from "./errors.ts";
import { detectLanguage, isLanguageCode } from "./lang.ts";
import { ErrorSchema, HealthSchema, MetaSchema, ResultSchema, TextRequestSchema, VoiceRequestSchema } from "./schemas.ts";

type AppEnv = { Bindings: Env; Variables: RequestIdVariables };

const ERROR_CODES: Record<number, string> = {
  400: "bad_request",
  404: "not_found",
  405: "method_not_allowed",
  413: "payload_too_large",
  415: "unsupported_media_type",
  429: "rate_limited",
};

function errorBody(c: Context<AppEnv>, code: string, message: string, details?: ErrorDetail[]) {
  return { error: { code, message, ...(details?.length ? { details } : {}) }, request_id: c.get("requestId") ?? "" };
}

const app = new OpenAPIHono<AppEnv>({
  defaultHook: (result, c) => {
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.map(String).join(".") || "body",
        message: issue.message,
      }));
      return c.json(errorBody(c as Context<AppEnv>, "validation_error", "The request is invalid. See details.", details), 400);
    }
  },
});

app.use("*", requestId());

app.use("*", async (c, next) => {
  const started = Date.now();
  await next();
  console.log(
    JSON.stringify({ request_id: c.get("requestId"), method: c.req.method, path: c.req.path, status: c.res.status, ms: Date.now() - started }),
  );
});

app.use("*", secureHeaders({ crossOriginResourcePolicy: "cross-origin", crossOriginEmbedderPolicy: false }));

app.use(
  "/v1/*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type"],
    exposeHeaders: ["X-Request-Id", "Retry-After", "RateLimit-Policy"],
    maxAge: 86400,
  }),
);

const rateLimit =
  (binding: "VOICE_LIMITER" | "TEXT_LIMITER", perMinute: number): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (c.req.method !== "POST") return next();
    const key = c.req.header("cf-connecting-ip") ?? "unknown";
    let success = true;
    try {
      ({ success } = await c.env[binding].limit({ key }));
    } catch (error) {
      console.error(JSON.stringify({ level: "error", source: "rate-limiter", message: String(error).slice(0, 200) }));
    }
    c.header("RateLimit-Policy", `${perMinute};w=60`);
    if (!success) {
      throw new ApiError(429, "rate_limited", `Too many requests: max ${perMinute} per minute per IP address. Try again in a minute.`, {
        headers: { "Retry-After": "60" },
      });
    }
    await next();
  };

const requireContentType =
  (type: string): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (c.req.method === "POST" && !(c.req.header("content-type") ?? "").toLowerCase().startsWith(type)) {
      throw new ApiError(415, "unsupported_media_type", `Send this request with Content-Type: ${type}.`);
    }
    await next();
  };

const limitBody = (maxSize: number, message: string): MiddlewareHandler<AppEnv> =>
  bodyLimit({
    maxSize,
    onError: () => {
      throw new ApiError(413, "payload_too_large", message);
    },
  });

app.use(
  "/v1/voice",
  rateLimit("VOICE_LIMITER", LIMITS.voicePerMinute),
  requireContentType("multipart/form-data"),
  limitBody(LIMITS.maxAudioBytes + 64 * 1024, `Audio files are limited to ${LIMITS.maxAudioBytes / 1024 / 1024} MB.`),
);

app.use(
  "/v1/text",
  rateLimit("TEXT_LIMITER", LIMITS.textPerMinute),
  requireContentType("application/json"),
  limitBody(LIMITS.maxTextBodyBytes, `The JSON body is limited to ${LIMITS.maxTextBodyBytes / 1024} KB.`),
);

const errorResponse = (description: string) => ({ description, content: { "application/json": { schema: ErrorSchema } } });

const commonErrors = {
  400: errorResponse("Invalid input (missing field, wrong value, malformed body)."),
  413: errorResponse("Request body or audio file too large."),
  415: errorResponse("Wrong Content-Type or unsupported audio format."),
  429: errorResponse("Rate limit reached for this IP address. See the Retry-After header."),
  502: errorResponse("The AI model failed. Try again."),
  503: errorResponse("The free daily AI quota is used up."),
};

const voiceRoute = createRoute({
  method: "post",
  path: "/v1/voice",
  tags: ["Summarize"],
  summary: "Summarize a voice note",
  description:
    "Upload a voice note (multipart/form-data). The audio is transcribed with Whisper, then analysed by an LLM. You get the transcript, a TL;DR, key points, the requests, dates, places, amounts, whether you need to reply, and a reply you can send back.",
  request: { body: { required: true, content: { "multipart/form-data": { schema: VoiceRequestSchema } } } },
  responses: {
    200: { description: "Voice note summarized.", content: { "application/json": { schema: ResultSchema } } },
    ...commonErrors,
    422: errorResponse("Audio too long or no speech detected."),
  },
});

const textRoute = createRoute({
  method: "post",
  path: "/v1/text",
  tags: ["Summarize"],
  summary: "Summarize a long text message",
  description: "Same analysis as /v1/voice, for a long chat message, an e-mail or a transcript you already have.",
  request: { body: { required: true, content: { "application/json": { schema: TextRequestSchema } } } },
  responses: {
    200: { description: "Message summarized.", content: { "application/json": { schema: ResultSchema } } },
    ...commonErrors,
  },
});

const metaRoute = createRoute({
  method: "get",
  path: "/v1/meta",
  tags: ["Info"],
  summary: "Supported languages, formats and limits",
  responses: { 200: { description: "API capabilities.", content: { "application/json": { schema: MetaSchema } } } },
});

const healthRoute = createRoute({
  method: "get",
  path: "/health",
  tags: ["Info"],
  summary: "Health check",
  responses: { 200: { description: "The API is up.", content: { "application/json": { schema: HealthSchema } } } },
});

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

function buildResult(
  c: Context<AppEnv>,
  options: {
    started: number;
    analysis: Analysis;
    replyLanguage: ReplyLanguage;
    tone: ReplyTone;
    input: {
      type: "voice" | "text";
      format: string | null;
      bytes: number;
      durationSec: number | null;
      language: string | null;
      languageConfidence: number | null;
      words: number;
    };
    transcript: string | null;
  },
) {
  const { analysis, input } = options;
  const language = isLanguageCode(input.language) ? input.language : isLanguageCode(analysis.language) ? analysis.language : null;
  const summaryWords = countWords([analysis.tldr, ...analysis.key_points, ...analysis.requests].join(" "));
  const original = Math.round(input.durationSec ?? input.words / READING_WORDS_PER_SECOND);
  const read = Math.max(1, Math.ceil(summaryWords / READING_WORDS_PER_SECOND));
  return {
    id: c.get("requestId"),
    input: {
      type: input.type,
      format: input.format,
      bytes: input.bytes,
      duration_seconds: input.durationSec,
      language,
      language_confidence: input.languageConfidence,
      words: input.words,
    },
    transcript: options.transcript,
    summary: {
      tldr: analysis.tldr,
      key_points: analysis.key_points,
      requests: analysis.requests,
      dates_times: analysis.dates_times,
      places: analysis.places,
      amounts: analysis.amounts,
    },
    reply: {
      needed: analysis.needs_reply,
      urgency: analysis.urgency,
      language: options.replyLanguage === "auto" ? (language ?? "auto") : options.replyLanguage,
      tone: options.tone,
      suggested: analysis.suggested_reply,
    },
    mood: analysis.mood,
    stats: { original_seconds: original, read_seconds: read, time_saved_seconds: Math.max(0, original - read) },
    meta: {
      models: { transcription: input.type === "voice" ? c.env.STT_MODEL : null, analysis: c.env.LLM_MODEL },
      processing_ms: Date.now() - options.started,
    },
  };
}

app.openapi(voiceRoute, async (c) => {
  const started = Date.now();
  const form = c.req.valid("form");
  const file = form.audio;
  if (file.size === 0) {
    throw new ApiError(400, "validation_error", "The audio file is empty.", { details: [{ field: "audio", message: "File is empty" }] });
  }
  if (file.size > LIMITS.maxAudioBytes) {
    throw new ApiError(413, "payload_too_large", `Audio files are limited to ${LIMITS.maxAudioBytes / 1024 / 1024} MB.`);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = sniffAudioFormat(bytes);
  if (!format) {
    throw new ApiError(
      415,
      "unsupported_audio_format",
      `This file is not a supported audio file. Accepted formats: ${AUDIO_FORMATS.join(", ")}. The check is done on the file content, not on its name.`,
    );
  }
  const estimated = estimateDurationSec(bytes, format);
  if (estimated !== null && estimated > LIMITS.maxAudioSeconds) {
    throw new ApiError(422, "audio_too_long", `Voice notes are limited to ${LIMITS.maxAudioSeconds / 60} minutes. This one lasts about ${Math.round(estimated)} seconds.`);
  }
  if (estimated === null && bytes.length > LIMITS.maxUnknownDurationBytes) {
    throw new ApiError(422, "audio_too_long", `The duration of this file could not be read, so it is limited to ${LIMITS.maxUnknownDurationBytes / 1024 / 1024} MB.`);
  }
  const stt = await transcribe(c.env, bytes);
  if (countWords(stt.text) < 2) {
    throw new ApiError(422, "no_speech_detected", "No speech was detected in this audio file.");
  }
  const analysis = await analyze(c.env, {
    message: stt.text,
    source: "voice",
    detectedLanguage: stt.language,
    replyLanguage: form.reply_language,
    tone: form.reply_tone,
    senderName: form.sender_name,
  });
  return c.json(
    buildResult(c, {
      started,
      analysis,
      replyLanguage: form.reply_language,
      tone: form.reply_tone,
      transcript: stt.text,
      input: {
        type: "voice",
        format,
        bytes: bytes.length,
        durationSec: stt.durationSec ?? estimated,
        language: stt.language,
        languageConfidence: stt.languageConfidence,
        words: countWords(stt.text),
      },
    }),
    200,
  );
});

app.openapi(textRoute, async (c) => {
  const started = Date.now();
  const body = c.req.valid("json");
  const detected = detectLanguage(body.text);
  const analysis = await analyze(c.env, {
    message: body.text,
    source: "text",
    detectedLanguage: detected,
    replyLanguage: body.reply_language,
    tone: body.reply_tone,
    senderName: body.sender_name,
  });
  return c.json(
    buildResult(c, {
      started,
      analysis,
      replyLanguage: body.reply_language,
      tone: body.reply_tone,
      transcript: null,
      input: {
        type: "text",
        format: null,
        bytes: new TextEncoder().encode(body.text).length,
        durationSec: null,
        language: detected,
        languageConfidence: null,
        words: countWords(body.text),
      },
    }),
    200,
  );
});

app.openapi(metaRoute, (c) =>
  c.json(
    {
      name: SERVICE.name,
      version: SERVICE.version,
      repository: SERVICE.repository,
      reply_languages: [...REPLY_LANGUAGES],
      reply_tones: [...REPLY_TONES],
      audio_formats: [...AUDIO_FORMATS],
      limits: {
        max_audio_mb: LIMITS.maxAudioBytes / 1024 / 1024,
        max_audio_seconds: LIMITS.maxAudioSeconds,
        max_text_chars: LIMITS.maxTextChars,
        voice_requests_per_minute: LIMITS.voicePerMinute,
        text_requests_per_minute: LIMITS.textPerMinute,
      },
      models: { transcription: c.env.STT_MODEL, analysis: c.env.LLM_MODEL },
    },
    200,
  ),
);

app.openapi(healthRoute, (c) => c.json({ status: "ok" as const, service: SERVICE.slug, version: SERVICE.version, time: new Date().toISOString() }, 200));

app.doc31("/openapi.json", (c) => ({
  openapi: "3.1.0",
  info: {
    title: SERVICE.name,
    version: SERVICE.version,
    description: [
      "**TL;DL — Too Long; Didn't Listen.** Send a long voice note (or a long message) and get the 10-second version: a TL;DR, the key points, what the sender asks you, dates, places and amounts, whether you must reply, and a reply you can send back.",
      "",
      `Free and public, no API key. Limits per IP address: ${LIMITS.voicePerMinute} voice notes and ${LIMITS.textPerMinute} text requests per minute. Nothing is stored: audio and text are processed in memory and forgotten.`,
      "",
      `Source code: ${SERVICE.repository}`,
    ].join("\n"),
    license: { name: "MIT" },
  },
  servers: [{ url: new URL(c.req.url).origin }],
  tags: [
    { name: "Summarize", description: "The AI endpoints." },
    { name: "Info", description: "Health and capabilities." },
  ],
}));

app.get("/docs", swaggerUI({ url: "/openapi.json", title: "TL;DL API docs" }));

app.notFound((c) => c.json(errorBody(c, "not_found", `No route for ${c.req.method} ${c.req.path}. See /docs for the documentation.`), 404));

app.onError((error, c) => {
  if (error instanceof ApiError) {
    for (const [name, value] of Object.entries(error.headers ?? {})) c.header(name, value);
    return c.json(errorBody(c, error.code, error.message, error.details), error.status);
  }
  if (error instanceof HTTPException) {
    const status = error.status as ContentfulStatusCode;
    return c.json(errorBody(c, ERROR_CODES[status] ?? "http_error", error.message || "Request failed."), status);
  }
  console.error(JSON.stringify({ level: "error", request_id: c.get("requestId"), message: error.message }));
  return c.json(errorBody(c, "internal_error", "Something went wrong on our side."), 500);
});

export default app;
