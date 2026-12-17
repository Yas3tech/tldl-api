import { test } from "node:test";
import assert from "node:assert/strict";
import { detectLanguage, isLanguageCode } from "../src/lang.ts";

test("detects Dutch, French, English and Arabic messages", () => {
  assert.equal(detectLanguage("Hey, met Lotte. Sorry voor de lange voice, maar ik zit op de fiets, dus typen gaat niet echt."), "nl");
  assert.equal(detectLanguage("Wesh frérot, ça va. Bon écoute, je t'envoie un vocal parce que j'ai la flemme d'écrire."), "fr");
  assert.equal(detectLanguage("Hey, so about Saturday: can you bring the ball? Tell me if you come."), "en");
  assert.equal(detectLanguage("مرحبا كيف حالك، هل يمكنك أن تأتي غدا"), "ar");
});

test("returns null when the language is unclear", () => {
  assert.equal(detectLanguage("ok"), null);
  assert.equal(detectLanguage("12345 !!!"), null);
});

test("accepts only two-letter language codes", () => {
  assert.ok(isLanguageCode("fr"));
  assert.ok(!isLanguageCode("i'm unable to identify the language"));
  assert.ok(!isLanguageCode(null));
});
