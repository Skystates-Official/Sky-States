import { calculateCheckoutTotal } from '../../../lib/pricing.js';
import { generateOrderRef, createOrder } from '../../../lib/orders.js';
import { createRazorpayOrder } from '../../../lib/razorpay.js';
import { sendCheckoutInitiatedEmail } from '../../../lib/email.js';

export const prerender = false;

export async function POST({ request }) {
  try {
    const body = await request.json();
    const email = (body.email || '').trim().toLowerCase();
    const name = (body.name || '').trim();
    const courseName = (body.courseName || 'Sky States Program').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: 'A valid email address is required.' }, 400);
    }

    const orderRef = generateOrderRef();

    const pricing = await calculateCheckoutTotal({
      mode: body.mode,
      tier: body.tier,
      couponCode: body.couponCode,
      courseName,
    });

    if (pricing.total === 0) {
      return json({
        freeCheckout: true,
        amount: 0,
        orderRef,
        message: 'No payment required for this order.',
      });
    }

    const totalDue = pricing.total;
    const amountCents = Math.round(totalDue * 100);
    if (amountCents < 50) {
      return json({ error: 'Payment amount must be at least $0.50.' }, 400);
    }

    await createOrder({
      orderRef,
      email,
      name,
      courseName,
      totalDue,
      checkoutMode: pricing.checkoutMode || body.mode || 'registration',
      tier: pricing.selectedTier || body.tier || 'normal',
      couponCode: pricing.couponCode || body.couponCode || '',
    });

    const { keyId, order } = await createRazorpayOrder({
      amountCents,
      currency: 'USD',
      receipt: orderRef,
      notes: {
        orderRef,
        email,
        name,
        courseName,
      },
    });

    sendCheckoutInitiatedEmail({
      name,
      email,
      courseName,
      amount: totalDue,
      gateway: 'Razorpay',
      orderRef,
      tier: pricing.selectedTier || body.tier,
      mode: pricing.checkoutMode || body.mode,
    }).catch((err) => console.warn('Checkout initiated email failed:', err.message));

    return json({
      keyId,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      orderRef,
      courseName,
    });
  } catch (err) {
    console.error('Razorpay create-order error:', err);
    return json({ error: err.message || 'Unable to initialize Razorpay checkout.' }, 500);
  }
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
