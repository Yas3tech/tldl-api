const MAX_BYTES = 4 * 1024 * 1024;
const MAX_RECORD_SECONDS = 180;

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const state = {
  mode: "record",
  recorded: null,
  uploaded: null,
  sample: "/samples/voice-fr.ogg",
  recorder: null,
  timer: null,
  busy: false,
};

function drawWaves() {
  $$(".wave").forEach((wave) => {
    const count = Number(wave.dataset.bars || 32);
    let seed = 7;
    for (let i = 0; i < count; i++) {
      seed = (seed * 9301 + 49297) % 233280;
      const bar = document.createElement("i");
      const envelope = 0.35 + 0.65 * Math.sin((Math.PI * (i + 1)) / (count + 1));
      bar.style.height = `${Math.round((0.25 + (seed / 233280) * 0.75) * envelope * 100)}%`;
      wave.appendChild(bar);
    }
  });
}

function setupBaseUrl() {
  const origin = window.location.origin;
  $$(".base").forEach((node) => (node.textContent = origin));
  $("#base-url").textContent = origin;
}

function setupTabs() {
  const tabs = $$('[role="tab"]');
  const select = (tab, focus) => {
    tabs.forEach((other) => {
      const selected = other === tab;
      other.setAttribute("aria-selected", String(selected));
      other.tabIndex = selected ? 0 : -1;
      document.getElementById(other.getAttribute("aria-controls")).hidden = !selected;
    });
    state.mode = tab.id.replace("tab-", "");
    if (focus) tab.focus();
    setStatus("");
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => select(tab, false));
    tab.addEventListener("keydown", (event) => {
      const moves = { ArrowRight: 1, ArrowLeft: -1 };
      if (event.key in moves) {
        event.preventDefault();
        select(tabs[(index + moves[event.key] + tabs.length) % tabs.length], true);
      }
    });
  });
}

const formatTime = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

function pickMimeType() {
  const types = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];
  return types.find((type) => window.MediaRecorder && MediaRecorder.isTypeSupported(type)) || "";
}

async function startRecording() {
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    setStatus("Recording is not supported in this browser. Use the Upload tab instead.", true);
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    setStatus("Microphone access was refused. Allow it in your browser, or use the Upload tab.", true);
    return;
  }
  const mimeType = pickMimeType();
  const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 });
  const chunks = [];
  const started = Date.now();
  recorder.addEventListener("dataavailable", (event) => event.data.size && chunks.push(event.data));
  recorder.addEventListener("stop", () => {
    stream.getTracks().forEach((track) => track.stop());
    clearInterval(state.timer);
    state.recorded = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
    const audio = $("#rec-audio");
    audio.src = URL.createObjectURL(state.recorded);
    audio.hidden = false;
    $("#rec-btn").setAttribute("aria-pressed", "false");
    $("#rec-label").textContent = "Record again";
    setStatus(`Recorded ${formatTime((Date.now() - started) / 1000)}. Press Summarize.`);
  });
  recorder.start(1000);
  state.recorder = recorder;
  state.recorded = null;
  $("#rec-audio").hidden = true;
  $("#rec-btn").setAttribute("aria-pressed", "true");
  $("#rec-label").textContent = "Stop recording";
  setStatus("Recording… talk like in a real voice note.");
  state.timer = setInterval(() => {
    const elapsed = (Date.now() - started) / 1000;
    $("#rec-time").textContent = `${formatTime(elapsed)} / ${formatTime(MAX_RECORD_SECONDS)}`;
    if (elapsed >= MAX_RECORD_SECONDS) stopRecording();
  }, 250);
}

function stopRecording() {
  if (state.recorder && state.recorder.state !== "inactive") state.recorder.stop();
}

function setupRecorder() {
  $("#rec-btn").addEventListener("click", () => {
    if (state.recorder && state.recorder.state === "recording") stopRecording();
    else startRecording();
  });
}

function setupUpload() {
  const drop = $("#drop");
  const input = $("#file");
  const accept = (file) => {
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setStatus(`This file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 4 MB.`, true);
      return;
    }
    state.uploaded = file;
    $("#file-name").textContent = `${file.name} · ${(file.size / 1024).toFixed(0)} KB`;
    setStatus("File ready. Press Summarize.");
  };
  input.addEventListener("change", () => accept(input.files[0]));
  ["dragenter", "dragover"].forEach((name) =>
    drop.addEventListener(name, (event) => {
      event.preventDefault();
      drop.classList.add("over");
    }),
  );
  ["dragleave", "drop"].forEach((name) => drop.addEventListener(name, () => drop.classList.remove("over")));
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    accept(event.dataTransfer.files[0]);
  });
}

function setupSamples() {
  $$(".sample").forEach((button) =>
    button.addEventListener("click", () => {
      $$(".sample").forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
      state.sample = button.dataset.sample;
      $("#sample-audio").src = state.sample;
    }),
  );
}

function setupText() {
  const text = $("#text");
  text.addEventListener("input", () => ($("#text-count").textContent = String(text.value.length)));
}

function setStatus(message, isError = false, spinning = false) {
  const status = $("#status");
  status.classList.toggle("error", isError);
  status.textContent = "";
  if (spinning) {
    const spinner = document.createElement("span");
    spinner.className = "spinner";
    spinner.setAttribute("aria-hidden", "true");
    status.appendChild(spinner);
  }
  status.appendChild(document.createTextNode(message));
}

async function buildRequest() {
  const language = $("#lang").value;
  const tone = $("#tone").value;
  const sender = $("#sender").value.trim();
  if (state.mode === "text") {
    const text = $("#text").value.trim();
    if (text.length < 20) throw new Error("Write at least 20 characters.");
    return {
      url: "/v1/text",
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, reply_language: language, reply_tone: tone, ...(sender ? { sender_name: sender } : {}) }),
      },
    };
  }
  let audio = null;
  let name = "voice-note";
  if (state.mode === "record") {
    if (!state.recorded) throw new Error("Record a voice note first.");
    audio = state.recorded;
    name = audio.type.includes("mp4") ? "recording.m4a" : audio.type.includes("ogg") ? "recording.ogg" : "recording.webm";
  } else if (state.mode === "upload") {
    if (!state.uploaded) throw new Error("Choose an audio file first.");
    audio = state.uploaded;
    name = state.uploaded.name;
  } else {
    const response = await fetch(state.sample);
    audio = await response.blob();
    name = state.sample.split("/").pop();
  }
  const form = new FormData();
  form.append("audio", audio, name);
  form.append("reply_language", language);
  form.append("reply_tone", tone);
  if (sender) form.append("sender_name", sender);
  return { url: "/v1/voice", init: { method: "POST", body: form } };
}

function list(items) {
  const ul = document.createElement("ul");
  items.forEach((item) => {
    const li = document.createElement("li");
    li.textContent = item;
    ul.appendChild(li);
  });
  return ul;
}

const LANGUAGE_LABELS = { fr: "French", nl: "Dutch", en: "English", de: "German", es: "Spanish", it: "Italian", pt: "Portuguese", ar: "Arabic", tr: "Turkish", pl: "Polish" };

function render(data) {
  const saved = data.stats.time_saved_seconds;
  $("#r-saved").textContent = saved >= 60 ? `${Math.floor(saved / 60)} min ${saved % 60} s` : `${saved} s`;

  const badges = $("#r-badges");
  badges.textContent = "";
  const badge = (text, className = "") => {
    const li = document.createElement("li");
    li.textContent = text;
    if (className) li.className = className;
    badges.appendChild(li);
  };
  badge(data.reply.needed ? "Reply needed" : "No reply needed", data.reply.needed ? "medium" : "ok");
  badge(`Urgency: ${data.reply.urgency}`, data.reply.urgency);
  if (data.input.language) badge(LANGUAGE_LABELS[data.input.language] || data.input.language.toUpperCase());
  if (data.input.duration_seconds) badge(`${formatTime(data.input.duration_seconds)} audio`);
  if (data.mood) badge(`Mood: ${data.mood}`);

  $("#r-tldr").textContent = data.summary.tldr;

  const grid = $("#r-grid");
  grid.textContent = "";
  const sections = [
    ["What they ask you", data.summary.requests, "requests"],
    ["Key points", data.summary.key_points, ""],
    ["Dates & times", data.summary.dates_times, ""],
    ["Places", data.summary.places, ""],
    ["Amounts", data.summary.amounts, ""],
  ];
  sections.forEach(([title, items, className]) => {
    if (!items.length) return;
    const box = document.createElement("section");
    box.className = `box ${className}`.trim();
    const heading = document.createElement("h4");
    heading.textContent = title;
    box.append(heading, list(items));
    grid.appendChild(box);
  });

  $("#r-reply").textContent = data.reply.suggested;
  $("#r-transcript-box").hidden = !data.transcript;
  $("#r-transcript").textContent = data.transcript || "";
  $("#r-json").textContent = JSON.stringify(data, null, 2);

  const result = $("#result");
  result.hidden = false;
  result.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
}

async function summarize() {
  if (state.busy) return;
  if (state.recorder && state.recorder.state === "recording") stopRecording();
  let request;
  try {
    request = await buildRequest();
  } catch (error) {
    setStatus(error.message, true);
    return;
  }
  state.busy = true;
  const button = $("#go");
  button.disabled = true;
  const started = Date.now();
  const tick = () => setStatus(`${state.mode === "text" ? "Reading" : "Listening and summarizing"}… ${Math.floor((Date.now() - started) / 1000)} s`, false, true);
  tick();
  const ticker = setInterval(tick, 1000);
  try {
    const response = await fetch(request.url, request.init);
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const retry = response.headers.get("retry-after");
      const details = data?.error?.details?.map((d) => `${d.field}: ${d.message}`).join(" · ");
      const message = data?.error?.message || `Request failed (${response.status}).`;
      setStatus(`${response.status} · ${message}${details ? ` (${details})` : ""}${retry && response.status === 429 ? ` Retry in ${retry} s.` : ""}`, true);
      return;
    }
    setStatus(`Done in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
    render(data);
  } catch {
    setStatus("Network error. Check your connection and try again.", true);
  } finally {
    clearInterval(ticker);
    state.busy = false;
    button.disabled = false;
  }
}

function setupCopy() {
  const copy = async (button, text) => {
    try {
      await navigator.clipboard.writeText(text);
      const label = button.textContent;
      button.textContent = "Copied";
      setTimeout(() => (button.textContent = label), 1400);
    } catch {
      button.textContent = "Select and copy";
    }
  };
  $("#copy-reply").addEventListener("click", (event) => copy(event.currentTarget, $("#r-reply").textContent));
  $$("[data-copy]").forEach((button) => button.addEventListener("click", () => copy(button, document.getElementById(button.dataset.copy).textContent)));
}

drawWaves();
setupBaseUrl();
setupTabs();
setupRecorder();
setupUpload();
setupSamples();
setupText();
setupCopy();
$("#go").addEventListener("click", summarize);
