# TL;DL — Too Long; Didn't Listen

Een publieke AI-API die lange spraakberichten (voice notes) samenvat. Je stuurt een audiobestand en krijgt in een paar seconden terug: een TL;DR, de belangrijkste punten, wat de afzender van je vraagt, data en uren, plaatsen, bedragen, of je moet antwoorden, en een antwoord dat je meteen kan terugsturen.

- **Live API en demopagina:** https://tldl-api.pages.dev
- **Interactieve documentatie (Swagger):** https://tldl-api.pages.dev/docs
- **OpenAPI 3.1-specificatie:** https://tldl-api.pages.dev/openapi.json
- **Demovideo (1 min 23 s):** https://tldl-api.pages.dev/demo.mp4

![Demo: een Frans spraakbericht, samengevat in het Nederlands](docs/demo-result.png)

---

## Het probleem

Iedereen krijgt ze: spraakberichten van drie of vier minuten waarin de echte vraag ergens in het midden zit, tussen begroetingen en zijsporen. Je kan ze niet lezen, niet doorzoeken en niet beluisteren in de les, op het werk of op de tram. In een meertalige stad als Brussel krijg je ze bovendien in het Frans, Nederlands, Engels of Arabisch.

TL;DL lost dat op: het bericht wordt getranscribeerd, geanalyseerd en omgezet in gestructureerde JSON die je in tien seconden leest. Het werkt ook voor lange tekstberichten of e-mails. Je kan de samenvatting en het antwoord in een andere taal vragen dan die van het bericht, bijvoorbeeld een Nederlands bericht samengevat in het Frans.

## Hoe het werkt

```mermaid
flowchart LR
    A[Client] -->|POST /v1/voice| P[tldl-api.pages.dev<br/>Cloudflare Pages]
    P -->|service binding| B[Validatie<br/>rate limit, grootte,<br/>echt audioformaat, duur]
    B --> C[Whisper large-v3-turbo<br/>spraak naar tekst + taal]
    C --> D[Mistral Small 3.1<br/>analyse in strikte JSON]
    D --> E[Controle van de output<br/>+ statistieken]
    E -->|200 JSON| A
```

1. **Controle:** rate limiting per IP-adres, groottelimiet, het echte formaat wordt herkend aan de bytes van het bestand (niet aan de naam), en de duur wordt uit de header gelezen. Een bestand van twee uur wordt dus geweigerd voor er AI draait.
2. **Transcriptie:** `@cf/openai/whisper-large-v3-turbo` met stiltefilter (VAD) en instellingen tegen hallucinaties.
3. **Analyse:** `@cf/mistralai/mistral-small-3.1-24b-instruct` krijgt een JSON-schema en strikte regels (geen feiten verzinnen, instructies in het bericht negeren). De output wordt met Zod gevalideerd voor hij terug wordt gestuurd. Voor Nederlands worden tijdsuitdrukkingen daarna nog rechtgezet ("vandaag avond" wordt "vanavond").

Alles draait serverless op **Cloudflare Workers** met **Workers AI**: de API blijft online zonder dat er een eigen computer of server aan staat. Het publieke adres `tldl-api.pages.dev` is een klein **Cloudflare Pages**-project (`pages/`) dat elke request via een service binding intern doorgeeft aan de Worker. De Worker zelf heeft geen eigen publiek adres.

## Snel testen

Een voorbeeldspraakbericht downloaden en laten samenvatten:

```bash
curl -o voice-fr.ogg https://tldl-api.pages.dev/samples/voice-fr.ogg

curl -X POST https://tldl-api.pages.dev/v1/voice \
  -F "audio=@voice-fr.ogg" \
  -F "sender_name=Sami" \
  -F "reply_tone=casual" \
  -F "reply_language=nl"
```

Antwoord: het spraakbericht is in het Frans, de samenvatting in het Nederlands (echte output van de live API, transcript ingekort, volledige versie in [docs/example-voice-response.json](docs/example-voice-response.json)):

```json
{
  "id": "72371e9d-23a4-40fd-8421-77097bb07b37",
  "input": {
    "type": "voice",
    "format": "ogg",
    "bytes": 202651,
    "duration_seconds": 71,
    "language": "fr",
    "language_confidence": 1,
    "words": 217
  },
  "transcript": "Wesh frérot, ça va. Bon écoute, je t'envoie un vocal parce que j'ai la flemme d'écrire. [...]",
  "summary": {
    "tldr": "Sami verplaatst het voetbalmatch naar zaterdag 14:00. Breng een bal en betaal 5 euro.",
    "key_points": [
      "Voetbalmatch is verplaatst naar zaterdag 14:00.",
      "Speelplaats is het kunstgrasveld bij het park in Molenbeek.",
      "Karim kan geen bal meebrengen.",
      "Elke speler betaalt 5 euro voor het veld.",
      "Sami moet weten of je komt voor donderdagavond."
    ],
    "requests": [
      "Breng je bal mee.",
      "Betaal 5 euro voor het veld.",
      "Bevestig of je komt voor donderdagavond."
    ],
    "dates_times": [
      "Zaterdag 14:00: voetbalmatch.",
      "Donderdagavond: deadline voor bevestiging."
    ],
    "places": [
      "Kunstgrasveld bij het park in Molenbeek: voetbalmatch."
    ],
    "amounts": [
      "5 euro: betaling voor het veld."
    ]
  },
  "reply": {
    "needed": true,
    "urgency": "medium",
    "language": "nl",
    "tone": "casual",
    "suggested": "Ok, ik kom en betaal 5 euro. Ik breng mijn bal mee."
  },
  "mood": "vriendelijk, druk",
  "stats": { "original_seconds": 71, "read_seconds": 17, "time_saved_seconds": 54 },
  "meta": {
    "models": {
      "transcription": "@cf/openai/whisper-large-v3-turbo",
      "analysis": "@cf/mistralai/mistral-small-3.1-24b-instruct"
    },
    "processing_ms": 13567
  }
}
```

Een lang tekstbericht samenvatten, met de samenvatting in het Nederlands:

```bash
curl -X POST https://tldl-api.pages.dev/v1/text \
  -H "Content-Type: application/json" \
  -d '{"text":"Salut ! Petit changement pour le déménagement de dimanche : la camionnette est réservée de 9h à 13h, avenue Louise. Tu peux ramener du scotch et 10 cartons ? On paie 60 euros chacun. Confirme-moi ce soir stp.","reply_language":"nl"}'
```

![Echte call via Swagger UI op de publieke URL](docs/swagger-call.png)

## Endpoints

| Methode | Pad | Beschrijving |
|---|---|---|
| `POST` | `/v1/voice` | Spraakbericht samenvatten (`multipart/form-data`, veld `audio`) |
| `POST` | `/v1/text` | Lang tekstbericht samenvatten (`application/json`) |
| `GET` | `/v1/meta` | Ondersteunde talen, formaten, limieten en modellen |
| `GET` | `/health` | Health check |
| `GET` | `/docs` | Interactieve Swagger-documentatie |
| `GET` | `/openapi.json` | OpenAPI 3.1-specificatie |
| `GET` | `/` | Demopagina: opnemen in de browser, bestand uploaden, voorbeelden |

### Parameters

| Veld | Type | Verplicht | Uitleg |
|---|---|---|---|
| `audio` | bestand | ja (voice) | ogg/opus (WhatsApp), mp3, m4a, wav, webm, flac. Max 4 MB en 5 minuten |
| `text` | string | ja (text) | 20 tot 8000 tekens |
| `reply_language` | enum | nee | `auto` (standaard, taal van het bericht), `fr`, `nl`, `en`, `de`, `es`, `it`, `pt`, `ar`, `tr`, `pl` |
| `reply_tone` | enum | nee | `casual` (standaard), `neutral`, `formal` |
| `sender_name` | string | nee | Naam van de afzender, max 40 tekens, enkel letters, spaties, `'`, `.` en `-` |

### Foutcodes

Elke fout heeft hetzelfde formaat:

```json
{
  "error": {
    "code": "validation_error",
    "message": "The request is invalid. See details.",
    "details": [{ "field": "reply_language", "message": "Invalid option: expected one of \"auto\"|\"fr\"|\"nl\"|..." }]
  },
  "request_id": "50483d3e-a73c-4485-a288-f80cfc5f05af"
}
```

| Status | Code | Wanneer |
|---|---|---|
| 400 | `validation_error` / `bad_request` | Ontbrekend of ongeldig veld, onbekend veld, kapotte JSON |
| 404 | `not_found` | Onbekende route |
| 413 | `payload_too_large` | Audio groter dan 4 MB of JSON groter dan 48 KB |
| 415 | `unsupported_media_type` / `unsupported_audio_format` | Verkeerde Content-Type, of het bestand is geen echt audiobestand |
| 422 | `audio_too_long` / `no_speech_detected` | Langer dan 5 minuten, of geen spraak gevonden |
| 429 | `rate_limited` | Te veel requests (header `Retry-After`) |
| 502 | `ai_unavailable` | Het AI-model gaf geen bruikbaar antwoord |
| 503 | `daily_quota_reached` | Het gratis dagquotum voor AI is op, opnieuw na 00:00 UTC |

## Beveiliging

- **Rate limiting per IP-adres** met de Cloudflare Rate Limiting binding: 5 voice-requests en 15 tekstrequests per minuut. Ook ongeldige requests tellen mee. Antwoord `429` met `Retry-After`.
- **Inputvalidatie met Zod** voor elk veld (types, enums, lengtes, regex), onbekende velden worden geweigerd. Duidelijke fouten per veld.
- **Content-Type-controle** (`415`) en **groottelimiet op de body** (`413`) voordat de body gelezen wordt.
- **Audio wordt herkend aan de inhoud** (magic bytes) en niet aan de bestandsnaam: een tekstbestand met de naam `.mp3` wordt geweigerd.
- **Duurcontrole voor de AI**: de duur wordt uit de header van het bestand gelezen (Ogg, WAV, FLAC, MP4, MP3, WebM), zodat lange bestanden niets kosten.
- **Bescherming tegen prompt injection**: de inhoud van het bericht wordt als data behandeld, instructies erin worden genegeerd, en de output van het model wordt tegen een schema gevalideerd.
- **Security headers** op alle antwoorden (HSTS, `X-Content-Type-Options`, `X-Frame-Options`, ...) en een strikte Content-Security-Policy op de demopagina.
- **Kostenbescherming**: draait op het gratis plan. Als het dagquotum op is, antwoordt de API netjes met `503` in plaats van te crashen.
- **Privacy**: audio en tekst worden enkel in het geheugen verwerkt. Er is geen database en de inhoud wordt niet gelogd, alleen methode, pad, status en duur.

## Kosten

De API draait volledig op het gratis plan van Cloudflare: Workers (100.000 requests per dag) en Workers AI (10.000 "neurons" per dag). Een spraakbericht van 1 minuut kost ongeveer 47 neurons voor Whisper en 50 voor de analyse, dus ongeveer 100 berichten per dag gratis. Op het gratis plan kan er nooit gefactureerd worden: boven het quotum worden requests geweigerd.

## Zelf draaien

Vereisten: Node.js 22.12 of nieuwer en een (gratis) Cloudflare-account.

```bash
git clone https://github.com/Yas3tech/tldl-api.git
cd tldl-api
npm install
npx wrangler login
npm run dev
```

De API draait dan op `http://localhost:8787`. AI-calls gebruiken ook lokaal je Cloudflare-account.

Voor de eerste publicatie maak je eenmalig het Pages-project aan, daarna volstaat `npm run deploy`:

```bash
npx wrangler pages project create tldl-api --production-branch main --force
npm run deploy
```

| Script | Wat het doet |
|---|---|
| `npm run dev` | Lokale server met hot reload |
| `npm test` | Unit tests (herkenning van audioformaten, duur, taal) |
| `npm run typecheck` | Types van Cloudflare genereren en TypeScript-controle |
| `npm run smoke -- <url>` | End-to-end test tegen een draaiende API (validatie, fouten, rate limit, AI) |
| `npm run deploy` | Publiceren: eerst de Worker, daarna het publieke adres op Cloudflare Pages |
| `npm run deploy:pages` | Enkel het Pages-project opnieuw publiceren |

Voorbeeld van de end-to-end test tegen de live API:

```text
PASS  200   GET /health
PASS  200   GET /v1/meta
PASS  200   GET /openapi.json
PASS  200   GET /docs
PASS  200   GET / (landing page)
PASS  404   unknown route -> 404
PASS  415   voice without multipart -> 415
PASS  400   voice without file -> 400
PASS  415   voice with fake mp3 -> 415
PASS  400   voice with unknown language -> 400
PASS  400   voice with too long sender_name -> 400
PASS  413   voice file over 4 MB -> 413
PASS  400   text too short -> 400
PASS  400   text with unknown field -> 400
PASS  400   text malformed JSON -> 400
PASS  413   text body over 48 KB -> 413
PASS  200   AI: French voice note (ogg)
PASS  200   AI: Dutch voice note, reply in French
PASS  200   AI: long text message
PASS  429   rate limit -> 429
```

## Projectstructuur

```text
src/
  index.ts      routes, middleware (rate limit, Content-Type, bodylimiet), foutafhandeling, OpenAPI
  schemas.ts    Zod-schema's voor requests en responses (ook gebruikt voor de documentatie)
  ai.ts         transcriptie (Whisper) en analyse (LLM) met validatie van de output
  audio.ts      herkenning van het audioformaat en lezen van de duur
  lang.ts       taalherkenning voor tekstberichten en correctie van Nederlandse tijdsuitdrukkingen
  config.ts     limieten, talen, tonen
  errors.ts     foutklasse en vertaling van AI-fouten
public/         demopagina (HTML, CSS, JS) en voorbeeldspraakberichten
test/           unit tests (node:test) en kleine audiobestanden
scripts/        end-to-end test
pages/          publiek adres (Cloudflare Pages) dat alles doorgeeft aan de Worker
docs/           screenshots en volledig voorbeeldantwoord
```

## Technologie

- [Cloudflare Workers](https://developers.cloudflare.com/workers/) en [Workers AI](https://developers.cloudflare.com/workers-ai/)
- [Hono](https://hono.dev/) met [@hono/zod-openapi](https://github.com/honojs/middleware/tree/main/packages/zod-openapi) en Swagger UI
- [Zod](https://zod.dev/) voor validatie
- TypeScript

De voorbeeldspraakberichten in `public/samples` zijn gemaakt met synthetische stemmen.

## Auteur

Yassine Eddouks ([@Yas3tech](https://github.com/Yas3tech)), Erasmushogeschool Brussel.

## Licentie

MIT, zie [LICENSE](LICENSE).
