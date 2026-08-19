// Claude-powered analysis: (1) deep structural breakdown of the video from
// timestamped frames + optional transcript, (2) 10 story concepts that follow
// the same framework, molded to the user's brand.

import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5";
const EFFORT = process.env.CLAUDE_EFFORT || "high";

let client = null;
function getClient() {
  if (!client) client = new Anthropic(); // reads ANTHROPIC_API_KEY from env
  return client;
}

export function analysisEnabled() {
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
    throw new Error("The model did not return valid JSON.");
  }
}

function textOf(message) {
  return message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}

const ANALYSIS_SYSTEM = `You are an elite short-form video strategist. Creators send you a viral reel/TikTok/Short and you reverse-engineer WHY it works: its hook mechanics, beat-by-beat structure, pacing, on-screen text strategy, emotional arc, retention devices, and narrative framework.

You are given evenly spaced, timestamped frames from the video in chronological order (and a speech transcript when available). Read the frames carefully — including any on-screen text visible in them — and reconstruct the video's structure.

You analyze STRUCTURE AND FRAMEWORK, not surface content. The goal is a reusable template another creator could pour a completely different topic into.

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
}

Cover the ENTIRE runtime with beats (contiguous, in order). Be concrete and specific — vague filler like "engaging content" is a failure. If speech is not available, say so where relevant (spoken: null) and lean on the visual + on-screen text evidence.`;

export async function analyzeStructure({ frames, duration, transcript, sourceUrl }) {
  const content = [];

  content.push({
    type: "text",
    text:
      `Video to analyze. Duration: ${duration.toFixed(1)}s. Source: ${sourceUrl}\n` +
      `Below are ${frames.length} evenly spaced frames in chronological order, each labeled with its timestamp.`,
  });

  for (const frame of frames) {
    content.push({ type: "text", text: `Frame at ${frame.t}s:` });
    content.push({
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: frame.base64 },
    });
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

  const message = await getClient().messages
    .stream({
      model: MODEL,
      max_tokens: 16000,
      output_config: { effort: EFFORT },
      system: ANALYSIS_SYSTEM,
      messages: [{ role: "user", content }],
    })
    .finalMessage();

  if (message.stop_reason === "refusal") {
    throw new Error("The model declined to analyze this video.");
  }
  return parseJson(textOf(message));
}

const CONCEPTS_SYSTEM = `You are an elite content strategist for creators and founder-led brands. You take (a) the reverse-engineered structural framework of a proven viral video and (b) a client's brand brief, and produce NEW story concepts for that brand.

Non-negotiable rules:
- Every concept must follow the given framework and beat structure (same beat jobs, same rough time allocation, same hook archetype family, same retention devices where they translate).
- NEVER copy the source video's topic, script, or imagery. You are transplanting the SKELETON, not the skin. Concepts must be unmistakably about the client's brand, audience, and goals.
- Concepts must be concretely shootable by one person with a phone unless the brief implies bigger production.
- Vary the angles across the 10 concepts (different pains, desires, objections, proof, story entry points) while keeping the structure constant.
- If an offer is provided, weave it in the way the framework's CTA beat does — natural, not bolted on. If no offer, optimize CTAs for the stated goals (follows, saves, shares, DMs, etc.).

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

export async function generateConcepts({ analysis, brand }) {
  const brief = [
    `Brand niche: ${brand.niche || "not specified"}`,
    `Brand description: ${brand.description || "not specified"}`,
    `Target audience: ${brand.audience || "not specified"}`,
    `Goals: ${brand.goals || "not specified"}`,
    `Offer to promote: ${brand.offer || "none — optimize for the goals instead"}`,
  ].join("\n");

  const message = await getClient().messages
    .stream({
      model: MODEL,
      max_tokens: 32000,
      output_config: { effort: EFFORT },
      system: CONCEPTS_SYSTEM,
      messages: [
        {
          role: "user",
          content:
            `STRUCTURAL ANALYSIS OF THE SOURCE VIDEO (the framework to follow):\n` +
            `${JSON.stringify(analysis, null, 2)}\n\n` +
            `CLIENT BRAND BRIEF:\n${brief}\n\n` +
            `Generate the 10 story concepts as the specified JSON object.`,
        },
      ],
    })
    .finalMessage();

  if (message.stop_reason === "refusal") {
    throw new Error("The model declined to generate concepts for this brief.");
  }
  const parsed = parseJson(textOf(message));
  if (!Array.isArray(parsed.concepts) || parsed.concepts.length === 0) {
    throw new Error("Concept generation returned no concepts.");
  }
  return parsed.concepts;
}
