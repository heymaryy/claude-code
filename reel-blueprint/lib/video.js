// Video pipeline: download with yt-dlp (the same engine behind most
// "paste a link" downloader sites), probe with ffprobe, extract evenly spaced
// frames + a mono audio track with ffmpeg.

import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const YTDLP_BIN = process.env.YTDLP_BIN || "yt-dlp";
const FFMPEG_BIN = process.env.FFMPEG_BIN || "ffmpeg";
const FFPROBE_BIN = process.env.FFPROBE_BIN || "ffprobe";
const COOKIES_FILE = process.env.COOKIES_FILE || "";
const MAX_FILESIZE = process.env.MAX_FILESIZE || "300m";
const MAX_DURATION_S = Number(process.env.MAX_DURATION_S || 600); // refuse > 10 min by default
const MAX_FRAMES = 20;
const MIN_FRAMES = 8;

export async function makeWorkDir() {
  return mkdtemp(path.join(os.tmpdir(), "reel-blueprint-"));
}

export async function cleanupWorkDir(dir) {
  if (!dir) return;
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

function friendlyDownloadError(stderr) {
  const s = String(stderr || "");
  if (/login|cookies|rate.?limit|not available|Requested content/i.test(s)) {
    return (
      "The platform refused the download. For Instagram this usually means the post is " +
      "private, age/region gated, or Instagram is asking for a login — configure COOKIES_FILE " +
      "with an exported cookies.txt from a logged-in browser session and try again."
    );
  }
  if (/Unsupported URL/i.test(s)) {
    return "That link isn't a supported video URL. Paste a direct link to a reel, TikTok, Short, or video post.";
  }
  if (/max-filesize|File is larger/i.test(s)) {
    return "The video is larger than the configured size limit.";
  }
  return "Could not download the video from that link.";
}

export async function downloadVideo(url, workDir) {
  const outTemplate = path.join(workDir, "video.%(ext)s");
  const args = [
    "--no-playlist",
    "--no-warnings",
    "--restrict-filenames",
    "--max-filesize", MAX_FILESIZE,
    // Prefer a reasonable resolution: frames get downscaled anyway.
    "-S", "res:720,ext:mp4:m4a",
    "--merge-output-format", "mp4",
    "-o", outTemplate,
  ];
  if (COOKIES_FILE) args.push("--cookies", COOKIES_FILE);
  args.push(url);

  try {
    await run(YTDLP_BIN, args, { timeout: 5 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 });
  } catch (err) {
    const friendly = friendlyDownloadError(err.stderr || err.message);
    const e = new Error(friendly);
    e.cause = err;
    throw e;
  }

  const files = await readdir(workDir);
  const videoFile = files.find((f) => f.startsWith("video."));
  if (!videoFile) throw new Error("Download finished but no video file was produced.");
  const videoPath = path.join(workDir, videoFile);
  const { size } = await stat(videoPath);
  if (size === 0) throw new Error("Downloaded video file is empty.");
  return videoPath;
}

export async function probeVideo(videoPath) {
  const { stdout } = await run(FFPROBE_BIN, [
    "-v", "error",
    "-select_streams", "v:0",
    "-show_entries", "format=duration:stream=width,height",
    "-of", "json",
    videoPath,
  ]);
  const info = JSON.parse(stdout);
  const duration = Number(info.format?.duration ?? 0);
  const width = Number(info.streams?.[0]?.width ?? 0);
  const height = Number(info.streams?.[0]?.height ?? 0);
  if (!duration || Number.isNaN(duration)) {
    throw new Error("Could not read the video's duration.");
  }
  if (duration > MAX_DURATION_S) {
    throw new Error(
      `Video is ${Math.round(duration)}s long — the limit is ${MAX_DURATION_S}s. ` +
      "This tool is built for short-form content."
    );
  }
  return { duration, width, height };
}

// Extract N evenly spaced frames as downscaled JPEGs. Returns
// [{ t: seconds, base64 }] ordered by timestamp.
export async function extractFrames(videoPath, duration, workDir) {
  // ~1 frame per 1.5s of video, clamped.
  const count = Math.max(MIN_FRAMES, Math.min(MAX_FRAMES, Math.round(duration / 1.5)));
  const fps = count / duration;
  const pattern = path.join(workDir, "frame-%03d.jpg");

  await run(FFMPEG_BIN, [
    "-i", videoPath,
    "-vf", `fps=${fps},scale='min(640,iw)':-2`,
    "-q:v", "4",
    "-y",
    pattern,
  ], { timeout: 3 * 60 * 1000 });

  const files = (await readdir(workDir))
    .filter((f) => f.startsWith("frame-") && f.endsWith(".jpg"))
    .sort();
  if (files.length === 0) throw new Error("Frame extraction produced no frames.");

  const frames = [];
  for (const [i, file] of files.entries()) {
    const buf = await readFile(path.join(workDir, file));
    // fps filter emits frame i at roughly (i + 0.5) / fps seconds.
    const t = Math.min(duration, (i + 0.5) / fps);
    frames.push({ t: Math.round(t * 10) / 10, base64: buf.toString("base64") });
  }
  return frames;
}

export async function extractAudio(videoPath, workDir) {
  const audioPath = path.join(workDir, "audio.mp3");
  try {
    await run(FFMPEG_BIN, [
      "-i", videoPath,
      "-vn",
      "-ac", "1",
      "-ar", "16000",
      "-b:a", "48k",
      "-y",
      audioPath,
    ], { timeout: 2 * 60 * 1000 });
  } catch {
    return null; // video may have no audio track — that's fine
  }
  const { size } = await stat(audioPath).catch(() => ({ size: 0 }));
  return size > 0 ? audioPath : null;
}
