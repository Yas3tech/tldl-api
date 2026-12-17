import { z } from "@hono/zod-openapi";
import { AUDIO_FORMATS } from "./audio.ts";
import { LIMITS, REPLY_LANGUAGES, REPLY_TONES } from "./config.ts";

const ReplyLanguageField = z.enum(REPLY_LANGUAGES).default("auto").openapi({
  description: "Language of the summary and the suggested reply. `auto` = same language as the voice note.",
  example: "auto",
});

const ReplyToneField = z.enum(REPLY_TONES).default("casual").openapi({
  description: "Tone of the suggested reply.",
  example: "casual",
});

const SenderNameField = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[\p{L}\p{M}' .-]+$/u, "Only letters, spaces, apostrophes, dots and hyphens are allowed")
  .optional()
  .openapi({ description: "Optional name of the person who sent the message.", example: "Sami" });

export const VoiceRequestSchema = z
  .object({
    audio: z.instanceof(File, { message: "Send the voice note as a file in the multipart field 'audio'" }).openapi({
      type: "string",
      format: "binary",
      description: `Voice note: ${AUDIO_FORMATS.join(", ")} (WhatsApp .opus/.ogg works). Max ${LIMITS.maxAudioBytes / 1024 / 1024} MB and ${LIMITS.maxAudioSeconds / 60} minutes. The format is detected from the file content, not from its name.`,
    }),
    reply_language: ReplyLanguageField,
    reply_tone: ReplyToneField,
    sender_name: SenderNameField,
  })
  .openapi("VoiceRequest");

export const TextRequestSchema = z
  .strictObject({
    text: z
      .string()
      .trim()
      .min(LIMITS.minTextChars, `text must contain at least ${LIMITS.minTextChars} characters`)
      .max(LIMITS.maxTextChars, `text can contain at most ${LIMITS.maxTextChars} characters`)
      .openapi({
        description: "A long chat message, e-mail or an existing transcript.",
        example:
          "Hey! So about Saturday: the match moved to 14:00 at the Molenbeek pitch. Can you bring your ball? Everyone pays 5 euros for the pitch. Tell me before Thursday evening if you come, otherwise I cancel the booking.",
      }),
    reply_language: ReplyLanguageField,
    reply_tone: ReplyToneField,
    sender_name: SenderNameField,
  })
  .openapi("TextRequest");

export const ResultSchema = z
  .object({
    id: z.string().openapi({ example: "3f1c2a9e-7b1d-4c55-9a0e-2a4f8f6c1d20" }),
    input: z.object({
      type: z.enum(["voice", "text"]),
      format: z.string().nullable().openapi({ example: "ogg" }),
      bytes: z.number().int().openapi({ example: 201825 }),
      duration_seconds: z.number().nullable().openapi({ example: 70.8 }),
      language: z.string().nullable().openapi({ example: "fr" }),
      language_confidence: z.number().nullable().openapi({ example: 0.99 }),
      words: z.number().int().openapi({ example: 231 }),
    }),
    transcript: z.string().nullable().openapi({ example: "Wesh frérot, ça va ? Bon écoute, je t'envoie un vocal…" }),
    summary: z.object({
      tldr: z.string().openapi({ example: "Le match est déplacé à samedi 14h : ramène ton ballon, paie 5 € et confirme avant jeudi soir." }),
      key_points: z.array(z.string()),
      requests: z.array(z.string()),
      dates_times: z.array(z.string()),
      places: z.array(z.string()),
      amounts: z.array(z.string()),
    }),
    reply: z.object({
      needed: z.boolean(),
      urgency: z.enum(["low", "medium", "high"]),
      language: z.string().openapi({ example: "fr" }),
      tone: z.enum(REPLY_TONES),
      suggested: z.string().openapi({ example: "Je viens samedi, je ramène le ballon et je te donne les 5 € sur place 👍" }),
    }),
    mood: z.string().openapi({ example: "enthousiaste" }),
    stats: z.object({
      original_seconds: z.number().openapi({ description: "Listening time of the voice note (or reading time of the text).", example: 71 }),
      read_seconds: z.number().openapi({ description: "Time needed to read the summary.", example: 12 }),
      time_saved_seconds: z.number().openapi({ example: 59 }),
    }),
    meta: z.object({
      models: z.object({ transcription: z.string().nullable(), analysis: z.string() }),
      processing_ms: z.number().int(),
    }),
  })
  .openapi("Result");

export const ErrorSchema = z
  .object({
    error: z.object({
      code: z.string().openapi({ example: "validation_error" }),
      message: z.string().openapi({ example: "The request is invalid." }),
      details: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
    }),
    request_id: z.string(),
  })
  .openapi("Error");

export const HealthSchema = z
  .object({
    status: z.literal("ok"),
    service: z.string(),
    version: z.string(),
    time: z.string(),
  })
  .openapi("Health");

export const MetaSchema = z
  .object({
    name: z.string(),
    version: z.string(),
    repository: z.string(),
    reply_languages: z.array(z.string()),
    reply_tones: z.array(z.string()),
    audio_formats: z.array(z.string()),
    limits: z.object({
      max_audio_mb: z.number(),
      max_audio_seconds: z.number(),
      max_text_chars: z.number(),
      voice_requests_per_minute: z.number(),
      text_requests_per_minute: z.number(),
    }),
    models: z.object({ transcription: z.string(), analysis: z.string() }),
  })
  .openapi("Meta");
