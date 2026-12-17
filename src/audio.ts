export const AUDIO_FORMATS = ["ogg", "mp3", "wav", "m4a", "webm", "flac"] as const;

export type AudioFormat = (typeof AUDIO_FORMATS)[number];

const MP3_BITRATES: Record<"v1" | "v2", number[]> = {
  v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

const MP3_SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  0: [11025, 12000, 8000],
};

function view(b: Uint8Array): DataView {
  return new DataView(b.buffer, b.byteOffset, b.byteLength);
}

function hasAscii(b: Uint8Array, offset: number, text: string): boolean {
  if (offset < 0 || offset + text.length > b.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (b[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function indexOfAscii(b: Uint8Array, text: string, from = 0): number {
  for (let i = from; i + text.length <= b.length; i++) {
    if (hasAscii(b, i, text)) return i;
  }
  return -1;
}

function isMp3Frame(b: Uint8Array, i: number): boolean {
  return b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0 && ((b[i + 1] >> 1) & 3) === 1 && ((b[i + 1] >> 3) & 3) !== 1;
}

export function sniffAudioFormat(b: Uint8Array): AudioFormat | null {
  if (b.length < 16) return null;
  if (hasAscii(b, 0, "OggS")) return "ogg";
  if (hasAscii(b, 0, "RIFF") && hasAscii(b, 8, "WAVE")) return "wav";
  if (hasAscii(b, 0, "fLaC")) return "flac";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (hasAscii(b, 4, "ftyp")) return "m4a";
  if (hasAscii(b, 0, "ID3") || isMp3Frame(b, 0)) return "mp3";
  return null;
}

function oggDuration(b: Uint8Array): number | null {
  const v = view(b);
  const head = b.subarray(0, Math.min(b.length, 1024));
  let rate = 0;
  let preSkip = 0;
  const opus = indexOfAscii(head, "OpusHead");
  if (opus >= 0) {
    rate = 48000;
    preSkip = v.getUint16(opus + 10, true);
  } else {
    const vorbis = indexOfAscii(head, "\x01vorbis");
    if (vorbis >= 0) rate = v.getUint32(vorbis + 12, true);
  }
  if (!rate) return null;
  for (let i = b.length - 27; i >= 0; i--) {
    if (b[i] === 0x4f && hasAscii(b, i, "OggS")) {
      const granule = v.getBigInt64(i + 6, true);
      if (granule > 0n) return (Number(granule) - preSkip) / rate;
    }
  }
  return null;
}

function wavDuration(b: Uint8Array): number | null {
  const v = view(b);
  let offset = 12;
  let byteRate = 0;
  while (offset + 8 <= b.length) {
    const size = v.getUint32(offset + 4, true);
    if (hasAscii(b, offset, "fmt ")) byteRate = v.getUint32(offset + 16, true);
    if (hasAscii(b, offset, "data")) {
      if (!byteRate) return null;
      return Math.min(size, b.length - offset - 8) / byteRate;
    }
    offset += 8 + size + (size % 2);
  }
  return null;
}

function flacDuration(b: Uint8Array): number | null {
  if (b.length < 26) return null;
  const rate = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
  const samples = (b[21] & 0x0f) * 2 ** 32 + view(b).getUint32(22);
  return rate && samples ? samples / rate : null;
}

function mp4Duration(b: Uint8Array): number | null {
  const v = view(b);
  const findBox = (start: number, end: number, type: string): { start: number; end: number } | null => {
    let offset = start;
    while (offset + 8 <= end) {
      let size = v.getUint32(offset);
      let header = 8;
      if (size === 1) {
        size = Number(v.getBigUint64(offset + 8));
        header = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < header) return null;
      if (hasAscii(b, offset + 4, type)) return { start: offset + header, end: Math.min(offset + size, end) };
      offset += size;
    }
    return null;
  };
  const moov = findBox(0, b.length, "moov");
  if (!moov) return null;
  const mvhd = findBox(moov.start, moov.end, "mvhd");
  if (!mvhd) return null;
  const p = mvhd.start + 4;
  if (b[mvhd.start] === 1) {
    const scale = v.getUint32(p + 16);
    return scale ? Number(v.getBigUint64(p + 20)) / scale : null;
  }
  const scale = v.getUint32(p + 8);
  return scale ? v.getUint32(p + 12) / scale : null;
}

function mp3Duration(b: Uint8Array): number | null {
  const v = view(b);
  let offset = 0;
  if (hasAscii(b, 0, "ID3")) {
    const tagSize = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
    offset = 10 + tagSize + (b[5] & 0x10 ? 10 : 0);
  }
  const limit = Math.min(b.length - 4, offset + 64 * 1024);
  while (offset < limit && !isMp3Frame(b, offset)) offset++;
  if (offset >= limit) return null;
  const versionBits = (b[offset + 1] >> 3) & 3;
  const mpeg1 = versionBits === 3;
  const bitrate = (MP3_BITRATES[mpeg1 ? "v1" : "v2"][b[offset + 2] >> 4] ?? 0) * 1000;
  const rate = MP3_SAMPLE_RATES[versionBits]?.[(b[offset + 2] >> 2) & 3] ?? 0;
  if (!bitrate || !rate) return null;
  const mono = b[offset + 3] >> 6 === 3;
  const xing = offset + 4 + (mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17);
  if ((hasAscii(b, xing, "Xing") || hasAscii(b, xing, "Info")) && xing + 12 <= b.length) {
    const flags = v.getUint32(xing + 4);
    if (flags & 1) return (v.getUint32(xing + 8) * (mpeg1 ? 1152 : 576)) / rate;
  }
  return ((b.length - offset) * 8) / bitrate;
}

function webmDuration(b: Uint8Array): number | null {
  const head = b.subarray(0, Math.min(b.length, 64 * 1024));
  const v = view(head);
  let scale = 1_000_000;
  for (let i = 0; i + 4 < head.length; i++) {
    if (head[i] === 0x2a && head[i + 1] === 0xd7 && head[i + 2] === 0xb1 && head[i + 3] & 0x80) {
      const length = head[i + 3] & 0x7f;
      if (length >= 1 && length <= 4 && i + 4 + length <= head.length) {
        let value = 0;
        for (let k = 0; k < length; k++) value = value * 256 + head[i + 4 + k];
        if (value > 0) scale = value;
      }
      break;
    }
  }
  for (let i = 0; i + 11 < head.length; i++) {
    if (head[i] === 0x44 && head[i + 1] === 0x89) {
      if (head[i + 2] === 0x88) return (v.getFloat64(i + 3) * scale) / 1e9;
      if (head[i + 2] === 0x84) return (v.getFloat32(i + 3) * scale) / 1e9;
    }
  }
  return null;
}

const DURATION_READERS: Record<AudioFormat, (b: Uint8Array) => number | null> = {
  ogg: oggDuration,
  wav: wavDuration,
  flac: flacDuration,
  m4a: mp4Duration,
  mp3: mp3Duration,
  webm: webmDuration,
};

export function estimateDurationSec(b: Uint8Array, format: AudioFormat): number | null {
  try {
    const seconds = DURATION_READERS[format](b);
    if (seconds === null || !Number.isFinite(seconds) || seconds <= 0 || seconds > 86_400) return null;
    return Math.round(seconds * 10) / 10;
  } catch {
    return null;
  }
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
