// Optional speech transcription via OpenAI Whisper. Only used when
// OPENAI_API_KEY is set; without it the analysis runs on frames alone
// (Claude still reads on-screen text from the frames).

import { readFile } from "node:fs/promises";

export function transcriptionEnabled() {
  return Boolean(process.env.OPENAI_API_KEY);
}

export async function transcribeAudio(audioPath) {
  if (!transcriptionEnabled() || !audioPath) return null;

  const buf = await readFile(audioPath);
  const form = new FormData();
  form.append("file", new Blob([buf], { type: "audio/mpeg" }), "audio.mp3");
  form.append("model", process.env.WHISPER_MODEL || "whisper-1");
  form.append("response_format", "verbose_json");

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: form,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.warn(`[transcribe] whisper request failed (${res.status}): ${body.slice(0, 300)}`);
    return null; // transcription is best-effort — never fail the job on it
  }

  const data = await res.json();
  const segments = Array.isArray(data.segments)
    ? data.segments.map((s) => ({
        start: Math.round(s.start * 10) / 10,
        end: Math.round(s.end * 10) / 10,
        text: String(s.text || "").trim(),
      }))
    : null;

  return {
    text: String(data.text || "").trim(),
    segments,
  };
}
