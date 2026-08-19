// Provider abstraction so an analysis can run on either the site owner's key
// or a member's own key (bring-your-own-key mode). Two providers:
//   anthropic — Claude (paid, highest quality)
//   google    — Gemini (has a genuinely free tier, no card required)
//
// Keys are used for the duration of one request and never logged or stored.

import Anthropic from "@anthropic-ai/sdk";

export const PROVIDERS = {
  anthropic: {
    label: "Claude (Anthropic)",
    defaultModel: process.env.ANTHROPIC_MODEL || process.env.CLAUDE_MODEL || "claude-opus-5",
    keyHint: "starts with sk-ant-",
    keyUrl: "https://console.anthropic.com/settings/keys",
    freeTier: false,
  },
  google: {
    label: "Gemini (Google)",
    defaultModel: process.env.GOOGLE_MODEL || "gemini-2.5-flash",
    keyHint: "starts with AIza",
    keyUrl: "https://aistudio.google.com/apikey",
    freeTier: true,
  },
};

export function providerList() {
  return Object.entries(PROVIDERS).map(([id, p]) => ({
    id,
    label: p.label,
    keyHint: p.keyHint,
    keyUrl: p.keyUrl,
    freeTier: p.freeTier,
  }));
}

// Normalized content blocks used by callers:
//   { type: "text", text }
//   { type: "image", base64 }   (always image/jpeg here)
export async function runPrompt({ provider, apiKey, model, system, content, maxTokens }) {
  const spec = PROVIDERS[provider];
  if (!spec) throw new Error(`Unknown AI provider: ${provider}`);
  const chosenModel = model || spec.defaultModel;

  if (provider === "anthropic") {
    return runAnthropic({ apiKey, model: chosenModel, system, content, maxTokens });
  }
  return runGoogle({ apiKey, model: chosenModel, system, content, maxTokens });
}

async function runAnthropic({ apiKey, model, system, content, maxTokens }) {
  const client = new Anthropic(apiKey ? { apiKey } : {});
  const blocks = content.map((b) =>
    b.type === "image"
      ? { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b.base64 } }
      : { type: "text", text: b.text }
  );

  const message = await client.messages
    .stream({
      model,
      max_tokens: maxTokens,
      output_config: { effort: process.env.CLAUDE_EFFORT || "high" },
      system,
      messages: [{ role: "user", content: blocks }],
    })
    .finalMessage();

  if (message.stop_reason === "refusal") {
    throw new Error("The AI declined this request.");
  }
  return message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}

async function runGoogle({ apiKey, model, system, content, maxTokens }) {
  const parts = content.map((b) =>
    b.type === "image"
      ? { inline_data: { mime_type: "image/jpeg", data: b.base64 } }
      : { text: b.text }
  );

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts }],
        generationConfig: {
          maxOutputTokens: maxTokens,
          responseMimeType: "application/json",
        },
      }),
    }
  );

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const err = new Error(googleErrorMessage(res.status, body));
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  if (data.promptFeedback?.blockReason) {
    throw new Error("The AI blocked this video's content and could not analyze it.");
  }
  const text = (data.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || "")
    .join("");
  if (!text.trim()) {
    const finish = data.candidates?.[0]?.finishReason;
    if (finish === "MAX_TOKENS") {
      throw new Error("The AI ran out of room before finishing. Try a shorter video.");
    }
    throw new Error("The AI returned an empty response. Try again.");
  }
  return text;
}

function googleErrorMessage(status, body) {
  if (status === 400 && /API key not valid/i.test(body)) {
    return "That Google AI key isn't valid. Copy it again from Google AI Studio.";
  }
  if (status === 401 || status === 403) {
    return "That Google AI key was rejected. Check that it's active in Google AI Studio.";
  }
  if (status === 429) {
    return "Your Google AI free-tier limit is used up for now — wait a few minutes (or until tomorrow) and try again.";
  }
  if (status >= 500) {
    return "Google's AI service had a hiccup. Try again in a minute.";
  }
  return "The AI request failed. Double-check your key and try again.";
}
