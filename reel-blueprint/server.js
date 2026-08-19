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
import { analyzeStructure, generateConcepts, analysisEnabled } from "./lib/analyze.js";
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

// Embed mode (e.g. inside a members-only Squarespace page): the page embeds
// /embed?k=<WIDGET_KEY> in an iframe. The key is only visible to people who
// can see that locked page. DAILY_LIMIT caps total analyses per day across
// everyone — a hard ceiling on the owner's AI spend.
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
    analysisConfigured: analysisEnabled(),
    transcriptionConfigured: transcriptionEnabled(),
    paymentsConfigured: paymentsEnabled(),
  });
});

app.get("/api/config", (req, res) => {
  const remainingFree = Math.max(0, FREE_ANALYSES - freeUsed(visitorKey(req)));
  res.json({
    paymentsEnabled: paymentsEnabled(),
    pack: packInfo(),
    freeAnalysesLeft: remainingFree,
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
  const { videoUrl, brand, accessCode } = req.body ?? {};

  if (!analysisEnabled()) {
    return res.status(503).json({
      error: "The server isn't fully configured yet (missing ANTHROPIC_API_KEY).",
    });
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

  // Hard daily ceiling on AI spend (admin/owner is exempt).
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

  const job = createJob({ videoUrl: parsed.href, brand: brandInput, payment });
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

// Keep server/API internals out of customer-facing error messages.
function friendlyJobError(err) {
  const status = err?.status;
  if (status === 401 || status === 403) {
    return "The site's AI connection is misconfigured. Your credit was not used — please tell the site owner.";
  }
  if (status === 429) {
    return "The AI is at capacity right now. Your credit was not used — try again in a few minutes.";
  }
  if (status >= 500) {
    return "The AI service had a hiccup. Your credit was not used — try again in a minute.";
  }
  const msg = err?.message || "";
  // Errors we raised ourselves are already written for humans.
  if (msg && !/api|token|anthropic|sk-ant|http/i.test(msg)) return msg;
  return "The analysis failed unexpectedly. Your credit was not used — try again.";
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
  const { videoUrl, brand } = job.input;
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

    updateJob(jobId, {
      status: "analyzing",
      detail: "Deep-analyzing the video's structure (hook, beats, pacing, framework)…",
    });
    const analysis = await analyzeStructure({
      frames,
      duration: meta.duration,
      transcript,
      sourceUrl: videoUrl,
    });

    updateJob(jobId, {
      status: "generating",
      detail: "Molding the framework to your brand — writing 10 story concepts…",
    });
    const concepts = await generateConcepts({ analysis, brand });

    updateJob(jobId, {
      status: "done",
      detail: "Done.",
      result: {
        sourceUrl: videoUrl,
        durationSeconds: Math.round(meta.duration * 10) / 10,
        frameCount: frames.length,
        transcriptUsed: Boolean(transcript?.text),
        analysis,
        concepts,
      },
    });
  } catch (err) {
    console.error(`[job ${jobId}] failed:`, err);
    failJob(jobId, friendlyJobError(err));
  } finally {
    await cleanupWorkDir(workDir);
  }
}

app.listen(PORT, () => {
  console.log(`Reel Blueprint listening on http://localhost:${PORT}`);
  if (!analysisEnabled()) {
    console.warn("WARNING: ANTHROPIC_API_KEY is not set — analysis requests will be rejected.");
  }
  if (!paymentsEnabled()) {
    console.warn("Note: STRIPE_SECRET_KEY not set — the buy button is hidden; only free/admin analyses work.");
  }
  if (!transcriptionEnabled()) {
    console.log("Note: OPENAI_API_KEY not set — running without speech transcription (frames + on-screen text only).");
  }
});
