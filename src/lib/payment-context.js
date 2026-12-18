import { isIP } from 'node:net';

function validIp(value) {
  const candidate = String(value || '').trim();
  return isIP(candidate) ? candidate : '';
}

// Forwarded headers can be supplied by a proxy or by a client. Keep them
// separate from Astro's connection address so the admin can see their source.
export function checkoutRequestContext({ request, clientAddress }) {
  const forwarded = [
    request.headers.get('cf-connecting-ip'),
    request.headers.get('x-real-ip'),
    request.headers.get('x-forwarded-for')?.split(',')[0],
  ].map(validIp).find(Boolean) || '';
  return {
    checkoutIp: validIp(clientAddress),
    checkoutForwardedIp: forwarded,
    checkoutUserAgent: String(request.headers.get('user-agent') || '').replace(/[\r\n]/g, ' ').slice(0, 512),
  };
}

export function adminPaymentContext(order, details = {}) {
  return {
    checkoutIp: order?.checkout_ip || '',
    checkoutForwardedIp: order?.checkout_forwarded_ip || '',
    checkoutUserAgent: order?.checkout_user_agent || '',
    checkoutMode: order?.checkout_mode || '',
    tier: order?.tier || '',
    couponCode: order?.coupon_code || '',
    orderCreatedAt: order?.created_at || '',
    ...details,
  };
}

export function formatPostalAddress(address) {
  if (!address) return '';
  return [
    address.line1,
    address.line2,
    address.city,
    address.state,
    address.postal_code || address.zip,
    address.country,
  ].filter(Boolean).join(', ');
}

export function stripeAdminContext(order, session) {
  const method = typeof session.payment_intent?.payment_method === 'object'
    ? session.payment_intent.payment_method
    : null;
  const billing = method?.billing_details || {};
  const customer = session.customer_details || {};
  const card = method?.card || {};
  return adminPaymentContext(order, {
    gatewayReference: session.id,
    paymentStatus: session.payment_status || '',
    billingName: customer.name || billing.name || '',
    billingEmail: customer.email || billing.email || '',
    billingPhone: customer.phone || billing.phone || '',
    billingAddress: formatPostalAddress(customer.address || billing.address),
    cardSummary: card.last4 ? `${card.brand || 'Card'} ending ${card.last4}${card.country ? ` (${card.country})` : ''}` : '',
  });
}
