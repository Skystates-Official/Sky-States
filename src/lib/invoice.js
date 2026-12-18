// A self-contained, one-page PDF receipt. No remote assets or PDF service are needed.
import fs from 'node:fs';
import path from 'node:path';

const imageFiles = {
  sky: ['sky-states.jpg', 720, 192],
  stripe: ['stripe.jpg', 450, 102],
  whop: ['whop.jpg', 450, 99],
  razorpay: ['razorpay.jpg', 450, 95],
};
const imageCache = new Map();

export function invoiceAssetPath(fileName) {
  const publicPath = path.join(process.cwd(), 'public', 'assets', 'invoice', fileName);
  if (fs.existsSync(publicPath)) return publicPath;
  return path.join(process.cwd(), 'dist', 'client', 'assets', 'invoice', fileName);
}

function invoiceImage(key) {
  if (!imageCache.has(key)) {
    const [file, width, height] = imageFiles[key];
    imageCache.set(key, { data: fs.readFileSync(invoiceAssetPath(file)), width, height });
  }
  return imageCache.get(key);
}

export function paymentGateway(value) {
  const method = String(value || '').toLowerCase();
  if (method.includes('whop')) return 'Whop';
  if (method.includes('razorpay')) return 'Razorpay';
  return 'Stripe';
}
const money = (value) => `$${Number(value || 0).toFixed(2)} USD`;
const clean = (value) => String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[^\x20-\x7e]/g, '-').slice(0, 95);
const pdfText = (value) => clean(value).replace(/[\\()]/g, '\\$&');

export function invoiceDetails({ order, payment, session }) {
  const paidAt = session?.created ? new Date(session.created * 1000) : new Date(payment?.created_at || order?.updated_at || Date.now());
  const paymentId = typeof session?.payment_intent === 'object'
    ? session.payment_intent?.id
    : session?.payment_intent || payment?.stripe_session_id || '';
  return {
    invoiceNumber: `INV-${order.order_ref}`,
    orderRef: order.order_ref,
    customerName: order.customer_name || 'Customer',
    customerEmail: order.customer_email || '',
    courseName: order.course_name || 'Sky States Program',
    tier: order.tier === '1on1' ? 'Personalised Classes' : 'Batch Classes',
    checkoutMode: order.checkout_mode === 'full' ? 'Full Program' : 'Intro Session',
    couponCode: order.coupon_code || '',
    amountPaid: Number(payment?.amount ?? (session?.amount_total || 0) / 100),
    totalDue: Number(order.total_due),
    balanceDue: Math.max(0, Number(order.total_due) - Number(order.amount_paid)),
    paymentMethod: payment?.payment_method || 'Stripe',
    gateway: session ? 'Stripe' : paymentGateway(payment?.payment_method),
    paymentId,
    paidAt: Number.isNaN(paidAt.getTime()) ? new Date() : paidAt,
  };
}

export function generateInvoicePdf(invoice, { adminFields = [] } = {}) {
  const date = invoice.paidAt.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const lines = [];
  const gateway = paymentGateway(invoice.gateway || invoice.paymentMethod);
  const gatewayImageKey = gateway.toLowerCase();
  const text = (x, y, value, size = 11, color = '0.08 0.15 0.25') => {
    lines.push(`${color} rg BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${pdfText(value)}) Tj ET`);
  };
  lines.push('q 215 0 0 57 42 733 cm /SkyLogo Do Q');
  lines.push('0.02 0.43 0.67 rg 42 724 528 3 re f');
  text(468, 758, 'PAID INVOICE', 11, '0.02 0.43 0.67');
  // Very light brand watermark behind the receipt content.
  text(93, 425, 'SKY STATES', 70, '0.92 0.96 0.98');
  text(42, 710, 'Sky States LLC', 12);
  text(42, 693, '1316 Wall St, Suite 2C, Everett, WA 98201, USA', 9, '0.38 0.45 0.53');
  text(42, 679, 'support@skystates.us  |  (888) 810-2434', 9, '0.38 0.45 0.53');
  text(42, 642, 'BILL TO', 9, '0.02 0.43 0.67');
  text(42, 621, invoice.customerName, 12);
  text(42, 603, invoice.customerEmail, 10);
  text(346, 642, 'INVOICE DETAILS', 9, '0.02 0.43 0.67');
  text(346, 621, `Invoice: ${invoice.invoiceNumber}`, 10);
  text(346, 603, `Paid on: ${date}`, 10);
  text(346, 585, `Order: ${invoice.orderRef}`, 10);
  lines.push('0.82 0.87 0.91 RG 42 557 m 570 557 l S');
  text(42, 531, 'PROGRAM / DESCRIPTION', 9, '0.38 0.45 0.53');
  text(443, 531, 'AMOUNT', 9, '0.38 0.45 0.53');
  text(42, 503, invoice.courseName, 12);
  const programDetails = [invoice.checkoutMode, invoice.tier].filter(Boolean).join(' - ');
  if (programDetails) text(42, 485, programDetails, 9, '0.38 0.45 0.53');
  text(443, 503, money(invoice.amountPaid), 11);
  if (invoice.couponCode) text(42, 466, `Coupon: ${invoice.couponCode}`, 9, '0.38 0.45 0.53');
  lines.push('0.82 0.87 0.91 RG 42 448 m 570 448 l S');
  text(343, 421, 'Program total', 10);
  text(443, 421, money(invoice.totalDue), 10);
  text(343, 397, 'Amount paid', 11);
  text(443, 397, money(invoice.amountPaid), 11, '0.02 0.43 0.67');
  text(343, 373, 'Balance due', 10);
  text(443, 373, money(invoice.balanceDue), 10);
  lines.push('0.93 0.97 0.95 rg 42 290 528 54 re f');
  text(56, 318, 'PAYMENT RECEIVED', 12, '0.07 0.43 0.27');
  text(56, 301, `Method: ${invoice.paymentMethod}`, 9, '0.28 0.38 0.35');
  lines.push(`q 110 0 0 24 442 305 cm /GatewayLogo Do Q`);
  text(42, 259, `Transaction ID: ${invoice.paymentId}`, 9, '0.38 0.45 0.53');
  text(42, 71, 'Thank you for learning with Sky States.', 11);
  text(42, 53, 'Questions about this payment? Email support@skystates.us.', 9, '0.38 0.45 0.53');
  const stream = lines.join('\n') + '\n';
  const adminLines = [];
  if (adminFields.length) {
    const adminText = (x, y, value, size = 9, color = '0.08 0.15 0.25') => {
      adminLines.push(`${color} rg BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${pdfText(value)}) Tj ET`);
    };
    adminLines.push('q 215 0 0 57 42 733 cm /SkyLogo Do Q');
    adminLines.push('0.02 0.43 0.67 rg 42 724 528 3 re f');
    adminText(42, 696, 'ADMIN PAYMENT DETAILS', 16, '0.02 0.43 0.67');
    adminText(42, 678, `Invoice ${invoice.invoiceNumber}  |  Internal copy only`, 9, '0.38 0.45 0.53');
    let y = 650;
    for (const [label, value] of adminFields) {
      const raw = String(value ?? '').replace(/[\r\n\t]+/g, ' ') || 'Not available';
      const wrapped = raw.match(/.{1,76}/g) || ['Not available'];
      adminText(42, y, label, 9, '0.38 0.45 0.53');
      for (const part of wrapped) {
        adminText(208, y, part, 9);
        y -= 12;
      }
      y -= 6;
    }
    adminText(42, 58, 'Checkout IP reflects the visit to Sky States, not a provider-hosted payment page.', 8, '0.38 0.45 0.53');
  }
  const adminStream = adminLines.join('\n') + '\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [3 0 R${adminFields.length ? ' 8 0 R' : ''}] /Count ${adminFields.length ? 2 : 1} >>`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /XObject << /SkyLogo 6 0 R /GatewayLogo 7 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`,
  ];
  for (const key of ['sky', gatewayImageKey]) {
    const image = invoiceImage(key);
    objects.push(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.data.length} >>\nstream\n${image.data.toString('latin1')}\nendstream`);
  }
  if (adminFields.length) {
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /XObject << /SkyLogo 6 0 R >> >> /Contents 9 0 R >>');
    objects.push(`<< /Length ${Buffer.byteLength(adminStream, 'latin1')} >>\nstream\n${adminStream}endstream`);
  }
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}
