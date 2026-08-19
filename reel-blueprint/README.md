# 🎞️ Reel Blueprint

Paste a viral video link (Instagram reel, TikTok, YouTube Short…), describe your brand, and get back:

1. **A deep structural breakdown** of the video — hook mechanics, beat-by-beat timeline, pacing, on-screen text strategy, emotional arc, retention devices, CTA, and the underlying narrative **framework** abstracted into a reusable template.
2. **10 story concepts** that follow that exact framework and structure — but molded entirely to *your* brand, audience, goals, and offer. The skeleton is transplanted, never the skin.

This automates the manual workflow of "download the video with a snapinsta-type site → hand it to Claude → ask for a structural analysis → ask for brand-fit concepts" into a single paste-a-link tool.

**It's a sellable product out of the box:** visitors get a configurable free trial, then buy credit packs through Stripe Checkout (default $19 → 10 analyses) and redeem them with an access code. Credits live in SQLite, failed jobs auto-refund, and the owner has an unlimited admin code. **Non-technical? Read [`OWNER-GUIDE.md`](OWNER-GUIDE.md)** — it walks through going live on Railway click by click.

## Three ways to run the AI

Set `AI_MODE` to decide who pays for the model:

| Mode | What happens | Host's AI cost |
|---|---|---|
| `free` | No model call. The server returns a **prompt pack** — a zip of timestamped frames plus a ready-to-paste prompt the user runs in their own Claude/ChatGPT/Gemini chat. | **$0** |
| `byok` | Full on-site experience using the **user's own key** (Anthropic or Google; Gemini has a free tier). Keys are used per request and never stored or logged. | **$0** |
| `server` | Full on-site experience on the host's own Anthropic key — the most seamless version. | ~$0.30–0.60 per run |

## How it works

```
video link ──► yt-dlp downloads the video (same engine behind most link-downloader sites)
          ──► ffmpeg extracts ~8–20 evenly spaced, timestamped frames (+ audio)
          ──► (optional) Whisper transcribes the speech
          ──► Claude deep-analyzes structure from frames + transcript  → JSON breakdown
          ──► Claude molds the framework to your brand brief           → 10 concepts
```

Everything runs server-side; downloaded videos are deleted as soon as the job finishes.

## Run it

### With Docker (recommended — ffmpeg and yt-dlp are baked in)

```bash
cd reel-blueprint
cp .env.example .env       # put your ANTHROPIC_API_KEY in it
docker build -t reel-blueprint .
docker run --rm -p 8080:8080 --env-file .env reel-blueprint
```

Open http://localhost:8080.

### Deploy to the cloud

Any host that builds a Dockerfile works — Railway, Render, Fly.io, etc.:

- **Railway / Render**: point it at this directory, it detects the Dockerfile; set `ANTHROPIC_API_KEY` in the service's environment variables.
- **Fly.io**: `fly launch` in this directory, then `fly secrets set ANTHROPIC_API_KEY=...`.

> Note: it needs a real server runtime (Docker). It won't run on static/serverless-only hosts like Vercel or Netlify because of yt-dlp + ffmpeg.

### Without Docker

Install `ffmpeg` and `yt-dlp` yourself, then:

```bash
cd reel-blueprint
npm install
ANTHROPIC_API_KEY=sk-ant-... npm start
```

## Configuration

| Variable | Required | Default | What it does |
|---|---|---|---|
| `AI_MODE` | — | auto | `free` (prompt pack, $0 to host), `byok` (user's own key), `server` (owner's key) |
| `ANTHROPIC_API_KEY` | for `server` | — | Powers analysis + concept generation |
| `GOOGLE_MODEL` | — | `gemini-2.5-flash` | Gemini model used in `byok` mode (flash has a free tier) |
| `STRIPE_SECRET_KEY` | to sell | unset | Enables Stripe Checkout; without it the buy button is hidden |
| `PACK_CREDITS` | — | `10` | Analyses per purchased pack |
| `PACK_PRICE_USD` | — | `19` | Price of one pack |
| `FREE_ANALYSES` | — | `1` | Free trials per visitor (0 disables) |
| `ADMIN_CODE` | — | unset | Owner's unlimited access code |
| `DATA_DIR` | — | `./data` | Where the credits SQLite DB lives (mount a volume here) |
| `OPENAI_API_KEY` | — | unset | Enables Whisper speech transcription (better analysis of talking videos) |
| `CLAUDE_MODEL` | — | `claude-opus-5` | Model used for both calls |
| `CLAUDE_EFFORT` | — | `high` | `low`–`max`; raise for deeper analysis, lower for cost |
| `COOKIES_FILE` | — | unset | Netscape cookies.txt for gated/rate-limited Instagram posts |
| `MAX_DURATION_S` | — | `600` | Reject videos longer than this |
| `MAX_FILESIZE` | — | `300m` | Download size cap |
| `MAX_CONCURRENT_JOBS` | — | `2` | Parallel analyses allowed |
| `PORT` | — | `8080` | HTTP port |

## Notes & limits

- **Instagram downloads**: public reels usually download anonymously. If Instagram asks for a login (private posts, heavy rate-limiting on datacenter IPs), export a `cookies.txt` from a logged-in browser session (any "cookies.txt" browser extension) and set `COOKIES_FILE`.
- **No transcript?** Without `OPENAI_API_KEY` the analysis is purely visual — Claude still reads on-screen text from the frames, which covers most text-overlay-driven reels. Talking-head videos analyze noticeably better with transcription on.
- **Costs**: each run makes two Claude calls (one vision-heavy). With ~15 frames it's typically a few cents per analysis on Opus.
- Only analyze content you're allowed to download under the platform's terms and your local law. This tool is for studying structure, not re-posting other people's content.
