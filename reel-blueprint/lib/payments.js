// Stripe payments: one product — a pack of analysis credits. The buyer pays
// via Stripe Checkout, lands back on /claim, and the server (after verifying
// the payment with Stripe) hands them a credit code. Claiming is idempotent:
// the same checkout session always returns the same code.

import Stripe from "stripe";
import { createCode, findCodeByStripeSession } from "./db.js";

const PACK_CREDITS = Math.max(1, Number(process.env.PACK_CREDITS || 10));
const PACK_PRICE_USD = Math.max(1, Number(process.env.PACK_PRICE_USD || 19));

let stripe = null;
function getStripe() {
  if (!stripe) stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripe;
}

export function paymentsEnabled() {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export function packInfo() {
  return { credits: PACK_CREDITS, priceUsd: PACK_PRICE_USD };
}

export async function createCheckoutSession(origin) {
  const session = await getStripe().checkout.sessions.create({
    mode: "payment",
    line_items: [
      {
        price_data: {
          currency: "usd",
          unit_amount: Math.round(PACK_PRICE_USD * 100),
          product_data: {
            name: `Reel Blueprint — ${PACK_CREDITS} video analyses`,
            description:
              "Each credit = one full video breakdown + 10 story concepts for your brand.",
          },
        },
        quantity: 1,
      },
    ],
    success_url: `${origin}/claim?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/`,
  });
  return session.url;
}

export async function claimCheckoutSession(sessionId) {
  // Already claimed? Return the same code (safe to refresh the page).
  const existing = findCodeByStripeSession(sessionId);
  if (existing) return existing;

  const session = await getStripe().checkout.sessions.retrieve(sessionId);
  if (session.payment_status !== "paid") {
    throw new Error("This payment hasn't completed. If you were charged, contact support with your receipt.");
  }
  return createCode(PACK_CREDITS, sessionId);
}
