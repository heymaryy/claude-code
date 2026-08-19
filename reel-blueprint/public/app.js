"use strict";

const $ = (sel) => document.querySelector(sel);

const BRAND_FIELDS = ["niche", "description", "audience", "goals", "offer"];
const STORAGE_KEY = "reel-blueprint-brand";

let pollTimer = null;
let transcriptionConfigured = false;

// ---------- embed (members-page widget) mode ----------
// Opened as /embed?k=<key> inside an iframe on the owner's own site.
const WIDGET_PARAMS = new URLSearchParams(location.search);
const WIDGET_KEY = location.pathname.startsWith("/embed") ? WIDGET_PARAMS.get("k") : null;
if (WIDGET_KEY) document.body.classList.add("embedded");

// ---------- access / credits ----------
const CODE_KEY = "reel-blueprint-code";
const AI_KEY_STORE = "reel-blueprint-ai-key";
const access = {
  aiMode: "server",  // "server" | "byok" | "free"
  providers: [],
  paymentsEnabled: false,
  pack: { credits: 10, priceUsd: 19 },
  freeLeft: 0,
  code: null,
  credits: null,     // null when no code
  unlimited: false,
};

// The member's own AI key (byok mode) never leaves their browser except to run
// their own analysis.
function savedAiKey() {
  try { return JSON.parse(localStorage.getItem(AI_KEY_STORE) || "null"); } catch { return null; }
}

function storeAiKey(provider, key) {
  try { localStorage.setItem(AI_KEY_STORE, JSON.stringify({ provider, key })); } catch { /* ignore */ }
}

function renderKeyPanel() {
  const panel = $("#keyPanel");
  panel.hidden = access.aiMode !== "byok";
  if (panel.hidden) return;

  const select = $("#aiProvider");
  if (!select.options.length) {
    for (const p of access.providers) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.freeTier ? `${p.label} — has a free tier` : p.label;
      select.appendChild(opt);
    }
    const saved = savedAiKey();
    if (saved) {
      select.value = saved.provider;
      $("#aiKey").value = saved.key;
    }
  }
  const chosen = access.providers.find((p) => p.id === select.value) || access.providers[0];
  if (chosen) {
    $("#keyHelp").innerHTML =
      `Get a key at <a href="${chosen.keyUrl}" target="_blank" rel="noopener">${chosen.keyUrl}</a> ` +
      `(${chosen.keyHint})${chosen.freeTier ? " — this one has a free tier, no card needed." : "."}`;
  }
}

function savedCode() {
  try { return localStorage.getItem(CODE_KEY) || null; } catch { return null; }
}

function storeCode(code) {
  try { localStorage.setItem(CODE_KEY, code); } catch { /* ignore */ }
}

function renderIdleBlurb() {
  const el = $("#idleState").querySelector("p:last-child");
  if (!el) return;
  if (access.aiMode === "free") {
    $("#analyzeBtn").textContent = "Build my prompt pack";
    el.innerHTML =
      "Drop a link and your brand brief. I'll pull the video apart into timestamped frames and write you a " +
      "<strong>ready-to-paste prompt</strong> — open it in your own Claude or ChatGPT (a free account is fine) " +
      "and you'll get the full structure breakdown plus <strong>10 story concepts</strong> for your brand.";
  }
}

function renderAccess() {
  const el = $("#accessStatus");
  if (WIDGET_KEY) {
    el.textContent = "Member access ✓";
    $("#buyBtn").hidden = true;
    $("#codeBtn").hidden = true;
    return;
  }
  if (access.unlimited) {
    el.textContent = "Owner access — unlimited analyses";
  } else if (access.code && access.credits != null) {
    el.textContent = access.credits === 1
      ? "1 analysis credit left"
      : `${access.credits} analysis credits left`;
  } else if (access.freeLeft > 0) {
    el.textContent = access.freeLeft === 1
      ? "1 free analysis to try it out"
      : `${access.freeLeft} free analyses to try it out`;
  } else {
    el.textContent = "No credits yet";
  }
  $("#buyBtn").hidden = !access.paymentsEnabled;
}

async function refreshAccess() {
  if (WIDGET_KEY) {
    access.code = WIDGET_KEY;
    access.unlimited = true;
  }
  try {
    const cfg = await fetch("/api/config").then((r) => r.json());
    access.aiMode = cfg.aiMode || access.aiMode;
    access.providers = cfg.providers || [];
    access.paymentsEnabled = Boolean(cfg.paymentsEnabled);
    access.pack = cfg.pack || access.pack;
    access.freeLeft = cfg.freeAnalysesLeft ?? 0;
    transcriptionConfigured = Boolean(cfg.transcriptionEnabled);
    renderKeyPanel();
    renderIdleBlurb();
  } catch { /* keep defaults */ }

  const code = WIDGET_KEY ? null : savedCode();
  if (code) {
    try {
      const res = await fetch("/api/credits?code=" + encodeURIComponent(code));
      const data = await res.json();
      if (res.ok && data.ok) {
        access.code = code;
        access.unlimited = Boolean(data.unlimited);
        access.credits = data.credits;
      }
    } catch { /* ignore */ }
  }
  renderAccess();
}

function openPayDialog(message) {
  $("#payBlurb").textContent = message ||
    `${access.pack.credits} analyses for $${access.pack.priceUsd}. Each analysis = a full structural breakdown + 10 concepts for your brand.`;
  $("#payCheckoutBtn").hidden = !access.paymentsEnabled;
  $("#codeEntry").hidden = true;
  $("#codeError").hidden = true;
  $("#payDialog").showModal();
}

async function startCheckout() {
  $("#payCheckoutBtn").disabled = true;
  try {
    const res = await fetch("/api/checkout", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Checkout failed.");
    location.href = data.url;
  } catch (err) {
    $("#codeError").textContent = err.message;
    $("#codeError").hidden = false;
    $("#payCheckoutBtn").disabled = false;
  }
}

async function applyCode() {
  const code = $("#codeInput").value.trim();
  if (!code) return;
  try {
    const res = await fetch("/api/credits?code=" + encodeURIComponent(code));
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "That code doesn't work.");
    storeCode(code);
    access.code = code;
    access.unlimited = Boolean(data.unlimited);
    access.credits = data.credits;
    renderAccess();
    $("#payDialog").close();
  } catch (err) {
    $("#codeError").textContent = err.message;
    $("#codeError").hidden = false;
  }
}

// ---------- brand profile persistence ----------
function loadBrand() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    for (const f of BRAND_FIELDS) {
      if (saved[f]) $("#" + f).value = saved[f];
    }
  } catch { /* ignore */ }
}

function saveBrand(brand) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(brand)); } catch { /* ignore */ }
}

// ---------- view state ----------
function show(stateId) {
  for (const id of ["idleState", "progressState", "errorState", "resultState", "packState"]) {
    $("#" + id).hidden = id !== stateId;
  }
}

const STEP_ORDER = ["downloading", "extracting", "transcribing", "packing", "analyzing", "generating"];

// Steps that don't apply to the current mode are struck through.
function stepApplies(step) {
  if (step === "transcribing") return transcriptionConfigured;
  if (step === "packing") return access.aiMode === "free";
  if (step === "analyzing" || step === "generating") return access.aiMode !== "free";
  return true;
}

function setStep(status, detail) {
  const activeIdx = STEP_ORDER.indexOf(status);
  document.querySelectorAll(".steps li").forEach((li) => {
    const idx = STEP_ORDER.indexOf(li.dataset.step);
    li.classList.remove("active", "done", "skipped");
    if (!stepApplies(li.dataset.step)) {
      li.classList.add("skipped");
      return;
    }
    if (idx < activeIdx) li.classList.add("done");
    else if (idx === activeIdx) li.classList.add("active");
  });
  $("#progressDetail").textContent = detail || "";
}

// ---------- submit ----------
async function submit() {
  const videoUrl = $("#videoUrl").value.trim();
  const brand = {};
  for (const f of BRAND_FIELDS) brand[f] = $("#" + f).value.trim();

  $("#formError").hidden = true;
  if (!videoUrl) return formError("Paste a video link first.");
  if (!brand.niche && !brand.description) {
    return formError("Fill in at least your brand niche or description.");
  }
  saveBrand(brand);

  const payload = { videoUrl, brand, accessCode: access.code || undefined };
  if (access.aiMode === "byok") {
    const provider = $("#aiProvider").value;
    const key = $("#aiKey").value.trim();
    if (!key) return formError("Add your AI key above first — it stays in your browser.");
    storeAiKey(provider, key);
    payload.aiProvider = provider;
    payload.aiKey = key;
  }

  $("#analyzeBtn").disabled = true;
  show("progressState");
  setStep("downloading", "Sending the link to the server…");

  try {
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (res.status === 402) {
      $("#analyzeBtn").disabled = false;
      if (WIDGET_KEY) return fail(data.error); // no self-serve checkout in embed mode
      show("idleState");
      openPayDialog(data.error);
      return;
    }
    if (!res.ok) throw new Error(data.error || "Request failed.");
    poll(data.jobId);
  } catch (err) {
    fail(err.message);
  }
}

function formError(msg) {
  const el = $("#formError");
  el.textContent = msg;
  el.hidden = false;
}

function poll(jobId) {
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try {
      const res = await fetch("/api/jobs/" + jobId);
      const job = await res.json();
      if (!res.ok) throw new Error(job.error || "Lost track of the job.");

      if (job.status === "done") {
        clearInterval(pollTimer);
        if (job.result?.mode === "pack") renderPack(job.result, jobId);
        else renderResult(job.result);
      } else if (job.status === "error") {
        clearInterval(pollTimer);
        fail(job.error);
      } else {
        setStep(job.status, job.detail);
      }
    } catch (err) {
      clearInterval(pollTimer);
      fail(err.message);
    }
  }, 2500);
}

function fail(message) {
  $("#analyzeBtn").disabled = false;
  $("#errorMessage").textContent = message || "Something went wrong.";
  show("errorState");
  refreshAccess(); // failed jobs are refunded — show the credit back
}

// ---------- rendering ----------
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function block(title) {
  const b = el("div", "analysis-block");
  b.appendChild(el("h3", null, title));
  return b;
}

function kvLine(parent, label, value) {
  if (value == null || value === "") return;
  const p = el("p", "kv");
  const strong = el("strong", null, label + ": ");
  p.appendChild(strong);
  p.appendChild(document.createTextNode(String(value)));
  parent.appendChild(p);
}

function renderAnalysis(a) {
  const root = $("#analysisRoot");
  root.replaceChildren();
  if (!a) return;

  if (a.overview) {
    const b = block("Overview");
    kvLine(b, "Format", a.overview.format);
    kvLine(b, "What happens", a.overview.oneLineSummary);
    kvLine(b, "Why it works", a.overview.whyItWorks);
    root.appendChild(b);
  }

  if (a.hook) {
    const b = block("The hook · " + (a.hook.window || "opening"));
    kvLine(b, "Type", a.hook.type);
    kvLine(b, "Visual", a.hook.visual);
    kvLine(b, "On-screen text", a.hook.onScreenText);
    kvLine(b, "Spoken", a.hook.spoken);
    kvLine(b, "Why it stops the scroll", a.hook.whyItStops);
    root.appendChild(b);
  }

  if (Array.isArray(a.beats) && a.beats.length) {
    const b = block("Beat-by-beat structure");
    const scroll = el("div", "table-scroll");
    const table = el("table", "beats-table");
    const thead = el("thead");
    const hr = el("tr");
    for (const h of ["Time", "Beat", "What happens", "Purpose"]) hr.appendChild(el("th", null, h));
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = el("tbody");
    for (const beat of a.beats) {
      const tr = el("tr");
      tr.appendChild(el("td", null, `${beat.start ?? "?"}–${beat.end ?? "?"}s`));
      tr.appendChild(el("td", null, beat.label || ""));
      const what = [beat.visual, beat.onScreenText ? `Text: "${beat.onScreenText}"` : null, beat.spoken ? `Says: "${beat.spoken}"` : null]
        .filter(Boolean).join(" · ");
      tr.appendChild(el("td", null, what));
      tr.appendChild(el("td", null, beat.purpose || ""));
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    scroll.appendChild(table);
    b.appendChild(scroll);
    root.appendChild(b);
  }

  if (a.framework) {
    const b = block("The reusable framework · " + (a.framework.name || ""));
    kvLine(b, "How it operates", a.framework.description);
    if (Array.isArray(a.framework.template)) {
      const ul = el("ul");
      for (const t of a.framework.template) {
        ul.appendChild(el("li", null, `${t.beat} (${t.share}): ${t.job}`));
      }
      b.appendChild(ul);
    }
    root.appendChild(b);
  }

  if (a.pacing || a.textOverlays || a.emotionalArc || a.retention || a.cta) {
    const b = block("Mechanics");
    if (a.pacing) {
      kvLine(b, "Cut frequency", a.pacing.cutFrequency);
      kvLine(b, "Energy", a.pacing.energy);
      if (Array.isArray(a.pacing.patternInterrupts) && a.pacing.patternInterrupts.length) {
        kvLine(b, "Pattern interrupts", a.pacing.patternInterrupts.join(" · "));
      }
    }
    if (a.textOverlays) {
      kvLine(b, "Overlay style", a.textOverlays.style);
      kvLine(b, "Overlay role", a.textOverlays.role);
    }
    kvLine(b, "Emotional arc", a.emotionalArc);
    if (Array.isArray(a.retention) && a.retention.length) {
      kvLine(b, "Retention devices", a.retention.join(" · "));
    }
    if (a.cta) {
      kvLine(b, "CTA", [a.cta.type, a.cta.placement, a.cta.wording ? `"${a.cta.wording}"` : null].filter(Boolean).join(" · "));
    }
    root.appendChild(b);
  }
}

function conceptToText(c) {
  const lines = [
    `CONCEPT ${c.number}: ${c.title}`,
    `Hook: ${c.hook}`,
    "",
    "Beats:",
  ];
  for (const beat of c.beats || []) {
    lines.push(`- ${beat.beat} (${beat.timing}): ${beat.description}`);
    if (beat.onScreenText) lines.push(`  On-screen text: "${beat.onScreenText}"`);
  }
  lines.push("", `Caption: ${c.caption || ""}`, `CTA: ${c.cta || ""}`);
  return lines.join("\n");
}

function renderConcepts(concepts) {
  const root = $("#conceptsRoot");
  root.replaceChildren();

  for (const c of concepts) {
    const card = el("div", "concept-card");

    const top = el("div", "concept-top");
    const title = el("h3", "concept-title");
    title.appendChild(el("span", "concept-num", String(c.number).padStart(2, "0")));
    title.appendChild(document.createTextNode(c.title || "Untitled concept"));
    top.appendChild(title);

    const copyBtn = el("button", "ghost copy-btn", "Copy");
    copyBtn.addEventListener("click", async () => {
      await navigator.clipboard.writeText(conceptToText(c));
      copyBtn.textContent = "Copied ✓";
      copyBtn.classList.add("copied");
      setTimeout(() => { copyBtn.textContent = "Copy"; copyBtn.classList.remove("copied"); }, 1800);
    });
    top.appendChild(copyBtn);
    card.appendChild(top);

    if (c.hook) card.appendChild(el("div", "concept-hook", "🪝 " + c.hook));

    if (Array.isArray(c.beats)) {
      const ul = el("ul", "concept-beats");
      for (const beat of c.beats) {
        const li = el("li");
        const name = el("span", "beat-name", beat.beat || "");
        li.appendChild(name);
        if (beat.timing) li.appendChild(el("span", "beat-timing", beat.timing));
        li.appendChild(el("span", "beat-text", beat.description || ""));
        if (beat.onScreenText) li.appendChild(el("span", "beat-overlay", `On-screen: "${beat.onScreenText}"`));
        ul.appendChild(li);
      }
      card.appendChild(ul);
    }

    if (c.caption) card.appendChild(el("p", "concept-caption", "Caption: " + c.caption));
    if (c.cta) card.appendChild(el("p", "concept-caption", "CTA: " + c.cta));
    if (c.whyItFits) card.appendChild(el("p", "concept-why", "Why it fits: " + c.whyItFits));

    root.appendChild(card);
  }

  $("#copyAllBtn").onclick = async () => {
    const all = concepts.map(conceptToText).join("\n\n" + "—".repeat(30) + "\n\n");
    await navigator.clipboard.writeText(all);
    $("#copyAllBtn").textContent = "Copied ✓";
    setTimeout(() => { $("#copyAllBtn").textContent = "Copy all"; }, 1800);
  };
}

function renderPack(result, jobId) {
  $("#analyzeBtn").disabled = false;
  const kb = Math.round((result.packBytes || 0) / 1024);
  $("#packMeta").textContent =
    `${result.durationSeconds}s video · ${result.frameCount} frames · ${kb} KB` +
    (result.transcriptUsed ? " · transcript included" : "");
  $("#packDownload").href = `/api/jobs/${jobId}/pack`;
  show("packState");
  $(".results-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  refreshAccess();
}

function renderResult(result) {
  $("#analyzeBtn").disabled = false;
  $("#resultMeta").textContent =
    `${result.durationSeconds}s video · ${result.frameCount} frames analyzed` +
    (result.transcriptUsed ? " · with transcript" : " · visual analysis");
  renderAnalysis(result.analysis);
  renderConcepts(result.concepts || []);
  show("resultState");
  $(".results-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  refreshAccess();
}

// ---------- init ----------
loadBrand();
$("#analyzeBtn").addEventListener("click", submit);
$("#retryBtn").addEventListener("click", () => {
  $("#analyzeBtn").disabled = false;
  show("idleState");
});

$("#packAgainBtn").addEventListener("click", () => {
  $("#analyzeBtn").disabled = false;
  show("idleState");
});
$("#aiProvider").addEventListener("change", renderKeyPanel);
$("#buyBtn").addEventListener("click", () => openPayDialog());
$("#codeBtn").addEventListener("click", () => {
  openPayDialog("Paste the access code from your purchase:");
  $("#codeEntry").hidden = false;
  $("#codeInput").focus();
});
$("#payCheckoutBtn").addEventListener("click", startCheckout);
$("#payCodeBtn").addEventListener("click", () => {
  $("#codeEntry").hidden = false;
  $("#codeInput").focus();
});
$("#payCloseBtn").addEventListener("click", () => $("#payDialog").close());
$("#codeSubmitBtn").addEventListener("click", applyCode);
$("#codeInput").addEventListener("keydown", (e) => { if (e.key === "Enter") applyCode(); });

refreshAccess();
