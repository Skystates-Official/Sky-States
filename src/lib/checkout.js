import { getStripe } from './stripe.js';
import { formatPaymentMethod } from './stripe-checkout.js';
import { generateOrderRef, createOrder, recordOrderPayment, getOrderByRef } from './orders.js';
import { sendPaymentConfirmationEmail, sendFreeEnrollmentEmail } from './email.js';
import { query } from '../db/sqlite.js';
import { stripeAdminContext } from './payment-context.js';
export { finalizeWhopPayment } from './whop.js';

export async function finalizeCheckoutSession(session) {
  const metadata = session.metadata || {};
  const amountPaid = (session.amount_total || 0) / 100;
  const email = session.customer_email || metadata.customerEmail || '';
  const name = metadata.customerName || 'Customer';
  const courseName = metadata.courseName || 'Sky States Program';
  let orderRef = metadata.orderRef;

  const sessionId = session.id || orderRef;
  const existingPayment = await query.get(
    'SELECT * FROM order_payments WHERE stripe_session_id = ?',
    [sessionId]
  );
  if (existingPayment) {
    const order = await getOrderByRef(existingPayment.order_ref);
    let emailResult = { sent: false, skipped: true, reason: 'already_processed' };
    if (order?.customer_email) {
      try {
        emailResult = await sendPaymentConfirmationEmail({
          to: order.customer_email,
          customerName: order.customer_name,
          courseName: order.course_name,
          amountPaid: Number(existingPayment.amount),
          totalDue: Number(order.total_due),
          orderRef: order.order_ref,
          paymentId: session.payment_intent?.id || session.id,
          paymentMethod: existingPayment.payment_method || 'Stripe',
          gateway: 'Stripe',
          paidAt: session.created ? new Date(session.created * 1000) : new Date(),
          adminContext: stripeAdminContext(order, session),
        });
      } catch (err) {
        console.error('Payment confirmation email retry failed:', err);
      }
    }
    return {
      order: order
        ? {
            ...order,
            balance_due: Math.max(0, Number(order.total_due) - Number(order.amount_paid)),
          }
        : null,
      orderRef: existingPayment.order_ref,
      emailResult,
    };
  }

  if (!orderRef) {
    orderRef = generateOrderRef();
  }

  let order = await getOrderByRef(orderRef);
  if (!order) {
    await createOrder({
      orderRef,
      email,
      name,
      courseName,
      totalDue: Number(metadata.totalDue || amountPaid),
      checkoutMode: metadata.checkoutMode || 'registration',
      tier: metadata.tier || 'normal',
      couponCode: metadata.couponCode || '',
    });
  }

  const updatedOrder = await recordOrderPayment(orderRef, {
    stripeSessionId: sessionId,
    amount: amountPaid,
    paymentType: 'full',
    paymentMethod: formatPaymentMethod(session.payment_intent?.payment_method?.type || session.payment_method_types?.[0]),
  });

  let emailResult = { sent: false };
  try {
    emailResult = await sendPaymentConfirmationEmail({
      to: email,
      customerName: name,
      courseName,
      amountPaid,
      totalDue: updatedOrder.total_due,
      orderRef,
      paymentId: session.payment_intent?.id || session.id,
      paymentMethod: formatPaymentMethod(session.payment_intent?.payment_method?.type || session.payment_method_types?.[0]),
      gateway: 'Stripe',
      paidAt: session.created ? new Date(session.created * 1000) : new Date(),
      adminContext: stripeAdminContext(updatedOrder, session),
    });
  } catch (err) {
    console.error('Payment confirmation email failed:', err);
  }

  return { order: updatedOrder, orderRef, emailResult };
}

export async function finalizeFreeCheckout({ email, name, courseName, mode, tier }) {
  const orderRef = generateOrderRef();
  await createOrder({
    orderRef,
    email,
    name,
    courseName,
    totalDue: 0,
    checkoutMode: mode,
    tier,
  });

  await query.run(
    `UPDATE orders SET amount_paid = 0, status = 'paid' WHERE order_ref = ?`,
    [orderRef]
  );

  const emailResult = await sendFreeEnrollmentEmail({ to: email, customerName: name, courseName, orderRef });
  return { orderRef, emailResult };
}

export async function retrievePaidSession(sessionId) {
  if (typeof sessionId === 'string' && /^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) {
    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['payment_intent.payment_method'],
    });
    if (session.payment_status !== 'paid') {
      return { ok: false, session: null, error: 'Your payment is still processing. Please check again shortly.' };
    }
    const result = await finalizeCheckoutSession(session);
    return { ok: true, session, ...result };
  }

  // Check local database for payment or order associated with this reference
  const payment = await query.get(
    'SELECT * FROM order_payments WHERE stripe_session_id = ? OR order_ref = ?',
    [sessionId, sessionId]
  );

  if (payment) {
    const order = await getOrderByRef(payment.order_ref);
    return {
      ok: true,
      session: {
        id: sessionId,
        payment_status: 'paid',
        amount_total: Math.round(Number(payment.amount) * 100),
        customer_email: order ? order.customer_email : '',
        metadata: {
          orderRef: payment.order_ref,
          customerName: order ? order.customer_name : '',
          courseName: order ? order.course_name : '',
        },
      },
    };
  }

  const order = await getOrderByRef(sessionId);
  if (order) {
    return {
      ok: true,
      session: {
        id: sessionId,
        payment_status: order.status === 'paid' ? 'paid' : 'unpaid',
        amount_total: Math.round(Number(order.total_due) * 100),
        customer_email: order.customer_email,
        metadata: {
          orderRef: order.order_ref,
          customerName: order.customer_name,
          courseName: order.course_name,
        },
      },
    };
  }

  return { ok: false, session: null, error: 'Payment record not found.' };
}
