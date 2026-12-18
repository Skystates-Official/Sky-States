import { retrievePaidSession } from '../../../lib/checkout.js';
import { getOrderByRef } from '../../../lib/orders.js';
import { query } from '../../../db/sqlite.js';
import { invoiceDetails, generateInvoicePdf } from '../../../lib/invoice.js';

export const prerender = false;

export async function GET({ url }) {
  const sessionId = url.searchParams.get('session_id');
  const orderRefParam = url.searchParams.get('order_ref');
  if (!sessionId && !/^SS-[A-F0-9]{8}$/.test(orderRefParam || '')) return new Response('A valid payment reference is required.', { status: 400 });
  if (sessionId && !/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) return new Response('A valid payment session is required.', { status: 400 });

  try {
    const result = sessionId ? await retrievePaidSession(sessionId) : null;
    if (sessionId && (!result?.ok || result.session?.payment_status !== 'paid')) return new Response('Payment has not been confirmed.', { status: 404 });
    const orderRef = sessionId ? result.session.metadata?.orderRef || result.session.client_reference_id : orderRefParam;
    const order = await getOrderByRef(orderRef);
    const payment = sessionId
      ? await query.get('SELECT * FROM order_payments WHERE stripe_session_id = ?', [sessionId])
      : await query.get('SELECT * FROM order_payments WHERE order_ref = ? ORDER BY created_at DESC LIMIT 1', [orderRef]);
    if (!order || order.status !== 'paid' || !payment) return new Response('Invoice is not ready yet.', { status: 404 });

    const pdf = generateInvoicePdf(invoiceDetails({ order, payment, session: result?.session }));
    return new Response(pdf, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="INV-${order.order_ref}.pdf"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('Invoice download failed:', error);
    return new Response('Unable to prepare invoice. Please contact support@skystates.us.', { status: 500 });
  }
}
