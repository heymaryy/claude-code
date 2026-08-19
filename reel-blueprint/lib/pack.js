// "Prompt pack" mode — the zero-AI-cost path. The server does the mechanical
// work (download, frame extraction, prompt writing) and hands the member a zip
// they drop into their own chat app (Claude, ChatGPT, Gemini — a free account
// is enough). No AI key is involved anywhere.

import JSZip from "jszip";
import { buildManualPrompt } from "./analyze.js";

const HOW_TO = (frameCount) => `HOW TO USE THIS PACK
====================

You have everything needed to get a full structural breakdown of the video
PLUS 10 story concepts for your brand — using any AI chat app you already
have (a free account works).

1. Unzip this folder.

2. Open your AI chat app:
     Claude   -> claude.ai
     ChatGPT  -> chat.openai.com
     Gemini   -> gemini.google.com

3. Start a NEW chat.

4. Attach all ${frameCount} images from the "frames" folder.
   (Drag them in together. They're numbered in order — keep them all.)

5. Open PROMPT.txt, copy EVERYTHING in it, and paste it as your message.

6. Send. You'll get the full breakdown and your 10 concepts.

TIPS
----
* Attach the frames FIRST, then paste the prompt, then send — all in one
  message.
* If your chat app limits how many images you can attach at once, attach the
  odd-numbered frames (01, 03, 05...) — the analysis still works well.
* Want more concepts afterwards? Just reply in the same chat:
  "Give me 10 more, using the same framework but different angles."
* Save the framework it gives you in Part 1 — you can reuse that skeleton
  for future videos without re-analyzing anything.
`;

export async function buildPromptPack({ frames, duration, transcript, sourceUrl, brand }) {
  const zip = new JSZip();

  const framesFolder = zip.folder("frames");
  frames.forEach((frame, i) => {
    const n = String(i + 1).padStart(2, "0");
    framesFolder.file(`${n}_at_${frame.t}s.jpg`, frame.base64, { base64: true });
  });

  zip.file(
    "PROMPT.txt",
    buildManualPrompt({
      brand,
      duration,
      frameCount: frames.length,
      transcript,
      sourceUrl,
    })
  );
  zip.file("HOW-TO-USE-THIS.txt", HOW_TO(frames.length));

  if (transcript?.text) {
    const body = transcript.segments?.length
      ? transcript.segments.map((s) => `[${s.start}s–${s.end}s] ${s.text}`).join("\n")
      : transcript.text;
    zip.file("transcript.txt", body);
  }

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
