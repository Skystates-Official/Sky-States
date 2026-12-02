import { verifyRazorpaySignature } from '../../../lib/razorpay.js';

export const prerender = false;

export async function POST({ request }) {
  try {
    const body = await request.json();
    const orderId = (body.razorpay_order_id || '').trim();
    const paymentId = (body.razorpay_payment_id || '').trim();
    const signature = (body.razorpay_signature || '').trim();
    const orderRef = (body.orderRef || '').trim();

    if (!orderId || !paymentId || !signature) {
      return json({ error: 'Missing Razorpay payment verification fields.' }, 400);
    }

    const isValid = verifyRazorpaySignature({ orderId, paymentId, signature });
    if (!isValid) {
      return json({ error: 'Invalid Razorpay payment signature.' }, 400);
    }

    return json({
      verified: true,
      orderRef,
      paymentId,
      orderId,
    });
  } catch (err) {
    console.error('Razorpay verify error:', err);
    return json({ error: err.message || 'Payment verification failed.' }, 500);
  }
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
