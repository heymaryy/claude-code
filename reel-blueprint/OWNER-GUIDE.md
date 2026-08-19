# 🚀 Owner's Guide — put Reel Blueprint online and get paid

No coding needed. Just clicking and copy-pasting. Takes about 45 minutes.

**What you'll have at the end:** a public website with your own link. Visitors get 1 free analysis, then pay you (default: **$19 for 10 analyses**) through Stripe. The money goes to your bank.

**What it costs you:** ~$5/month for hosting + roughly $0.30–0.60 of AI cost per analysis someone runs. So a $19 pack costs you at most ~$6 to serve — the rest is yours.

---

## Step 1 — Get the AI key (the website's brain)

1. Go to **console.anthropic.com** and sign up (this is different from your normal Claude app account).
2. Click **Billing** and add some credit (start with $10–20).
3. Click **API Keys → Create Key**. Copy the key — it looks like `sk-ant-...`
4. Paste it somewhere safe (Notes app). You'll need it in Step 4.

## Step 2 — Get the cash register (Stripe)

1. Go to **stripe.com** and sign up.
2. Stripe will ask about your business and your bank account — that's how your money reaches you. Fill it in (you can start in "test mode" before this is done).
3. Go to **Developers → API keys** and copy the **Secret key** (`sk_live_...`).
   - Tip: there's also a **test** secret key (`sk_test_...`). Use that one first to practice — in test mode, the card number `4242 4242 4242 4242` (any date, any CVC) "buys" without real money.

## Step 3 — Get the computer that runs your site (Railway)

1. Go to **railway.com** and click **Login → Login with GitHub**. Use the same GitHub account where this code lives (`heymaryy`).
2. Click **New Project → Deploy from GitHub repo** and pick **`heymaryy/claude-code`**.
3. Click the service it created, then open **Settings** and set:
   - **Branch**: `claude/video-analysis-story-concepts-8yx6s8`
   - **Root Directory**: `reel-blueprint`
4. Still in the service, right-click (or use the ⋮ menu) → **Attach Volume**, and set the mount path to **`/app/data`**. ← This is the little hard drive that remembers your customers' credits. Don't skip it.

## Step 4 — Tell the site your secrets

In Railway, open the **Variables** tab of your service and add these (name on the left, value on the right):

| Name | Value |
|---|---|
| `ANTHROPIC_API_KEY` | your `sk-ant-...` key from Step 1 |
| `STRIPE_SECRET_KEY` | your Stripe secret key from Step 2 (start with the `sk_test_` one) |
| `PACK_CREDITS` | `10` (how many analyses one purchase gives) |
| `PACK_PRICE_USD` | `19` (what one purchase costs) |
| `FREE_ANALYSES` | `1` (free tries per new visitor; `0` = none) |
| `ADMIN_CODE` | any secret phrase you invent, e.g. `mary-unlimited-2026` |

Railway redeploys automatically after you save.

## Step 5 — Get your link and test it

1. In the service's **Settings → Networking**, click **Generate Domain**. That's your public website link! 🎉
2. Open the link. Paste a public Instagram reel + a test brand → run your free analysis.
3. Click **Buy credits** → pay with the test card `4242 4242 4242 4242` → you should land on a page showing an access code like `RB-7K3M-PX9Q` → run more analyses with it.
4. Working? Go back to **Variables**, swap `STRIPE_SECRET_KEY` to your **live** key (`sk_live_...`), and you're officially in business.

---

## Your owner superpowers

- **Analyze for free forever:** on your site, click **"I have a code"** and enter your `ADMIN_CODE`. Unlimited, never charged.
- **Change the price:** edit `PACK_PRICE_USD` / `PACK_CREDITS` in Railway Variables. Takes effect immediately.
- **See your sales:** everything is in your Stripe dashboard (payments, refunds, payouts to your bank).
- **A customer lost their code?** Ask for their Stripe receipt email, find the payment in your Stripe dashboard, open it and copy its **Checkout session ID** (starts with `cs_`), then visit `your-site-link/claim?session_id=cs_...` — it shows the same code again.

## If something goes wrong

- **"Instagram refused the download"** — Instagram sometimes demands a login for downloads from cloud servers. Fix: install a "cookies.txt" browser extension, log in to Instagram in your browser, export cookies.txt, and give it to the server (ask Claude: "help me add a cookies file to my Railway volume and set COOKIES_FILE"). 
- **Anything else** — open Claude, paste the error message and this guide, and say "this is my Reel Blueprint site on Railway, help me fix it."

## The small print (worth knowing)

- Downloading videos from platforms can be against their terms of service, and some source videos are copyrighted. Your product analyzes *structure* (which is the defensible use) — but you're the business owner, so keep the "only analyze content you're allowed to" note on the site, and consider adding your own terms page as you grow.
- Watch your Anthropic billing page the first weeks. If usage grows, add credit (or set `CLAUDE_MODEL=claude-sonnet-5` in Variables for a cheaper, still-strong brain).
