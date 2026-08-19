// The prompts and the two analysis passes:
//   1. deep structural breakdown of the source video
//   2. 10 story concepts that reuse that structure for the user's brand
//
// The same prompts power all three modes — the site owner's key, a member's
// own key, or the no-AI "prompt pack" a member runs in their own chat app.

import { runPrompt } from "./ai.js";

export function serverKeyConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

// Model output should be pure JSON, but tolerate code fences or stray prose.
function parseJson(text) {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenced) {
      try { return JSON.parse(fenced[1].trim()); } catch { /* fall through */ }
    }
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("The AI did not return a readable answer. Try running it again.");
  }
}

// ---------------------------------------------------------------- prompts

const STRUCTURE_BRIEF = `You analyze STRUCTURE AND FRAMEWORK, not surface content. The goal is a reusable template another creator could pour a completely different topic into.

Cover the ENTIRE runtime with contiguous beats, in order. Be concrete and specific — vague filler like "engaging content" is a failure. Where speech is unavailable, say so and lean on the visual evidence and any on-screen text visible in the frames.`;

export const ANALYSIS_SYSTEM = `You are an elite short-form video strategist. Creators send you a viral reel/TikTok/Short and you reverse-engineer WHY it works: its hook mechanics, beat-by-beat structure, pacing, on-screen text strategy, emotional arc, retention devices, and narrative framework.

You are given evenly spaced, timestamped frames from the video in chronological order (and a speech transcript when available). Read the frames carefully — including any on-screen text visible in them — and reconstruct the video's structure.

${STRUCTURE_BRIEF}

Respond with a single JSON object and nothing else — no markdown, no commentary. Use exactly this shape:
{
  "overview": {
    "format": "short label for the video format (e.g. 'talking-head storytime', 'b-roll + text overlay POV', 'tutorial walkthrough')",
    "oneLineSummary": "what literally happens in the video, one sentence",
    "whyItWorks": "2-4 sentences on the core mechanics that make this video perform"
  },
  "hook": {
    "window": "e.g. '0-2.5s'",
    "visual": "what the viewer sees in the opening",
    "onScreenText": "opening overlay text if any, else null",
    "spoken": "opening spoken line if known, else null",
    "type": "hook archetype (curiosity gap / bold claim / POV / relatability callout / visual pattern interrupt / etc.)",
    "whyItStops": "why this stops the scroll"
  },
  "beats": [
    {
      "start": 0.0,
      "end": 3.2,
      "label": "short beat name (e.g. 'Hook', 'Context', 'Tension', 'Payoff', 'CTA')",
      "visual": "what happens on screen",
      "onScreenText": "overlay text in this beat, else null",
      "spoken": "spoken content in this beat if known, else null",
      "purpose": "the structural job this beat does for retention/persuasion"
    }
  ],
  "framework": {
    "name": "name of the underlying narrative framework (e.g. 'Problem → Agitate → Solve', 'Transformation arc', 'Open loop storytime', 'Listicle countdown')",
    "description": "how the framework operates in this video",
    "template": [
      {
        "beat": "beat name",
        "share": "portion of runtime, e.g. '~15%' or '0-3s'",
        "job": "what this beat must accomplish, written topic-agnostically so any brand can reuse it"
      }
    ]
  },
  "pacing": {
    "cutFrequency": "how often scenes/shots change and how that evolves",
    "energy": "overall energy curve of the video",
    "patternInterrupts": ["notable pattern interrupts and where they land"]
  },
  "textOverlays": {
    "style": "visual style/placement of overlay text, or null if none",
    "role": "how text drives retention/comprehension, or null"
  },
  "emotionalArc": "the emotional journey from first to last second",
  "retention": ["specific retention devices used (open loops, withheld payoff, looping ending, direct address, etc.)"],
  "cta": {
    "type": "what the video asks the viewer to do, or 'none'",
    "placement": "where/how the CTA appears, else null",
    "wording": "actual or paraphrased CTA wording, else null"
  }
}`;

const CONCEPT_RULES = `Non-negotiable rules:
- Every concept must follow the given framework and beat structure (same beat jobs, same rough time allocation, same hook archetype family, same retention devices where they translate).
- NEVER copy the source video's topic, script, or imagery. You are transplanting the SKELETON, not the skin. Concepts must be unmistakably about the client's brand, audience, and goals.
- Concepts must be concretely shootable by one person with a phone unless the brief implies bigger production.
- Vary the angles across the 10 concepts (different pains, desires, objections, proof, story entry points) while keeping the structure constant.
- If an offer is provided, weave it in the way the framework's CTA beat does — natural, not bolted on. If no offer, optimize CTAs for the stated goals (follows, saves, shares, DMs, etc.).`;

export const CONCEPTS_SYSTEM = `You are an elite content strategist for creators and founder-led brands. You take (a) the reverse-engineered structural framework of a proven viral video and (b) a client's brand brief, and produce NEW story concepts for that brand.

${CONCEPT_RULES}

Respond with a single JSON object and nothing else:
{
  "concepts": [
    {
      "number": 1,
      "title": "short internal working title",
      "hook": "the exact opening line / on-screen text for the first beat, written out",
      "beats": [
        {
          "beat": "beat name matching the framework template",
          "timing": "e.g. '0-3s'",
          "description": "what the creator films/says in this beat, concrete and specific",
          "onScreenText": "suggested overlay text for this beat, else null"
        }
      ],
      "caption": "a ready-to-post caption for this concept",
      "cta": "the specific call to action and where it lands",
      "whyItFits": "one sentence on how this serves the brand's goals/audience"
    }
  ]
}

Produce exactly 10 concepts. Every beat list must mirror the framework template's beats in order.`;

export function brandBrief(brand) {
  return [
    `Brand niche: ${brand.niche || "not specified"}`,
    `Brand description: ${brand.description || "not specified"}`,
    `Target audience: ${brand.audience || "not specified"}`,
    `Goals: ${brand.goals || "not specified"}`,
    `Offer to promote: ${brand.offer || "none — optimize for the goals instead"}`,
  ].join("\n");
}

// The single human-facing prompt used by "prompt pack" mode: one paste into
// any chat app (Claude, ChatGPT, Gemini) alongside the frame images, and it
// returns the breakdown AND the 10 concepts in readable form.
export function buildManualPrompt({ brand, duration, frameCount, transcript, sourceUrl }) {
  const transcriptBlock = transcript?.text
    ? `\n\nSPEECH TRANSCRIPT FROM THE VIDEO:\n${
        transcript.segments?.length
          ? transcript.segments.map((s) => `[${s.start}s–${s.end}s] ${s.text}`).join("\n")
          : transcript.text
      }`
    : "\n\nThere is no speech transcript — rely on the frames and any on-screen text visible in them.";

  return `You are an elite short-form video strategist and content strategist for founder-led brands.

I'm attaching ${frameCount} frames taken at even intervals from a ${duration.toFixed(1)}-second short-form video (${sourceUrl}). The frames are in chronological order and each filename contains its timestamp in the video. Read them carefully, including any on-screen text visible in them.${transcriptBlock}

Do TWO things, in this order.

=== PART 1 — REVERSE-ENGINEER THE VIDEO'S STRUCTURE ===

${STRUCTURE_BRIEF}

Give me:
1. Overview — the format, one line on what literally happens, and 2-4 sentences on why it works.
2. The hook — its time window, what's on screen, the opening on-screen text and spoken line (if known), the hook archetype, and why it stops the scroll.
3. A beat-by-beat table covering the whole runtime: start-end times, beat name, what happens on screen, on-screen text, spoken content, and the structural job that beat does.
4. The framework — name it, describe how it operates here, then write it as a reusable topic-agnostic template (each beat: share of runtime + the job it must accomplish).
5. Mechanics — cut frequency and how it evolves, the energy curve, pattern interrupts, on-screen text style and role, the emotional arc, the retention devices, and the CTA (type, placement, wording).

=== PART 2 — 10 STORY CONCEPTS FOR MY BRAND ===

MY BRAND BRIEF:
${brandBrief(brand)}

${CONCEPT_RULES}

Give me exactly 10 concepts. For each one:
- A short working title
- The hook, written out word for word (the actual opening line / on-screen text)
- A beat-by-beat shooting plan that mirrors the framework template's beats in order, with timing, what I film/say, and the on-screen text for each beat
- A ready-to-post caption
- The specific CTA and where it lands
- One line on why it fits my goals and audience

Format everything in clear markdown with headers so I can skim it. Be concrete and specific throughout — I should be able to pick any concept and go film it today.`;
}

// ---------------------------------------------------------------- passes

function buildAnalysisContent({ frames, duration, transcript, sourceUrl }) {
  const content = [
    {
      type: "text",
      text:
        `Video to analyze. Duration: ${duration.toFixed(1)}s. Source: ${sourceUrl}\n` +
        `Below are ${frames.length} evenly spaced frames in chronological order, each labeled with its timestamp.`,
    },
  ];

  for (const frame of frames) {
    content.push({ type: "text", text: `Frame at ${frame.t}s:` });
    content.push({ type: "image", base64: frame.base64 });
  }

  if (transcript?.text) {
    const lines = transcript.segments?.length
      ? transcript.segments.map((s) => `[${s.start}s–${s.end}s] ${s.text}`).join("\n")
      : transcript.text;
    content.push({ type: "text", text: `Speech transcript:\n${lines}` });
  } else {
    content.push({
      type: "text",
      text: "No speech transcript is available — rely on the frames and any on-screen text visible in them.",
    });
  }

  content.push({
    type: "text",
    text: "Now produce the structural analysis as the specified JSON object.",
  });

  return content;
}

export async function analyzeStructure({ frames, duration, transcript, sourceUrl, creds }) {
  const text = await runPrompt({
    ...creds,
    system: ANALYSIS_SYSTEM,
    content: buildAnalysisContent({ frames, duration, transcript, sourceUrl }),
    maxTokens: 16000,
  });
  return parseJson(text);
}

export async function generateConcepts({ analysis, brand, creds }) {
  const text = await runPrompt({
    ...creds,
    system: CONCEPTS_SYSTEM,
    content: [
      {
        type: "text",
        text:
          `STRUCTURAL ANALYSIS OF THE SOURCE VIDEO (the framework to follow):\n` +
          `${JSON.stringify(analysis, null, 2)}\n\n` +
          `CLIENT BRAND BRIEF:\n${brandBrief(brand)}\n\n` +
          `Generate the 10 story concepts as the specified JSON object.`,
      },
    ],
    maxTokens: 32000,
  });

  const parsed = parseJson(text);
  if (!Array.isArray(parsed.concepts) || parsed.concepts.length === 0) {
    throw new Error("Concept generation returned no concepts. Try running it again.");
  }
  return parsed.concepts;
}
