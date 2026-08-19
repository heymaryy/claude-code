import express from "express";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createJob, getJob, updateJob, activeJobCount } from "./lib/jobs.js";
import {
  makeWorkDir,
  cleanupWorkDir,
  downloadVideo,
  probeVideo,
  extractFrames,
  extractAudio,
} from "./lib/video.js";
import { transcribeAudio, transcriptionEnabled } from "./lib/transcribe.js";
import { analyzeStructure, generateConcepts, serverKeyConfigured } from "./lib/analyze.js";
import { buildPromptPack } from "./lib/pack.js";
import { PROVIDERS, providerList } from "./lib/ai.js";
import {
  getCode,
  spendCredit,
  refundCredit,
  freeUsed,
  recordFreeUse,
  refundFreeUse,
  dailyUsed,
  recordDailyUse,
  refundDailyUse,
} from "./lib/db.js";
import {
  paymentsEnabled,
  packInfo,
  createCheckoutSession,
  claimCheckoutSession,
} from "./lib/payments.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const MAX_CONCURRENT_JOBS = Number(process.env.MAX_CONCURRENT_JOBS || 2);
const FREE_ANALYSES = Math.max(0, Number(process.env.FREE_ANALYSES ?? 1));
const ADMIN_CODE = process.env.ADMIN_CODE || "";

// How the AI part is paid for:
//   "free"   — no AI runs here at all. The server builds a "prompt pack" (frames
//              + a ready-to-paste prompt) the user runs in their own chat app.
//              Costs the site owner nothing.
//   "byok"   — the user brings their own AI key (Google Gemini has a free tier).
//              Also costs the site owner nothing.
//   "server" — the site owner's own key does the work (best experience, owner pays).
const AI_MODE = (process.env.AI_MODE || (serverKeyConfigured() ? "server" : "free")).toLowerCase();

// Embed mode (e.g. inside a members-only Squarespace page): the page embeds
// /embed?k=<WIDGET_KEY> in an iframe. The key is only visible to people who
// can see that locked page. DAILY_LIMIT caps total runs per day across
// everyone — a hard ceiling on the owner's costs.
const WIDGET_KEY = process.env.WIDGET_KEY || "";
const DAILY_LIMIT = Math.max(0, Number(process.env.DAILY_LIMIT || 50));
const EMBED_ALLOWED_ORIGINS = (process.env.EMBED_ALLOWED_ORIGINS || "https://*.squarespace.com")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const app = express();
app.set("trust proxy", 1); // read the real visitor IP behind the host's proxy
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(here, "public")));

app.get("/claim", (_req, res) => {
  res.sendFile(path.join(here, "public", "claim.html"));
});

// The embeddable version of the app, iframed from the owner's own site.
app.get("/embed", (req, res) => {
  if (!WIDGET_KEY) {
    return res.status(404).send("Embed mode is not enabled on this server (WIDGET_KEY is not set).");
  }
  // Allow the owner's site (and Squarespace previews) to iframe this page.
  res.setHeader(
    "Content-Security-Policy",
    `frame-ancestors 'self' ${EMBED_ALLOWED_ORIGINS.join(" ")}`
  );
  if (req.query.k !== WIDGET_KEY) {
    return res
      .status(403)
      .send("This tool can only be opened from the members page it belongs to.");
  }
  res.sendFile(path.join(here, "public", "index.html"));
});

function visitorKey(req) {
  const ip = req.ip || "unknown";
  const ua = req.get("user-agent") || "";
  return createHash("sha256").update(`${ip}|${ua}`).digest("hex").slice(0, 32);
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    aiMode: AI_MODE,
    serverKeyConfigured: serverKeyConfigured(),
    transcriptionConfigured: transcriptionEnabled(),
    paymentsConfigured: paymentsEnabled(),
  });
});

app.get("/api/config", (req, res) => {
  const remainingFree = Math.max(0, FREE_ANALYSES - freeUsed(visitorKey(req)));
  res.json({
    aiMode: AI_MODE,
    providers: AI_MODE === "byok" ? providerList() : [],
    paymentsEnabled: paymentsEnabled(),
    pack: packInfo(),
    freeAnalysesLeft: remainingFree,
    transcriptionEnabled: transcriptionEnabled(),
  });
});

app.get("/api/credits", (req, res) => {
  const raw = String(req.query.code || "");
  if (ADMIN_CODE && raw.trim() === ADMIN_CODE) {
    return res.json({ ok: true, credits: null, unlimited: true });
  }
  if (WIDGET_KEY && raw.trim() === WIDGET_KEY) {
    return res.json({ ok: true, credits: null, unlimited: true, member: true });
  }
  const row = getCode(raw);
  if (!row) return res.status(404).json({ ok: false, error: "That code doesn't exist. Check for typos." });
  res.json({ ok: true, credits: row.credits, unlimited: false });
});

app.post("/api/checkout", async (req, res) => {
  if (!paymentsEnabled()) {
    return res.status(503).json({ error: "Payments aren't set up on this server yet." });
  }
  try {
    const origin = `${req.protocol}://${req.get("host")}`;
    const url = await createCheckoutSession(origin);
    res.json({ url });
  } catch (err) {
    console.error("[checkout] failed:", err);
    res.status(500).json({ error: "Could not start the checkout. Try again in a minute." });
  }
});

app.get("/api/claim", async (req, res) => {
  if (!paymentsEnabled()) {
    return res.status(503).json({ error: "Payments aren't set up on this server yet." });
  }
  const sessionId = String(req.query.session_id || "");
  if (!sessionId.startsWith("cs_")) {
    return res.status(400).json({ error: "Missing or invalid checkout reference." });
  }
  try {
    const { code, credits } = await claimCheckoutSession(sessionId);
    res.json({ code, credits, packCredits: packInfo().credits });
  } catch (err) {
    console.error("[claim] failed:", err);
    res.status(402).json({ error: err.message || "Could not verify the payment." });
  }
});

app.post("/api/analyze", (req, res) => {
  const { videoUrl, brand, accessCode, aiProvider, aiKey } = req.body ?? {};

  // ---- work out who is paying for the AI, and whether we can proceed ----
  let creds = null; // null = prompt-pack mode (no AI call at all)
  if (AI_MODE === "server") {
    if (!serverKeyConfigured()) {
      return res.status(503).json({
        error: "The site owner hasn't finished setting up the AI connection yet.",
      });
    }
    creds = { provider: "anthropic", apiKey: undefined }; // SDK reads the env key
  } else if (AI_MODE === "byok") {
    const provider = String(aiProvider || "google");
    const key = String(aiKey || "").trim();
    if (!PROVIDERS[provider]) {
      return res.status(400).json({ error: "Pick a supported AI provider." });
    }
    if (!key) {
      return res.status(400).json({
        error: "Add your own AI key first — it stays in your browser and is only used for your own analyses.",
        needsKey: true,
      });
    }
    creds = { provider, apiKey: key };
  }

  let parsed;
  try {
    parsed = new URL(String(videoUrl || ""));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error();
  } catch {
    return res.status(400).json({ error: "Paste a valid http(s) video link." });
  }

  const brandInput = {
    niche: String(brand?.niche || "").slice(0, 500),
    description: String(brand?.description || "").slice(0, 4000),
    audience: String(brand?.audience || "").slice(0, 2000),
    goals: String(brand?.goals || "").slice(0, 2000),
    offer: String(brand?.offer || "").slice(0, 2000),
  };
  if (!brandInput.niche && !brandInput.description) {
    return res.status(400).json({
      error: "Tell me at least your brand niche or a brief brand description.",
    });
  }

  if (activeJobCount() >= MAX_CONCURRENT_JOBS) {
    return res.status(429).json({
      error: "The server is busy with other analyses right now — try again in a minute.",
    });
  }

  // ---- access control: admin code, member widget, paid credit, or free trial ----
  const code = String(accessCode || "").trim();
  const isAdmin = ADMIN_CODE && code === ADMIN_CODE;

  // Hard daily ceiling on the owner's costs (admin/owner is exempt).
  if (!isAdmin && DAILY_LIMIT > 0 && dailyUsed() >= DAILY_LIMIT) {
    return res.status(429).json({
      error: "Today's analysis limit has been reached — come back tomorrow!",
    });
  }

  let payment; // how to refund if the job fails
  if (isAdmin) {
    payment = { kind: "admin" };
  } else if (WIDGET_KEY && code === WIDGET_KEY) {
    payment = { kind: "widget" };
  } else if (code) {
    if (!getCode(code)) {
      return res.status(402).json({ error: "That access code doesn't exist. Check for typos." });
    }
    if (!spendCredit(code)) {
      return res.status(402).json({
        error: "That code is out of credits — grab another pack to keep going.",
        outOfCredits: true,
      });
    }
    payment = { kind: "code", code };
  } else {
    const vk = visitorKey(req);
    if (freeUsed(vk) >= FREE_ANALYSES) {
      return res.status(402).json({
        error: FREE_ANALYSES > 0
          ? "Your free analysis is used up — buy a credit pack to keep going."
          : "This server requires an access code.",
        needsPayment: true,
      });
    }
    recordFreeUse(vk);
    payment = { kind: "free", visitorKey: vk };
  }

  if (!isAdmin) {
    recordDailyUse();
    payment.countedDaily = true;
  }

  const job = createJob({ videoUrl: parsed.href, brand: brandInput, payment, creds });
  runPipeline(job.id).catch((err) => {
    console.error(`[job ${job.id}] pipeline crashed:`, err);
    failJob(job.id, "Unexpected server error.");
  });

  res.status(202).json({ jobId: job.id });
});

app.get("/api/jobs/:id", (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "Unknown job." });
  res.json({
    id: job.id,
    status: job.status,
    detail: job.detail,
    error: job.error,
    result: job.status === "done" ? job.result : null,
  });
});

// Prompt-pack download (free mode). The zip lives in memory until the job expires.
app.get("/api/jobs/:id/pack", (req, res) => {
  const job = getJob(req.params.id);
  if (!job?.pack) {
    return res.status(404).json({ error: "That pack has expired — run the analysis again." });
  }
  res.setHeader("content-type", "application/zip");
  res.setHeader("content-disposition", 'attachment; filename="reel-blueprint-pack.zip"');
  res.send(job.pack);
});

// Keep server/API internals out of customer-facing error messages.
function friendlyJobError(err) {
  const status = err?.status;
  if (status === 401 || status === 403) {
    return AI_MODE === "byok"
      ? "Your AI key was rejected. Check that you copied all of it, then try again."
      : "The site's AI connection is misconfigured — nothing was charged to you. Please tell the site owner.";
  }
  if (status === 429) {
    return AI_MODE === "byok"
      ? "Your AI key hit its rate limit. Wait a few minutes and try again — nothing was used up here."
      : "The AI is at capacity right now. Nothing was used up — try again in a few minutes.";
  }
  if (status >= 500) {
    return "The AI service had a hiccup. Nothing was used up — try again in a minute.";
  }
  const msg = err?.message || "";
  // Errors we raised ourselves are already written for humans.
  if (msg && !/api key|token|sk-ant|https?:\/\//i.test(msg)) return msg;
  return "The analysis failed unexpectedly. Nothing was used up — try again.";
}

// A failed job never costs the customer a credit (or the daily allowance).
function refundPayment(payment) {
  if (!payment) return;
  if (payment.kind === "code") refundCredit(payment.code);
  else if (payment.kind === "free") refundFreeUse(payment.visitorKey);
  if (payment.countedDaily) refundDailyUse();
}

function failJob(jobId, message) {
  const job = getJob(jobId);
  if (job) refundPayment(job.input.payment);
  updateJob(jobId, { status: "error", error: message });
}

async function runPipeline(jobId) {
  const job = getJob(jobId);
  if (!job) return;
  const { videoUrl, brand, creds } = job.input;
  let workDir = null;

  try {
    workDir = await makeWorkDir();

    updateJob(jobId, { status: "downloading", detail: "Downloading the video from the link…" });
    const videoPath = await downloadVideo(videoUrl, workDir);

    updateJob(jobId, { status: "extracting", detail: "Reading the video and extracting frames…" });
    const meta = await probeVideo(videoPath);
    const frames = await extractFrames(videoPath, meta.duration, workDir);

    let transcript = null;
    if (transcriptionEnabled()) {
      updateJob(jobId, { status: "transcribing", detail: "Transcribing the audio…" });
      const audioPath = await extractAudio(videoPath, workDir);
      transcript = await transcribeAudio(audioPath);
    }

    const common = {
      sourceUrl: videoUrl,
      durationSeconds: Math.round(meta.duration * 10) / 10,
      frameCount: frames.length,
      transcriptUsed: Boolean(transcript?.text),
    };

    // ---- prompt-pack mode: no AI call, just hand over frames + the prompt ----
    if (!creds) {
      updateJob(jobId, {
        status: "packing",
        detail: "Building your prompt pack (frames + ready-to-paste prompt)…",
      });
      const zip = await buildPromptPack({
        frames,
        duration: meta.duration,
        transcript,
        sourceUrl: videoUrl,
        brand,
      });
      const packJob = getJob(jobId);
      if (packJob) packJob.pack = zip;
      updateJob(jobId, {
        status: "done",
        detail: "Done.",
        result: { ...common, mode: "pack", packBytes: zip.length },
      });
      return;
    }

    // ---- AI mode: run both passes ----
    updateJob(jobId, {
      status: "analyzing",
      detail: "Deep-analyzing the video's structure (hook, beats, pacing, framework)…",
    });
    const analysis = await analyzeStructure({
      frames,
      duration: meta.duration,
      transcript,
      sourceUrl: videoUrl,
      creds,
    });

    updateJob(jobId, {
      status: "generating",
      detail: "Molding the framework to your brand — writing 10 story concepts…",
    });
    const concepts = await generateConcepts({ analysis, brand, creds });

    updateJob(jobId, {
      status: "done",
      detail: "Done.",
      result: { ...common, mode: "analysis", analysis, concepts },
    });
  } catch (err) {
    console.error(`[job ${jobId}] failed:`, err?.message || err);
    failJob(jobId, friendlyJobError(err));
  } finally {
    // Never keep a member's AI key around after the job that used it.
    const finished = getJob(jobId);
    if (finished?.input?.creds) delete finished.input.creds.apiKey;
    await cleanupWorkDir(workDir);
  }
}

app.listen(PORT, () => {
  console.log(`Reel Blueprint listening on http://localhost:${PORT}`);
  console.log(`AI mode: ${AI_MODE}`);
  if (AI_MODE === "server" && !serverKeyConfigured()) {
    console.warn("WARNING: AI_MODE=server but ANTHROPIC_API_KEY is not set — requests will be rejected.");
  }
  if (AI_MODE === "free") {
    console.log("No AI runs on this server — users get a prompt pack for their own chat app. Your AI cost: $0.");
  }
  if (!paymentsEnabled()) {
    console.log("Note: STRIPE_SECRET_KEY not set — the buy button is hidden (fine if your own site handles payment).");
  }
  if (!transcriptionEnabled()) {
    console.log("Note: OPENAI_API_KEY not set — running without speech transcription (frames + on-screen text only).");
  }
});
