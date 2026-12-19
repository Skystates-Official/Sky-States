import { sendRefundRequestEmail } from "../../lib/email.js";

export const prerender = false;

const WINDOW_SIZE_MS = 15 * 60 * 1000;
const MAX_REQUESTS = 3;
const rateLimitStore = new Map();

function isRateLimited(key) {
  const now = Date.now();
  const windowStart = now - WINDOW_SIZE_MS;
  const timestamps = (rateLimitStore.get(key) || []).filter((t) => t > windowStart);

  if (timestamps.length >= MAX_REQUESTS) {
    rateLimitStore.set(key, timestamps);
    return true;
  }

  timestamps.push(now);
  rateLimitStore.set(key, timestamps);
  return false;
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function POST({ request, clientAddress }) {
  try {
    const body = await request.json();

    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const phone = String(body.phone || "").trim();
    const enrolled = String(body.enrolled || "").trim();
    const transactionId = String(body.transaction_id || "").trim();
    const amount = Number(body.amount);
    const reason = String(body.reason || "").trim();
    const details = String(body.details || "").trim().slice(0, 2000);
    const policyAccepted = Boolean(body.policyAccepted);

    if (!name || name.length < 2) {
      return json({ error: "Please enter your full name." }, 400);
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: "Please enter a valid registered email address." }, 400);
    }
    if (!phone || phone.length < 6) {
      return json({ error: "Please enter a valid phone number." }, 400);
    }
    if (!enrolled || !/^\d{4}-\d{2}-\d{2}$/.test(enrolled)) {
      return json({ error: "Please select a valid enrollment date." }, 400);
    }
    if (!transactionId) {
      return json({ error: "Please enter your payment or transaction ID." }, 400);
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return json({ error: "Please enter a valid amount paid." }, 400);
    }
    if (!reason) {
      return json({ error: "Please choose a reason for your refund request." }, 400);
    }
    if (!policyAccepted) {
      return json({ error: "Please confirm that you have read the refund policy." }, 400);
    }

    // Server-side 14-day window validation
    const enrolledDate = new Date(`${enrolled}T00:00:00Z`);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const diffDays = Math.round((today.getTime() - enrolledDate.getTime()) / 86400000);

    if (diffDays < 0) {
      return json({ error: "Enrollment date cannot be in the future." }, 400);
    }
    if (diffDays > 14) {
      return json(
        {
          error:
            "The 14-day refund period has ended for this enrollment date. Contact support if you think this is wrong.",
        },
        400,
      );
    }

    const rateKey = `${clientAddress || "unknown"}:${email}`;
    if (isRateLimited(rateKey)) {
      return json(
        { error: "Too many refund requests. Please wait a few minutes and try again." },
        429,
      );
    }

    const result = await sendRefundRequestEmail({
      name,
      email,
      phone,
      enrolled,
      transactionId,
      amount,
      reason,
      details,
    });

    if (!result?.sent) {
      return json(
        { error: "Email service is not configured. Please contact support@skystates.us." },
        500,
      );
    }

    return json({
      ok: true,
      message: "Refund request sent. We will reply to your registered email within 3 business days.",
    });
  } catch (err) {
    console.error("Refund request error:", err);
    return json({ error: "Unable to submit refund request. Please try again." }, 500);
  }
}
