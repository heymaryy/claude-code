// SQLite persistence for the paid product: credit codes bought through Stripe
// and the per-visitor free-trial ledger. The DB file lives in DATA_DIR so it
// survives restarts (mount a volume there when hosting).

import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR || path.resolve("data");
mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, "reel-blueprint.db"));
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS codes (
    code TEXT PRIMARY KEY,
    credits INTEGER NOT NULL,
    total_credits INTEGER NOT NULL,
    stripe_session_id TEXT UNIQUE,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS free_usage (
    visitor_key TEXT PRIMARY KEY,
    used INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS daily_usage (
    day TEXT PRIMARY KEY,
    used INTEGER NOT NULL DEFAULT 0
  );
`);

// Codes look like RB-7K3M-PX9Q — easy to read out loud, no confusing chars.
function newCodeString() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const raw = randomBytes(8);
  let s = "";
  for (let i = 0; i < 8; i++) s += alphabet[raw[i] % alphabet.length];
  return `RB-${s.slice(0, 4)}-${s.slice(4)}`;
}

export function createCode(credits, stripeSessionId = null) {
  const stmt = db.prepare(
    "INSERT INTO codes (code, credits, total_credits, stripe_session_id, created_at) VALUES (?, ?, ?, ?, ?)"
  );
  // Retry on the (astronomically unlikely) code collision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCodeString();
    try {
      stmt.run(code, credits, credits, stripeSessionId, Date.now());
      return { code, credits };
    } catch (err) {
      if (String(err.message).includes("codes.code")) continue;
      throw err;
    }
  }
  throw new Error("Could not generate a unique code.");
}

export function findCodeByStripeSession(sessionId) {
  return db
    .prepare("SELECT code, credits FROM codes WHERE stripe_session_id = ?")
    .get(sessionId) ?? null;
}

export function getCode(code) {
  return db
    .prepare("SELECT code, credits, total_credits FROM codes WHERE code = ?")
    .get(String(code || "").trim().toUpperCase()) ?? null;
}

// Atomically spend one credit. Returns true if a credit was available.
export function spendCredit(code) {
  const res = db
    .prepare("UPDATE codes SET credits = credits - 1 WHERE code = ? AND credits > 0")
    .run(String(code || "").trim().toUpperCase());
  return res.changes === 1;
}

export function refundCredit(code) {
  db.prepare(
    "UPDATE codes SET credits = MIN(credits + 1, total_credits) WHERE code = ?"
  ).run(String(code || "").trim().toUpperCase());
}

export function freeUsed(visitorKey) {
  const row = db.prepare("SELECT used FROM free_usage WHERE visitor_key = ?").get(visitorKey);
  return row?.used ?? 0;
}

export function recordFreeUse(visitorKey) {
  db.prepare(`
    INSERT INTO free_usage (visitor_key, used, updated_at) VALUES (?, 1, ?)
    ON CONFLICT(visitor_key) DO UPDATE SET used = used + 1, updated_at = excluded.updated_at
  `).run(visitorKey, Date.now());
}

// Global per-day usage — a hard safety cap on the owner's AI spend.
function today() {
  return new Date().toISOString().slice(0, 10);
}

export function dailyUsed() {
  const row = db.prepare("SELECT used FROM daily_usage WHERE day = ?").get(today());
  return row?.used ?? 0;
}

export function recordDailyUse() {
  db.prepare(`
    INSERT INTO daily_usage (day, used) VALUES (?, 1)
    ON CONFLICT(day) DO UPDATE SET used = used + 1
  `).run(today());
}

export function refundDailyUse() {
  db.prepare("UPDATE daily_usage SET used = MAX(used - 1, 0) WHERE day = ?").run(today());
}

export function refundFreeUse(visitorKey) {
  db.prepare(
    "UPDATE free_usage SET used = MAX(used - 1, 0), updated_at = ? WHERE visitor_key = ?"
  ).run(Date.now(), visitorKey);
}
