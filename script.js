"use strict";

// "demo" renders an animation in the browser (no AI, no key).
// "api" calls your own backend, which holds the AI provider's secret key.
const CONFIG = { mode: "demo", apiBase: "/api", pollMs: 2000, timeoutMs: 10 * 60 * 1000 };

const STYLES = {
  cinematic: { name: "Cinematic", colors: ["#0b2a3a", "#c9773b", "#ffe0b0"], prompt: "cinematic lighting, shallow depth of field, film grain" },
  neon:      { name: "Neon city", colors: ["#12002f", "#ff2bd6", "#22e6ff"], prompt: "neon-lit night, high contrast, glowing reflections" },
  watercolor:{ name: "Watercolor", colors: ["#7fa8c9", "#e8a0a8", "#f7ecd5"], prompt: "soft watercolor painting, paper texture, gentle motion" },
  retro:     { name: "Retro VHS", colors: ["#2d1b4e", "#e85d75", "#f9c74f"], prompt: "1980s VHS footage, scanlines, warm faded color" }
};

// Allowed state changes. Anything else is ignored.
const BUSY = ["validating", "queued", "rendering", "finalizing"];
const TRANSITIONS = {
  idle:       ["validating"],
  validating: ["queued", "error", "cancelled"],
  queued:     ["rendering", "error", "cancelled"],
  rendering:  ["finalizing", "error", "cancelled"],
  finalizing: ["ready", "error", "cancelled"],
  ready:      ["validating"],
  error:      ["validating"],
  cancelled:  ["validating"]
};
const MESSAGES = {
  validating: "Checking your prompt…",
  queued: "Waiting in the queue…",
  rendering: "Rendering frames…",
  finalizing: "Finishing your video…",
  ready: "Your video is ready.",
  cancelled: "Generation cancelled."
};

const $ = (id) => document.getElementById(id);
const video = $("video"), player = $("player");
let state = "idle", lastStep = "validating", controller = null;
let result = null; // { url, blob, duration }

/* ---------- State machine ---------- */
function setState(next, { progress, message } = {}) {
  if (next !== state) {
    if (!TRANSITIONS[state].includes(next)) return;
    state = next;
  }
  if (BUSY.includes(state) || state === "ready") lastStep = state;
  render(progress, message);
}

function render(progress, message) {
  const busy = BUSY.includes(state);
  const order = [...BUSY, "ready"];
  const current = order.indexOf(lastStep);
  document.querySelectorAll("#steps li").forEach((li) => {
    const i = order.indexOf(li.dataset.step);
    li.className = "";
    if (state === "idle") return;
    if (i < current || state === "ready") li.className = "done";
    else if (i === current) li.className = busy ? "active" : "failed";
  });
  if (progress !== undefined) $("bar").value = progress;
  $("status").textContent = message || MESSAGES[state] || "";
  if (state === "rendering") $("status").textContent += ` ${Math.round($("bar").value)}%`;
  $("status").className = state === "error" ? "error" : "";
  $("generate").disabled = busy;
  $("generate").textContent = busy ? "Generating…" : "Generate video";
  $("cancel").hidden = !busy;
  $("download").disabled = busy || !result;
}

/* ---------- Request handling ---------- */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function request(path, options) {
  const res = await fetch(CONFIG.apiBase + path, options);
  if (!res.ok) throw new Error(`The server returned ${res.status}. Try again shortly.`);
  return res.json();
}

async function generateWithApi(params, signal) {
  setState("queued", { progress: 5 });
  const { jobId } = await request("/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal
  });
  const path = `/jobs/${encodeURIComponent(jobId)}`;
  const deadline = Date.now() + CONFIG.timeoutMs;
  try {
    while (Date.now() < deadline) {
      const job = await request(path, { signal });
      if (job.status === "failed") throw new Error(job.error || "Generation failed. Try a different prompt.");
      if (job.status === "processing") setState("rendering", { progress: job.progress || 10 });
      if (job.status === "succeeded") {
        setState("rendering", { progress: 100 });
        setState("finalizing");
        return { url: job.videoUrl, duration: params.duration };
      }
      await sleep(CONFIG.pollMs, signal);
    }
    throw new Error("Generation timed out. Try a shorter video.");
  } catch (err) {
    if (signal.aborted) fetch(CONFIG.apiBase + path, { method: "DELETE" }).catch(() => {});
    throw err;
  }
}

/* ---------- Demo generator ---------- */
function seededRandom(text) {
  let seed = [...text].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)) >>> 0, 7);
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

function wrapText(ctx, text, maxWidth) {
  const lines = [""];
  for (const word of text.split(/\s+/)) {
    const test = `${lines.at(-1)} ${word}`.trim();
    if (ctx.measureText(test).width <= maxWidth || !lines.at(-1)) lines[lines.length - 1] = test;
    else lines.push(word);
  }
  if (lines.length > 4) { lines.length = 4; lines[3] += "…"; }
  return lines;
}

async function generateDemo({ prompt, style, duration, aspect }, signal) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    throw new Error("This browser can't record video. Try a current Chrome, Edge or Firefox.");
  }
  setState("queued", { progress: 0 });
  await sleep(600, signal);

  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = { "16:9": [1280, 720], "9:16": [720, 1280], "1:1": [960, 960] }[aspect];
  const ctx = canvas.getContext("2d");
  const { width: w, height: h } = canvas;
  const [base, mid, light] = STYLES[style].colors;
  const rand = seededRandom(prompt + style);
  const dots = Array.from({ length: 45 }, () => ({ x: rand(), y: rand(), r: 0.01 + rand() * 0.06, v: 0.2 + rand() }));
  ctx.font = `700 ${Math.round(w * 0.05)}px system-ui, sans-serif`;
  const lines = wrapText(ctx, prompt, w * 0.84);

  function draw(t) {
    const bg = ctx.createLinearGradient(0, 0, w * t, h);
    bg.addColorStop(0, base);
    bg.addColorStop(1, mid);
    ctx.globalAlpha = 1;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = light;
    for (const d of dots) {
      ctx.globalAlpha = style === "watercolor" ? 0.12 : 0.28;
      ctx.beginPath();
      const x = ((d.x + t * d.v * 0.3) % 1) * w;
      const y = d.y * h + Math.sin(t * 6 * d.v + d.x * 9) * h * 0.03;
      ctx.arc(x, y, d.r * w * (style === "watercolor" ? 1.8 : 0.6), 0, Math.PI * 2);
      ctx.fill();
    }
    if (style === "retro") {
      ctx.globalAlpha = 0.2;
      ctx.fillStyle = "#000";
      for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 2);
    }
    if (style === "cinematic") {
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h * 0.08);
      ctx.fillRect(0, h * 0.92, w, h * 0.08);
    }
    ctx.globalAlpha = Math.min(1, t * 4);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.shadowColor = style === "neon" ? light : "#000";
    ctx.shadowBlur = 18;
    lines.forEach((line, i) => ctx.fillText(line, w / 2, h / 2 + (i - (lines.length - 1) / 2) * w * 0.065));
    ctx.shadowBlur = 0;
  }

  draw(0);
  const type = ["video/webm;codecs=vp9", "video/webm", "video/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, type ? { mimeType: type } : {});
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = () => reject(new Error("Recording failed. Try a shorter video."));
  });
  try {
    recorder.start();
    setState("rendering", { progress: 0 });
    const start = performance.now();
    let t = 0;
    while (t < 1) {
      await sleep(33, signal);
      t = Math.min(1, (performance.now() - start) / (duration * 1000));
      draw(t);
      setState("rendering", { progress: t * 100 });
    }
    setState("finalizing");
    recorder.stop();
    await stopped;
  } finally {
    if (recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
  }
  const blob = new Blob(chunks, { type: recorder.mimeType });
  if (!blob.size) throw new Error("No video was recorded. Keep this tab visible and try again.");
  return { blob, url: URL.createObjectURL(blob), duration };
}

/* ---------- Workflow ---------- */
$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (BUSY.includes(state)) return;
  setState("validating", { progress: 0 });
  const prompt = $("prompt").value.trim();
  if (prompt.length < 5) {
    setState("error", { message: "Write at least 5 characters describing the video." });
    $("prompt").focus();
    return;
  }
  const style = document.querySelector("input[name=style]:checked").value;
  const params = { prompt, style, stylePrompt: STYLES[style].prompt, duration: Number($("duration").value), aspect: $("aspect").value };
  controller = new AbortController();
  video.pause();
  try {
    const generate = CONFIG.mode === "api" ? generateWithApi : generateDemo;
    const next = await generate(params, controller.signal);
    if (result?.blob) URL.revokeObjectURL(result.url);
    result = next;
    video.src = result.url;
    $("empty").hidden = true;
    setState("ready", { progress: 100 });
  } catch (err) {
    if (controller.signal.aborted) setState("cancelled");
    else setState("error", { message: err.message });
  }
});
$("cancel").addEventListener("click", () => controller.abort());

/* ---------- Export ---------- */
$("download").addEventListener("click", async () => {
  if (!result) return;
  try {
    let blob = result.blob;
    if (!blob) {
      const res = await fetch(result.url);
      if (!res.ok) throw new Error();
      blob = await res.blob();
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `reelmaker-${Date.now()}.${blob.type.includes("mp4") ? "mp4" : "webm"}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } catch {
    window.open(result.url, "_blank", "noopener");
  }
});

/* ---------- Player controls ---------- */
const duration = () => (Number.isFinite(video.duration) ? video.duration : result?.duration || 0);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const togglePlay = () => { if (result) video.paused ? video.play().catch(() => {}) : video.pause(); };
const skip = (s) => { if (result) video.currentTime = Math.max(0, Math.min(duration(), video.currentTime + s)); };
const toggleMute = () => { video.muted = !video.muted; };
const fullscreen = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else if (player.requestFullscreen) player.requestFullscreen();
  else video.webkitEnterFullscreen?.();
};
function updateTime() {
  const total = duration();
  const now = Math.min(video.currentTime, total);
  $("seek").value = total ? (now / total) * 1000 : 0;
  $("time").textContent = `${clock(now)} / ${clock(total)}`;
}

$("play").onclick = video.onclick = togglePlay;
$("back").onclick = () => skip(-2);
$("fwd").onclick = () => skip(2);
$("mute").onclick = toggleMute;
$("full").onclick = fullscreen;
$("seek").oninput = (e) => { if (result) video.currentTime = (e.target.value / 1000) * duration(); };
$("volume").oninput = (e) => { video.volume = Number(e.target.value); video.muted = false; };
$("speed").onchange = (e) => { video.playbackRate = Number(e.target.value); };
$("loop").onclick = () => { video.loop = !video.loop; $("loop").setAttribute("aria-pressed", video.loop); };
video.onplay = video.onpause = () => { $("play").textContent = video.paused ? "Play" : "Pause"; };
video.onvolumechange = () => { $("mute").textContent = video.muted ? "Unmute" : "Mute"; };
video.ontimeupdate = video.ondurationchange = updateTime;
video.onerror = () => { $("status").textContent = "This video couldn't be played. Try downloading it."; };
video.onloadedmetadata = () => {
  video.playbackRate = Number($("speed").value);
  // Recorded WebM files often lack a duration; seeking far ahead makes the browser work it out.
  if (video.duration === Infinity) {
    video.addEventListener("timeupdate", () => { video.currentTime = 0; }, { once: true });
    video.currentTime = 1e9;
  }
  updateTime();
};

player.addEventListener("keydown", (e) => {
  if (e.target.matches("input, select") || (e.target.matches("button") && e.key === " ")) return;
  const actions = { " ": togglePlay, k: togglePlay, ArrowLeft: () => skip(-2), ArrowRight: () => skip(2), m: toggleMute, f: fullscreen };
  if (actions[e.key]) { e.preventDefault(); actions[e.key](); }
});

/* ---------- Setup ---------- */
$("styles").innerHTML = Object.entries(STYLES).map(([id, s], i) => `
  <label style="--swatch: linear-gradient(135deg, ${s.colors[0]}, ${s.colors[1]})">
    <input type="radio" name="style" value="${id}" ${i === 0 ? "checked" : ""}><span>${s.name}</span>
  </label>`).join("");
$("prompt").oninput = (e) => { $("count").textContent = `${e.target.value.length} / 500`; };
$("modeNote").textContent = CONFIG.mode === "demo"
  ? "Demo mode: animated preview, no AI model connected. Keep this tab visible while rendering."
  : "Connected to your AI video service";
