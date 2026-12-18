import crypto from 'crypto';
import { query } from '../db/sqlite.js';
import { getOrderByRef, recordOrderPayment } from './orders.js';
import { sendPaymentConfirmationEmail } from './email.js';
import { adminPaymentContext } from './payment-context.js';

export function getRazorpayConfig() {
  const keyId = (import.meta.env.RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (import.meta.env.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET || '').trim();

  if (!keyId || !keySecret) {
    throw new Error('Razorpay credentials are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env.');
  }

  return { keyId, keySecret };
}

export async function createRazorpayOrder({ amountCents, currency = 'USD', receipt, notes = {} }) {
  const { keyId, keySecret } = getRazorpayConfig();
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountCents,
      currency,
      receipt,
      notes,
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error?.description || 'Failed to create Razorpay order.');
  }

  return { keyId, order: data };
}

export function verifyRazorpaySignature({ orderId, paymentId, signature }) {
  const { keySecret } = getRazorpayConfig();
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const supplied = Buffer.from(signature || '', 'utf8');
  const calculated = Buffer.from(expected, 'utf8');
  return supplied.length === calculated.length && crypto.timingSafeEqual(calculated, supplied);
}

async function fetchRazorpayEntity(resource, id) {
  const { keyId, keySecret } = getRazorpayConfig();
  if (!/^[A-Za-z0-9_]+$/.test(id)) throw new Error('Invalid Razorpay identifier.');
  const response = await fetch(`https://api.razorpay.com/v1/${resource}/${id}`, {
    headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}` },
  });
  const entity = await response.json();
  if (!response.ok) throw new Error(entity?.error?.description || 'Unable to verify payment with Razorpay.');
  return entity;
}

export async function finalizeRazorpayPayment({ orderId, paymentId, orderRef }) {
  const [gatewayOrder, gatewayPayment] = await Promise.all([
    fetchRazorpayEntity('orders', orderId),
    fetchRazorpayEntity('payments', paymentId),
  ]);
  const order = await getOrderByRef(orderRef);
  if (!order || gatewayOrder.receipt !== orderRef || gatewayPayment.order_id !== orderId) {
    throw new Error('Payment does not match this Sky States order.');
  }
  const expectedCents = Math.round(Number(order.total_due) * 100);
  if (gatewayOrder.currency !== 'USD' || gatewayPayment.currency !== 'USD' || Number(gatewayPayment.amount) !== expectedCents) {
    throw new Error('Payment currency or amount does not match this order.');
  }
  if (gatewayPayment.status !== 'captured') {
    return { verified: false, pending: true, orderRef };
  }

  const recordId = `razorpay_${paymentId}`;
  const existing = await query.get('SELECT * FROM order_payments WHERE stripe_session_id = ?', [recordId]);
  if (!existing) {
    await recordOrderPayment(orderRef, {
      stripeSessionId: recordId,
      amount: Number(gatewayPayment.amount) / 100,
      paymentType: 'full',
      paymentMethod: `Razorpay${gatewayPayment.method ? ` (${gatewayPayment.method})` : ''}`,
    });
  }

  try {
    await sendPaymentConfirmationEmail({
      to: order.customer_email,
      customerName: order.customer_name,
      courseName: order.course_name,
      amountPaid: Number(gatewayPayment.amount) / 100,
      totalDue: Number(order.total_due),
      orderRef,
      paymentId,
      paymentMethod: `Razorpay${gatewayPayment.method ? ` (${gatewayPayment.method})` : ''}`,
      gateway: 'Razorpay',
      paidAt: gatewayPayment.created_at ? new Date(gatewayPayment.created_at * 1000) : new Date(),
      adminContext: adminPaymentContext(order, {
        gatewayReference: orderId,
        paymentStatus: gatewayPayment.status,
        billingEmail: gatewayPayment.email || '',
        billingPhone: gatewayPayment.contact || '',
        cardSummary: gatewayPayment.card?.last4
          ? `${gatewayPayment.card.network || 'Card'} ending ${gatewayPayment.card.last4}`
          : '',
      }),
    });
  } catch (error) {
    console.error('Razorpay invoice email failed:', error);
  }
  return { verified: true, orderRef, paymentId, orderId };
}

export function verifyRazorpayWebhookSignature({ rawBody, signature }) {
  const webhookSecret = (
    import.meta.env.RAZORPAY_WEBHOOK_SECRET ||
    process.env.RAZORPAY_WEBHOOK_SECRET ||
    ''
  ).trim();

  if (!webhookSecret) {
    throw new Error('RAZORPAY_WEBHOOK_SECRET is not configured in .env.');
  }

  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');

  const sigBuf = Buffer.from(signature || '', 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expBuf, sigBuf);
}
