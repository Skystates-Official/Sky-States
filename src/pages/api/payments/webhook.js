import { getStripe } from '../../../lib/stripe.js';
import { finalizeCheckoutSession } from '../../../lib/checkout.js';
import { query } from '../../../db/sqlite.js';
import { finalizeWhopPayment, verifyWhopWebhook } from '../../../lib/whop.js';

export const prerender = false;

export async function POST({ request }) {
  const stripeSignature = request.headers.get('stripe-signature');
  if (stripeSignature) {
    const secret = import.meta.env.STRIPE_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) return new Response('Stripe webhook secret is not configured.', { status: 503 });
    try {
      const stripe = getStripe();
      const event = stripe.webhooks.constructEvent(await request.text(), stripeSignature, secret);
      if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
        const session = await stripe.checkout.sessions.retrieve(event.data.object.id, { expand: ['payment_intent.payment_method'] });
        if (session.payment_status === 'paid') await finalizeCheckoutSession(session);
      }
      return new Response(JSON.stringify({ received: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } catch (error) {
      console.error('Stripe webhook failed:', error);
      return new Response('Invalid Stripe webhook or payment processing failed.', { status: 400 });
    }
  }

  // WHOP WEBHOOK HANDLER
  try {
    const rawBody = await request.text();
    const webhookSecret = process.env.WHOP_WEBHOOK_SECRET;

    // Convert Request headers to a simple dictionary
    const headers = {};
    request.headers.forEach((val, key) => {
      headers[key.toLowerCase()] = val;
    });

    const event = verifyWhopWebhook(rawBody, headers, webhookSecret);
    const eventType = event.action || event.type || '';
    const data = event.data || {};

    await logWebhookEvent(event);

    // Whop payment success events
    if (
      eventType === 'payment.succeeded' ||
      eventType === 'membership.went_valid' ||
      eventType === 'checkout.session.completed' ||
      data.status === 'paid' ||
      data.status === 'completed'
    ) {
      const metadata = data.metadata || (data.custom_fields ? Object.fromEntries(data.custom_fields.map(f => [f.key, f.value])) : {}) || {};
      let orderRef = metadata.orderRef || metadata.order_ref || metadata.orderId || '';

      const customer = data.customer || {};
      const customerEmail = customer.email || data.user?.email || data.email || metadata.customerEmail || '';
      const customerName = customer.name || data.user?.username || metadata.customerName || 'Customer';
      const amount = data.amount ? Number(data.amount) / (data.currency ? 1 : 100) : Number(metadata.totalDue || 0);
      const paymentId = data.id || event.id || '';

      // If orderRef is not provided in metadata, search for latest open order by this email
      if (!orderRef && customerEmail) {
        const openOrder = await query.get(
          `SELECT order_ref FROM orders WHERE customer_email = ? AND status != 'paid' ORDER BY created_at DESC LIMIT 1`,
          [customerEmail.trim().toLowerCase()]
        );
        if (openOrder) {
          orderRef = openOrder.order_ref;
        }
      }

      if (orderRef) {
        await finalizeWhopPayment({
          orderRef,
          paymentId,
          amount,
          email: customerEmail,
          name: customerName,
          paymentMethod: 'Whop',
          metadata,
        });
        console.log(`Whop payment confirmed for order ${orderRef}`);
      } else {
        console.warn('Whop webhook received payment but no matching orderRef could be found.');
      }
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Whop webhook handler error:', error);
    return new Response(JSON.stringify({ error: error.message || 'Webhook handler failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

async function logWebhookEvent(event) {
  try {
    await query.run(`INSERT INTO forms (form_name, data) VALUES (?, ?)`, [
      'whop_webhook_log',
      JSON.stringify({
        id: event.id || '',
        action: event.action || event.type || '',
        createdAt: new Date().toISOString(),
      }),
    ]);
  } catch (err) {
    console.warn('Unable to log webhook event:', err.message);
  }
}
