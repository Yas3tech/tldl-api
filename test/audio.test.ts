import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { estimateDurationSec, sniffAudioFormat, toBase64 } from "../src/audio.ts";

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

const cases = [
  ["clip-2s.ogg", "ogg"],
  ["clip-2s.mp3", "mp3"],
  ["clip-2s.wav", "wav"],
  ["clip-2s.m4a", "m4a"],
  ["clip-2s.webm", "webm"],
  ["clip-2s.flac", "flac"],
] as const;

for (const [file, format] of cases) {
  test(`detects ${format} from file content`, () => {
    assert.equal(sniffAudioFormat(fixture(file)), format);
  });

  test(`reads the duration of a ${format} file`, () => {
    const seconds = estimateDurationSec(fixture(file), format);
    assert.ok(seconds !== null, "duration should be readable");
    assert.ok(Math.abs(seconds - 2) <= 0.3, `expected about 2 s, got ${seconds}`);
  });
}

test("rejects a text file renamed to .mp3", () => {
  assert.equal(sniffAudioFormat(fixture("fake.mp3")), null);
});

test("rejects empty and tiny buffers", () => {
  assert.equal(sniffAudioFormat(new Uint8Array()), null);
  assert.equal(sniffAudioFormat(new Uint8Array([0x4f, 0x67, 0x67, 0x53])), null);
});

test("does not crash on truncated audio", () => {
  const truncated = fixture("clip-2s.m4a").subarray(0, 40);
  assert.equal(estimateDurationSec(truncated, "m4a"), null);
});

test("reads the duration of the public demo voice notes", () => {
  const fr = estimateDurationSec(new Uint8Array(readFileSync(new URL("../public/samples/voice-fr.ogg", import.meta.url))), "ogg");
  assert.ok(fr !== null && fr > 60 && fr < 80, `unexpected duration ${fr}`);
});

test("encodes base64 like the platform", () => {
  const bytes = fixture("clip-2s.ogg");
  assert.equal(toBase64(bytes), Buffer.from(bytes).toString("base64"));
});
