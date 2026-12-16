import { getStripe } from '../../../lib/stripe.js';
import { buildCheckoutSessionParams } from '../../../lib/stripe-checkout.js';
import { calculateCheckoutTotal } from '../../../lib/pricing.js';
import { generateOrderRef, createOrder } from '../../../lib/orders.js';
import { sendCheckoutInitiatedEmail } from '../../../lib/email.js';

export const prerender = false;

const SITE_URL = (import.meta.env.SITE_URL || process.env.SITE_URL || 'https://skystates.us').replace(/\/+$/, '');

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
    const chargeAmount = totalDue;
    const amountCents = Math.round(chargeAmount * 100);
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

    let baseSiteUrl = SITE_URL;
    try {
      const requestOrigin = new URL(request.url).origin;
      if (requestOrigin && requestOrigin !== 'null') {
        baseSiteUrl = requestOrigin.replace(/\/+$/, '');
      }
    } catch (_) {}

    const stripe = getStripe();
    const tierLabel = (pricing.selectedTier || body.tier) === '1on1' ? 'Personalised Classes' : 'Batch Classes';
    const modeLabel = (pricing.checkoutMode || body.mode) === 'full' ? 'Full Program' : 'Intro Session';

    const cancelParams = new URLSearchParams({
      course: courseName,
      type: pricing.selectedTier || body.tier || 'normal',
      mode: pricing.checkoutMode || body.mode || 'registration',
      canceled: '1',
    });

    const session = await stripe.checkout.sessions.create(
      buildCheckoutSessionParams({
        email,
        name,
        courseLabel: courseName,
        paymentLabel: modeLabel,
        tierLabel,
        couponCode: pricing.couponCode || body.couponCode || '',
        amountCents,
        orderRef,
        totalDue,
        chargeAmount,
        paymentStyle: 'full',
        checkoutMode: pricing.checkoutMode || body.mode || 'registration',
        tier: pricing.selectedTier || body.tier || 'normal',
        successUrl: `${baseSiteUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${baseSiteUrl}/checkout?${cancelParams.toString()}`,
      }),
    );

    sendCheckoutInitiatedEmail({
      name,
      email,
      courseName,
      amount: totalDue,
      gateway: 'Stripe',
      orderRef,
      tier: pricing.selectedTier || body.tier,
      mode: pricing.checkoutMode || body.mode,
    }).catch((err) => console.warn('Checkout initiated email failed:', err.message));

    return json({
      url: session.url,
      sessionId: session.id,
      amount: chargeAmount,
      totalDue,
      orderRef,
    });
  } catch (err) {
    console.error('Stripe create-session error:', err);
    return json({ error: err.message || 'Unable to start Stripe checkout.' }, 500);
  }
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
