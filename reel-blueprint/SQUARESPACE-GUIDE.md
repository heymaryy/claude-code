# 🧩 Squarespace Guide — sell Reel Blueprint on YOUR site, with PayPal

This setup uses **your Squarespace site for everything money-related**:
Squarespace's checkout (with PayPal where Squarespace supports it) sells the
membership, Squarespace's member lock keeps non-payers out, and the tool lives
inside a locked page as a small piece of paste-in code.

**No Railway. No Stripe. And with the default setup, no AI bill either:**

| Piece | Cost | Can it surprise-charge you? |
|---|---|---|
| Squarespace | what you already pay | No — your existing plan |
| Render (the free helper computer) | $0, free plan, no card needed | No — free plan just stops if limits hit |
| The AI | **$0 in the default mode** (see below) | No — no key, no account, no bill |

## First: pick who pays for the AI

The AI is the only part that *can* cost money, so you choose how it works with
one setting (`AI_MODE`):

| Mode | What the member gets | Your AI cost |
|---|---|---|
| **`free`** ← recommended to start | A **prompt pack**: the site downloads the video, cuts it into timestamped frames, and writes a ready-to-paste prompt. They drop it into their own Claude/ChatGPT (free account is fine) and get the breakdown + 10 concepts there. | **$0 forever** |
| **`byok`** | The full experience on-site, but they paste in their own AI key. Google's Gemini key is free (no card, 500 requests/day). | **$0 forever** |
| **`server`** | The full experience on-site with zero effort from them — the most "magic" version. | ~$0.30–0.60 per analysis, from prepaid credit you load |

Start with **`free`**. It costs you nothing, it's still a genuinely great
product (it does the annoying 90%: downloading, framing, and writing the expert
prompt), and you can switch to `server` later if members ask for the one-click
version — it's one setting change, no rebuild.

There's also a **daily safety cap** (default 50 runs/day across all members) so
nothing can spike, whichever mode you pick.

> **Why is a "helper computer" needed at all?** A Squarespace page is like a
> poster — it can show things but can't do heavy work. Downloading videos and
> running the AI needs a real computer working in the background. Render gives
> us one for free.

---

## Step 1 — Nothing to do! (if you chose `free` mode)

No AI account, no key, no card. Skip straight to Step 2. 🎉

<details>
<summary>Only if you chose <code>server</code> mode later</summary>

1. Go to **console.anthropic.com** and sign up (separate from your normal Claude app).
2. **Billing** → add $10–20 of credit. This is prepaid — it can never overspend.
3. **API Keys → Create Key** → copy the `sk-ant-...` key, and in Step 2 add two
   more variables: `ANTHROPIC_API_KEY` (your key) and `AI_MODE` = `server`.
</details>

## Step 2 — Start the free helper computer (15 min)

1. Go to **render.com** → **Sign in with GitHub** (the account `heymaryy`).
2. Click **New → Web Service**, and pick the repo **`heymaryy/claude-code`**.
3. Fill in the setup screen:
   - **Branch**: `claude/video-analysis-story-concepts-8yx6s8`
   - **Root Directory**: `reel-blueprint`
   - **Runtime / Language**: Docker (it usually detects this by itself)
   - **Instance Type**: **Free**
4. Scroll to **Environment Variables** and add:

   | Name | Value |
   |---|---|
   | `AI_MODE` | `free` (the $0 mode — or `byok` if you want members to bring their own key) |
   | `WIDGET_KEY` | invent a long random phrase, e.g. `mary-reel-widget-8k2p9x` |
   | `EMBED_ALLOWED_ORIGINS` | `https://www.YOURDOMAIN.com,https://*.squarespace.com` (use your real domain) |
   | `DAILY_LIMIT` | `50` (max runs per day, all members combined) |
   | `FREE_ANALYSES` | `0` (no free tries — members-only!) |
   | `ADMIN_CODE` | another secret phrase, for your own unlimited use |

5. Click **Deploy**. When it finishes, copy your service's link — it looks like
   `https://something.onrender.com`.

## Step 3 — Set up the paid members area in Squarespace (their normal flow)

1. In Squarespace: **Pages → + → Create a Member Site / Pricing Plan** (Squarespace
   calls this "Member Areas" or "Digital Products → Memberships" depending on your version).
2. Set your price (one-time or monthly — your call. Monthly = recurring income 😉).
3. Connect your payment method in Squarespace's **Payments** settings — pick
   **PayPal** there if it's offered for your plan/country. (Whatever Squarespace
   supports for you works fine — the tool never touches the money.)
4. Add a page **inside** the members area — call it something like "The Analyzer".

## Step 4 — Paste the tool into the locked page (2 min)

1. On that members-only page, add a **Code** block (or an **Embed** block using "code snippet").
2. Paste this, replacing the two CAPITALS parts with your Render link and your `WIDGET_KEY`:

```html
<iframe
  src="https://YOUR-RENDER-LINK.onrender.com/embed?k=YOUR-WIDGET-KEY"
  style="width:100%; height:1400px; border:0; border-radius:12px;"
  title="Reel Blueprint"
></iframe>
<p style="font-size:13px; color:#888;">
  First load can take up to a minute while the analyzer wakes up. An analysis takes 2–4 minutes — worth it. ✨
</p>
```

3. Save. Done — the tool now appears inside your site, only for logged-in members.

## Step 5 — Test it like a customer

1. Open your members page in a private/incognito window → you should be blocked until you "buy".
2. Buy access yourself (Squarespace test mode, or buy and refund yourself).
3. Once inside, paste a public Instagram reel + your brand info → run an analysis.

---

## Good to know

- **"Waking up" delay:** the free Render computer takes a nap after 15 quiet
  minutes. The first visitor after a nap waits ~1 minute while it wakes. The
  note under the iframe manages expectations; upgrading Render later (~$7/mo)
  removes the naps — optional, only if members complain.
- **Your own unlimited use:** open `https://YOUR-RENDER-LINK.onrender.com` directly,
  click **"I have a code"**, and enter your `ADMIN_CODE`.
- **Raise/lower the safety cap:** change `DAILY_LIMIT` in Render's Environment tab.
- **Members sharing the page's code snippet?** The widget key only works when
  embedded — and worst case, the daily cap still protects your spend. You can
  change `WIDGET_KEY` anytime (update the iframe snippet to match) to lock out
  old copies.
- **"Instagram refused the download":** Instagram sometimes wants a login for
  downloads from cloud computers. Ask Claude: "help me add a cookies.txt to my
  Render service and set COOKIES_FILE" — 10-minute fix.
- **Switching modes later:** it's one variable. Change `AI_MODE` in Render's
  Environment tab (adding `ANTHROPIC_API_KEY` if you go to `server`), save, and
  it redeploys itself. Nothing else changes — same link, same iframe snippet.
- **Only if you're on `server` mode:** peek at your Anthropic billing page now
  and then and top up the prepaid credit. Each analysis costs roughly $0.30–0.60,
  so price your membership accordingly. In `free` and `byok` modes there's
  nothing to watch.
