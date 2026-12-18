import { verifyRazorpayWebhookSignature, finalizeRazorpayPayment } from '../../../lib/razorpay.js';

export const prerender = false;

export async function POST({ request }) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('x-razorpay-signature') || '';

    if (!signature) {
      return json({ error: 'Missing x-razorpay-signature header.' }, 400);
    }

    const isValid = verifyRazorpayWebhookSignature({ rawBody, signature });
    if (!isValid) {
      return json({ error: 'Invalid webhook signature.' }, 401);
    }

    const event = JSON.parse(rawBody);
    const eventType = event?.event || '';
    const paymentEntity = event?.payload?.payment?.entity || null;
    const orderEntity = event?.payload?.order?.entity || null;

    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      const orderRef =
        paymentEntity?.notes?.orderRef ||
        orderEntity?.receipt ||
        orderEntity?.notes?.orderRef ||
        '';
      const paymentId = paymentEntity?.id || '';
      const orderId = paymentEntity?.order_id || orderEntity?.id || '';
      if (orderRef && orderId && paymentId) {
        await finalizeRazorpayPayment({ orderId, paymentId, orderRef });
      }
    } else if (eventType === 'payment.failed') {
      const orderRef = paymentEntity?.notes?.orderRef || '';
      const paymentId = paymentEntity?.id || '';
      console.warn(`Razorpay webhook [payment.failed]:`, { orderRef, paymentId });
    }

    return json({ received: true, event: eventType });
  } catch (err) {
    console.error('Razorpay webhook error:', err);
    return json({ error: err.message || 'Webhook processing failed.' }, 500);
  }
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
