import express from "express";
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

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const MAX_CONCURRENT_JOBS = Number(process.env.MAX_CONCURRENT_JOBS || 2);

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(here, "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    analysisConfigured: analysisEnabled(),
    transcriptionConfigured: transcriptionEnabled(),
  });
});

app.post("/api/analyze", (req, res) => {
  const { videoUrl, brand } = req.body ?? {};

  if (!analysisEnabled()) {
    return res.status(503).json({
      error: "ANTHROPIC_API_KEY is not configured on the server — analysis is disabled.",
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

  const job = createJob({ videoUrl: parsed.href, brand: brandInput });
  runPipeline(job.id).catch((err) => {
    console.error(`[job ${job.id}] pipeline crashed:`, err);
    updateJob(job.id, { status: "error", error: "Unexpected server error." });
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
    updateJob(jobId, {
      status: "error",
      error: err?.message || "The analysis failed unexpectedly.",
    });
  } finally {
    await cleanupWorkDir(workDir);
  }
}

app.listen(PORT, () => {
  console.log(`Reel Blueprint listening on http://localhost:${PORT}`);
  if (!analysisEnabled()) {
    console.warn("WARNING: ANTHROPIC_API_KEY is not set — analysis requests will be rejected.");
  }
  if (!transcriptionEnabled()) {
    console.log("Note: OPENAI_API_KEY not set — running without speech transcription (frames + on-screen text only).");
  }
});
