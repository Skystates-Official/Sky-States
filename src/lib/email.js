import nodemailer from 'nodemailer';
import fs from 'node:fs';
import { query } from '../db/sqlite.js';
import { generateInvoicePdf, invoiceAssetPath, paymentGateway } from './invoice.js';

const SITE_URL = import.meta.env?.SITE_URL || process.env.SITE_URL || 'https://skystates.us';

function getTransporter() {
  const host = import.meta.env?.SMTP_HOST || process.env.SMTP_HOST;
  const port = Number(import.meta.env?.SMTP_PORT || process.env.SMTP_PORT || 587);
  const user = import.meta.env?.SMTP_USER || process.env.SMTP_USER;
  const pass = import.meta.env?.SMTP_PASS || process.env.SMTP_PASS;


  if (!host || !user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });
}

function getFromAddress() {
  return import.meta.env?.SMTP_FROM || process.env.SMTP_FROM || 'Sky States <support@skystates.us>';
}

export async function sendPasswordResetEmail(to, token) {
  const transporter = getTransporter();
  if (!transporter) return false;

  const resetLink = `${SITE_URL}/admin/reset-password?token=${token}`;

  const html = `
    <h2>Password Reset Request</h2>
    <p>You requested a password reset for your Sky States Admin Portal account.</p>
    <p>Please click the link below to reset your password:</p>
    <p><a href="${resetLink}">${resetLink}</a></p>
    <p>This link is valid for 1 hour.</p>
    <p>If you didn't request this, you can safely ignore this email.</p>
  `;

  try {
    await transporter.sendMail({
      from: getFromAddress(),
      to,
      subject: 'Sky States - Password Reset',
      html,
    });
    return true;
  } catch (error) {
    console.error('Failed to send reset email:', error);
    return false;
  }
}



async function wasEmailSent(referenceId, emailType) {
  const row = await query.get(
    'SELECT id FROM email_log WHERE reference_id = ? AND email_type = ?',
    [referenceId, emailType]
  );
  return !!row;
}

async function markEmailSent(referenceId, emailType, recipient) {
  await query.run(
    'INSERT IGNORE INTO email_log (reference_id, email_type, recipient) VALUES (?, ?, ?)',
    [referenceId, emailType, recipient]
  );
}

export async function sendPaymentConfirmationEmail({
  to,
  customerName,
  courseName,
  amountPaid,
  totalDue,
  orderRef,
  paymentId = '',
  paymentMethod = 'Online payment',
  gateway = '',
  paidAt = new Date(),
  adminContext = {},
}) {
  const referenceId = `payment:${orderRef}:${amountPaid}`;
  const customerAlreadySent = await wasEmailSent(referenceId, 'payment_confirmation');
  const adminTo = (import.meta.env?.PAYMENT_ADMIN_EMAIL || process.env.PAYMENT_ADMIN_EMAIL || import.meta.env?.SMTP_USER || process.env.SMTP_USER || '').trim();
  const adminAlreadySent = !adminTo || await wasEmailSent(referenceId, 'payment_admin_invoice');
  if (customerAlreadySent && adminAlreadySent) return { sent: false, skipped: true, reason: 'already_sent' };

  const transporter = getTransporter();
  if (!transporter) {
    console.warn('SMTP not configured — payment confirmation email skipped.');
    return { sent: false, skipped: true, reason: 'smtp_not_configured' };
  }

  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const paidDate = new Date(paidAt);
  const dateLabel = (Number.isNaN(paidDate.getTime()) ? new Date() : paidDate).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const invoiceNumber = `INV-${orderRef}`;
  const subject = `Payment Successful | Sky States Invoice ${invoiceNumber}`;
  const gatewayName = paymentGateway(gateway || paymentMethod);
  const gatewayImage = `${gatewayName.toLowerCase()}.jpg`;
  const amountLabel = `$${Number(amountPaid).toFixed(2)} USD`;
  const checkoutDate = adminContext.orderCreatedAt ? new Date(adminContext.orderCreatedAt) : null;
  const row = (label, value) => `<tr><td style="padding:10px 0;border-bottom:1px solid #e8eef4;color:#64748b;">${label}</td><td style="padding:10px 0;border-bottom:1px solid #e8eef4;text-align:right;font-weight:600;color:#0f172a;">${safe(value)}</td></tr>`;
  const adminFields = [
    ['Order reference', orderRef],
    ['Customer name', customerName || 'Not available'],
    ['Customer email', to],
    ['Program', courseName],
    ['Enrollment', [adminContext.checkoutMode, adminContext.tier].filter(Boolean).join(' / ') || 'Not available'],
    ['Coupon', adminContext.couponCode || 'None'],
    ['Program total', `$${Number(totalDue).toFixed(2)} USD`],
    ['Amount paid', amountLabel],
    ['Currency', 'USD'],
    ['Paid on (UTC)', dateLabel],
    ['Checkout started (UTC)', checkoutDate && !Number.isNaN(checkoutDate.getTime()) ? checkoutDate.toISOString() : 'Not captured'],
    ['Payment status', adminContext.paymentStatus || 'Paid'],
    ['Gateway', gatewayName],
    ['Payment method', paymentMethod],
    ['Payment ID', paymentId || 'Not available'],
    ['Gateway order/session', adminContext.gatewayReference || 'Not available'],
    ['Billing name', adminContext.billingName || 'Not provided'],
    ['Billing email', adminContext.billingEmail || 'Not provided'],
    ['Billing phone', adminContext.billingPhone || 'Not provided'],
    ['Billing address', adminContext.billingAddress || 'Not provided'],
    ['Card summary', adminContext.cardSummary || 'Not available'],
    ['Checkout IP (server)', adminContext.checkoutIp || 'Not captured'],
    ['IP (proxy reported)', adminContext.checkoutForwardedIp || 'Not provided; unverified'],
    ['Browser user agent', adminContext.checkoutUserAgent || 'Not captured'],
  ];
  const html = `
    <div style="background:#f4f8fb;padding:28px 12px;font-family:Arial,sans-serif;color:#0f172a;">
      <div style="max-width:600px;margin:auto;background:#fff;border:1px solid #dce7ee;border-radius:14px;overflow:hidden;">
        <div style="background:#fff;padding:22px 32px;border-bottom:3px solid #036b9f;">
          <img src="cid:sky-states-logo" alt="Sky States" width="195" style="display:block;width:195px;height:auto;" />
          <div style="font-size:12px;color:#64748b;margin-top:5px;">Payment receipt &amp; invoice</div>
        </div>
        <div style="padding:30px 32px;">
          <div style="display:inline-block;background:#e8f7ee;color:#166534;padding:7px 12px;border-radius:20px;font-size:12px;font-weight:700;">PAYMENT CONFIRMED</div>
          <h1 style="font-size:25px;margin:18px 0 8px;">Payment successful</h1>
          <p style="line-height:1.6;color:#475569;">Hi ${safe(customerName || 'there')}, your payment for <strong>${safe(courseName)}</strong> has been received. Your paid invoice is attached as a PDF.</p>
          <table style="width:100%;border-collapse:collapse;margin:24px 0;font-size:14px;">
            ${row('Invoice number', invoiceNumber)}
            ${row('Payment date', dateLabel)}
            ${row('Order reference', orderRef)}
            ${row('Program', courseName)}
            ${row('Payment method', paymentMethod)}
            ${paymentId ? row('Transaction ID', paymentId) : ''}
            ${row('Program total', `$${Number(totalDue).toFixed(2)} USD`)}
            ${row('Amount paid', amountLabel)}
          </table>
          <div style="border:1px solid #e8eef4;border-radius:8px;padding:12px 14px;margin-bottom:20px;"><span style="font-size:12px;color:#64748b;">Payment processed by</span><br><img src="cid:payment-gateway-logo" alt="${safe(gatewayName)}" width="115" style="display:block;width:115px;height:auto;margin-top:7px;" /></div>
          <p style="font-size:14px;line-height:1.6;color:#475569;">Our team will follow up with enrollment details. Keep this email and the attached invoice for your records.</p>
          <p style="font-size:14px;line-height:1.6;color:#475569;">Need help? Reply to this email or contact <a href="mailto:support@skystates.us" style="color:#036b9f;">support@skystates.us</a>.</p>
        </div>
        <div style="padding:20px 32px;background:#f8fafc;border-top:1px solid #e8eef4;color:#64748b;font-size:12px;line-height:1.6;">
          Sky States LLC · 1316 Wall St, Suite 2C, Everett, WA 98201, USA<br>skystates.us · (888) 810-2434
        </div>
      </div>
    </div>`;
  const pdf = generateInvoicePdf({ invoiceNumber, orderRef, customerName, customerEmail: to, courseName, tier: '', checkoutMode: '', couponCode: '', amountPaid, totalDue, balanceDue: Math.max(0, Number(totalDue) - Number(amountPaid)), paymentMethod, gateway: gatewayName, paymentId, paidAt: paidDate });
  const adminPdf = adminTo && !adminAlreadySent
    ? generateInvoicePdf({ invoiceNumber, orderRef, customerName, customerEmail: to, courseName, tier: '', checkoutMode: '', couponCode: '', amountPaid, totalDue, balanceDue: Math.max(0, Number(totalDue) - Number(amountPaid)), paymentMethod, gateway: gatewayName, paymentId, paidAt: paidDate }, { adminFields })
    : null;
  const attachments = [
    { filename: `${invoiceNumber}.pdf`, content: pdf, contentType: 'application/pdf' },
    { filename: 'sky-states.jpg', content: fs.readFileSync(invoiceAssetPath('sky-states.jpg')), contentType: 'image/jpeg', cid: 'sky-states-logo' },
    { filename: gatewayImage, content: fs.readFileSync(invoiceAssetPath(gatewayImage)), contentType: 'image/jpeg', cid: 'payment-gateway-logo' },
  ];

  let sent = false;
  if (!customerAlreadySent) {
    await transporter.sendMail({
      from: getFromAddress(),
      to,
      replyTo: import.meta.env?.SMTP_REPLY_TO || process.env.SMTP_REPLY_TO || 'support@skystates.us',
      subject,
      html,
      text: `Sky States payment confirmed\nInvoice: ${invoiceNumber}\nProgram: ${courseName}\nAmount paid: ${amountLabel}\nOrder: ${orderRef}\nSupport: support@skystates.us`,
      attachments,
    });
    await markEmailSent(referenceId, 'payment_confirmation', to);
    sent = true;
  }

  if (adminTo && !adminAlreadySent && adminTo.toLowerCase() !== String(to).toLowerCase()) {
    try {
      await transporter.sendMail({
        from: getFromAddress(),
        to: adminTo,
        subject: `Payment Successful | Sky States Invoice ${invoiceNumber}`,
        html: `<div style="font-family:Arial,sans-serif;color:#0f172a;line-height:1.6;max-width:620px;"><img src="cid:sky-states-logo" alt="Sky States" width="195" style="display:block;width:195px;height:auto;"><h2>Payment successful</h2><p>Admin invoice <strong>${safe(invoiceNumber)}</strong> is attached with checkout and payment details.</p><table style="width:100%;border-collapse:collapse;font-size:13px;">${adminFields.map(([label, value]) => row(label, value)).join('')}</table><p style="font-size:11px;color:#64748b;">Checkout IP is recorded from the visit to Sky States. A proxy reported IP is unverified and may differ from the provider-hosted payment IP.</p><img src="cid:payment-gateway-logo" alt="${safe(gatewayName)}" width="115" style="display:block;width:115px;height:auto;margin-top:12px;"></div>`,
        text: `Payment successful\nInvoice: ${invoiceNumber}\n${adminFields.map(([label, value]) => `${label}: ${value}`).join('\n')}\nCheckout IP is from the visit to Sky States; proxy reported IP is unverified.`,
        attachments: [
          { filename: `${invoiceNumber}-admin.pdf`, content: adminPdf, contentType: 'application/pdf' },
          attachments[1],
          attachments[2],
        ],
      });
      await markEmailSent(referenceId, 'payment_admin_invoice', adminTo);
    } catch (error) {
      console.error('Admin invoice email failed:', error);
    }
  }

  return { sent, skipped: !sent };
}

export async function sendFreeEnrollmentEmail({ to, customerName, courseName, orderRef }) {
  const referenceId = `free:${orderRef}`;
  if (await wasEmailSent(referenceId, 'payment_confirmation')) {
    return { sent: false, skipped: true };
  }

  const transporter = getTransporter();
  if (!transporter) return { sent: false, skipped: true, reason: 'smtp_not_configured' };

  await transporter.sendMail({
    from: getFromAddress(),
    to,
    replyTo: import.meta.env?.SMTP_REPLY_TO || process.env.SMTP_REPLY_TO || 'support@skystates.us',

    subject: `Sky States — Enrollment confirmed (${orderRef})`,
    html: `
      <div style="font-family: Inter, Arial, sans-serif; color: #0f172a; line-height: 1.6;">
        <h2 style="color:#0369a1;">Enrollment confirmed</h2>
        <p>Hi ${customerName || 'there'},</p>
        <p>Your enrollment for <strong>${courseName}</strong> is confirmed (reference ${orderRef}).</p>
        <p>Our team will contact you with next steps shortly.</p>
        <p>Support: <a href="mailto:support@skystates.us">support@skystates.us</a></p>
      </div>
    `,
  });

  await markEmailSent(referenceId, 'payment_confirmation', to);
  return { sent: true };
}

export async function sendConsultationFormEmail({ name, email, phone, program, query: queryText }) {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('SMTP not configured — consultation email skipped.');
    return { sent: false, skipped: true, reason: 'smtp_not_configured' };
  }

  const adminEmail = import.meta.env?.SMTP_USER || process.env.SMTP_USER || 'support@skystates.us';
  const subject = `New Career Consultation Request: ${name} (${program})`;

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #0f172a; line-height: 1.6; max-width: 560px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; background-color: #ffffff;">
      <h2 style="color: #0369a1; margin-bottom: 16px; border-bottom: 2px solid #f0f2f5; padding-bottom: 8px; font-size: 18px;">New Consultation Request</h2>
      <p style="margin-bottom: 16px; font-size: 13px; color: #475569;">A new free career consultation request has been submitted. Details below:</p>
      <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 13px;">
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600; width: 120px;">Name</td>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #0f172a;">${name}</td>
        </tr>
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Email</td>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #0f172a;"><a href="mailto:${email}" style="color: #0284c7; text-decoration: none; font-weight: 600;">${email}</a></td>
        </tr>
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Mobile Number</td>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #0f172a;"><a href="tel:${phone}" style="color: #0284c7; text-decoration: none; font-weight: 600;">${phone}</a></td>
        </tr>
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Program</td>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #0f172a;"><span style="background-color: #f0f9ff; color: #0369a1; padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; border: 1px solid #e0f2fe;">${program}</span></td>
        </tr>
        <tr>
          <td style="padding: 10px 0; color: #64748b; font-weight: 600; vertical-align: top;">Message</td>
          <td style="padding: 10px 0; color: #334155; white-space: pre-wrap; line-height: 1.5;">${queryText || '<em>No message provided</em>'}</td>
        </tr>
      </table>
      <div style="font-size: 11px; color: #94a3b8; margin-top: 32px; border-top: 1px solid #f1f5f9; padding-top: 12px; text-align: center;">
        Sky States Lead Capture System · skystates.us
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: getFromAddress(),
    to: adminEmail,
    replyTo: email || adminEmail,
    subject,
    html,
  });

  return { sent: true };
}

export async function sendRefundRequestEmail({
  name,
  email,
  phone,
  enrolled,
  transactionId,
  amount,
  reason,
  details,
}) {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('SMTP not configured — refund request email skipped.');
    return { sent: false, skipped: true, reason: 'smtp_not_configured' };
  }

  const fromAddress =
    import.meta.env?.SMTP_FROM || process.env.SMTP_FROM || '"Sky States" <no-reply@skystates.us>';
  const toAddress = 'support@skystates.us';
  const subject = `New 14-Day Refund Request: ${name} (${transactionId})`;

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #0f172a; line-height: 1.6; max-width: 560px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; background-color: #ffffff;">
      <h2 style="color: #0369a1; margin-bottom: 16px; border-bottom: 2px solid #f0f2f5; padding-bottom: 8px; font-size: 18px;">New 14-Day Refund Request</h2>
      <p style="margin-bottom: 16px; font-size: 13px; color: #475569;">A student has submitted a refund request. Details below:</p>
      <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 13px;">
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600; width: 150px;">Name</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-weight: 600;">${name}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Email</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;"><a href="mailto:${email}" style="color: #0284c7; text-decoration: none; font-weight: 600;">${email}</a></td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Phone</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;">${phone}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Enrollment Date</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;">${enrolled}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Transaction ID</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-family: monospace;">${transactionId}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Amount Paid</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-weight: 600;">₹${amount}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Reason</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;">${reason}</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b; font-weight: 600; vertical-align: top;">Details</td><td style="padding: 8px 0; color: #334155; white-space: pre-wrap;">${details || '<em>No additional details provided</em>'}</td></tr>
      </table>
      <div style="font-size: 11px; color: #94a3b8; margin-top: 24px; border-top: 1px solid #f1f5f9; padding-top: 12px; text-align: center;">
        Sky States Refund Request System · skystates.us
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: fromAddress,
    to: toAddress,
    replyTo: email || toAddress,
    subject,
    html,
  });

  return { sent: true };
}

export async function sendCheckoutInitiatedEmail({
  name,
  email,
  courseName,
  amount,
  gateway,
  orderRef,
  tier,
  mode,
}) {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('SMTP not configured — checkout initiated email skipped.');
    return { sent: false, skipped: true, reason: 'smtp_not_configured' };
  }

  const adminEmail = import.meta.env?.SMTP_USER || process.env.SMTP_USER || 'support@skystates.us';
  const subject = `[Checkout Initiated] ${courseName} - $${Number(amount).toLocaleString()} (${name || email})`;

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #0f172a; line-height: 1.6; max-width: 560px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; background-color: #ffffff;">
      <div style="display: inline-block; background-color: #fef3c7; color: #92400e; padding: 4px 10px; border-radius: 9999px; font-size: 11px; font-weight: 700; text-transform: uppercase; margin-bottom: 12px;">
        Checkout Initiated · Pending Payment
      </div>
      <h2 style="color: #0369a1; margin: 0 0 12px; border-bottom: 2px solid #f0f2f5; padding-bottom: 8px; font-size: 18px;">New Checkout Initiated</h2>
      <p style="margin-bottom: 16px; font-size: 13px; color: #475569;">A student has filled out the checkout form and proceeded to payment.</p>
      <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px;">
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600; width: 140px;">Course Name</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-weight: 600;">${courseName}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Student Name</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;">${name || 'N/A'}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Email</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;"><a href="mailto:${email}" style="color: #0284c7; text-decoration: none; font-weight: 600;">${email}</a></td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Amount</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-weight: 700;">$${Number(amount).toLocaleString()}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Gateway</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;">${gateway}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Tier / Mode</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;">${tier || 'normal'} / ${mode || 'registration'}</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b; font-weight: 600;">Order Ref</td><td style="padding: 8px 0; font-family: monospace;">${orderRef}</td></tr>
      </table>
    </div>
  `;

  await transporter.sendMail({
    from: getFromAddress(),
    to: adminEmail,
    replyTo: email || adminEmail,
    subject,
    html,
  });

  return { sent: true };
}

export async function sendPaymentSuccessAdminEmail({
  name,
  email,
  courseName,
  amount,
  gateway,
  orderRef,
  paymentId,
}) {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('SMTP not configured — payment success admin email skipped.');
    return { sent: false, skipped: true, reason: 'smtp_not_configured' };
  }

  const adminEmail = import.meta.env?.SMTP_USER || process.env.SMTP_USER || 'support@skystates.us';
  const subject = `[Payment Successful] ${courseName} - $${Number(amount).toLocaleString()} (${name || email})`;

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #0f172a; line-height: 1.6; max-width: 560px; border: 1px solid #bbf7d0; border-radius: 12px; padding: 24px; background-color: #ffffff;">
      <div style="display: inline-block; background-color: #dcfce7; color: #166534; padding: 4px 10px; border-radius: 9999px; font-size: 11px; font-weight: 700; text-transform: uppercase; margin-bottom: 12px;">
        Payment Successful · Confirmed
      </div>
      <h2 style="color: #15803d; margin: 0 0 12px; border-bottom: 2px solid #f0fdf4; padding-bottom: 8px; font-size: 18px;">Payment Received</h2>
      <p style="margin-bottom: 16px; font-size: 13px; color: #475569;">A student payment has been completed and verified.</p>
      <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px;">
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600; width: 140px;">Course Name</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-weight: 600;">${courseName || 'Sky States Program'}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Student Name</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;">${name || 'N/A'}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Email</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;"><a href="mailto:${email || ''}" style="color: #0284c7; text-decoration: none; font-weight: 600;">${email || 'N/A'}</a></td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Amount Paid</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-weight: 700; color: #15803d;">$${Number(amount || 0).toLocaleString()}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Gateway</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9;">${gateway}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Payment ID</td><td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-family: monospace;">${paymentId || 'N/A'}</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b; font-weight: 600;">Order Ref</td><td style="padding: 8px 0; font-family: monospace;">${orderRef || 'N/A'}</td></tr>
      </table>
    </div>
  `;

  await transporter.sendMail({
    from: getFromAddress(),
    to: adminEmail,
    replyTo: email || adminEmail,
    subject,
    html,
  });

  return { sent: true };
}

export async function sendConsultationAutoReplyEmail({ name, email, program }) {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('SMTP not configured — consultation auto-reply skipped.');
    return { sent: false, skipped: true, reason: 'smtp_not_configured' };
  }

  const subject = `We've Received Your Consultation Request - Sky States`;

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #0f172a; line-height: 1.6; max-width: 560px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px; background-color: #ffffff;">
      <div style="margin-bottom: 24px; text-align: center;">
        <h2 style="color: #0369a1; margin: 0; font-size: 20px; font-weight: 800; letter-spacing: -0.025em;">SKY STATES</h2>
        <span style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.15em; color: #64748b; font-weight: bold;">Real Learning. Real Career Growth.</span>
      </div>

      <p style="font-size: 14px; color: #334155;">Hi ${name},</p>
      
      <p style="font-size: 14px; color: #334155; margin-bottom: 20px;">
        Thank you for your interest in our <strong>${program}</strong> program! We have successfully received your career consultation request.
      </p>

      <p style="font-size: 14px; color: #334155; margin-bottom: 20px;">
        One of our program advisors will reach out to you shortly to discuss your career goals and help you choose the best learning path.
      </p>

      <div style="background: linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%); border-radius: 10px; padding: 16px; margin: 24px 0; border: 1px solid #bae6fd;">
        <p style="font-size: 13px; color: #0369a1; font-weight: 700; margin: 0 0 8px 0;">What happens next?</p>
        <ul style="font-size: 13px; color: #334155; margin: 0; padding-left: 18px; line-height: 1.8;">
          <li>Our advisor will call or email you within 24 hours</li>
          <li>We'll discuss your background and career aspirations</li>
          <li>You'll receive a personalized program recommendation</li>
        </ul>
      </div>

      <p style="font-size: 14px; color: #334155; margin-bottom: 24px;">
        In the meantime, feel free to explore our programs at <a href="https://skystates.us/programs/offline-classes" style="color: #0284c7; text-decoration: none; font-weight: 600;">skystates.us</a> or reply to this email with any questions.
      </p>

      <p style="font-size: 14px; color: #334155; margin-top: 24px; margin-bottom: 4px; font-weight: 600;">Warm regards,</p>
      <p style="font-size: 14px; color: #0369a1; font-weight: 700; margin: 0;">The Sky States Team</p>
      
      <div style="font-size: 11px; color: #94a3b8; margin-top: 36px; border-top: 1px solid #f1f5f9; padding-top: 16px; text-align: center;">
        Sky States · <a href="https://skystates.us" style="color: #94a3b8; text-decoration: none;">skystates.us</a>
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: getFromAddress(),
    to: email,
    replyTo: import.meta.env?.SMTP_REPLY_TO || process.env.SMTP_REPLY_TO || 'support@skystates.us',
    subject,
    html,
  });

  return { sent: true };
}

export async function sendReviewAdminEmail({ name, email, subject: reviewSubject, message }) {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('SMTP not configured — review admin email skipped.');
    return { sent: false, skipped: true, reason: 'smtp_not_configured' };
  }

  const adminEmail = import.meta.env?.SMTP_USER || process.env.SMTP_USER || 'support@skystates.us';
  const subject = `New Learner Review Submitted: ${name}`;

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #0f172a; line-height: 1.6; max-width: 560px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; background-color: #ffffff;">
      <h2 style="color: #0f172a; margin-bottom: 16px; border-bottom: 2px solid #f0f2f5; padding-bottom: 8px; font-size: 18px;">New Learner Review</h2>
      <p style="margin-bottom: 16px; font-size: 13px; color: #475569;">A new learner has submitted feedback on the reviews page. Details below:</p>
      <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 13px;">
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600; width: 120px;">Name</td>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #0f172a;">${name}</td>
        </tr>
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Email ID</td>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #0f172a;"><a href="mailto:${email}" style="color: #0284c7; text-decoration: none; font-weight: 600;">${email}</a></td>
        </tr>
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 600;">Subject</td>
          <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #0f172a; font-weight: 600;">${reviewSubject}</td>
        </tr>
        <tr>
          <td style="padding: 10px 0; color: #64748b; font-weight: 600; vertical-align: top;">Review</td>
          <td style="padding: 10px 0; color: #334155; white-space: pre-wrap; line-height: 1.5;">${message}</td>
        </tr>
      </table>
      <div style="font-size: 11px; color: #94a3b8; margin-top: 32px; border-top: 1px solid #f1f5f9; padding-top: 12px; text-align: center;">
        Sky States Lead Capture System · skystates.us
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: getFromAddress(),
    to: adminEmail,
    replyTo: email,
    subject,
    html,
  });

  return { sent: true };
}

export async function sendReviewUserAutoReplyEmail({ name, email }) {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('SMTP not configured — review auto-reply skipped.');
    return { sent: false, skipped: true, reason: 'smtp_not_configured' };
  }

  const subject = `Thank You for Your Review - Sky States`;

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #0f172a; line-height: 1.6; max-width: 560px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px; background-color: #ffffff;">
      <div style="margin-bottom: 24px; text-align: center;">
        <h2 style="color: #0369a1; margin: 0; font-size: 20px; font-weight: 800; letter-spacing: -0.025em;">SKY STATES</h2>
        <span style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.15em; color: #64748b; font-weight: bold;">Real Learning. Real Career Growth.</span>
      </div>

      <p style="font-size: 14px; color: #334155;">Hi ${name},</p>
      
      <p style="font-size: 14px; color: #334155; margin-bottom: 20px;">
        Thank you for taking the time to share your experience with Sky States.
      </p>

      <p style="font-size: 14px; color: #334155; margin-bottom: 20px;">
        We have successfully received your review, and we truly appreciate your feedback. Every review helps us improve our programs and gives future learners valuable insights from those who have experienced our training firsthand.
      </p>

      <p style="font-size: 14px; color: #334155; margin-bottom: 20px;">
        Your support motivates us to continue delivering quality education, practical learning, and career guidance to aspiring IT professionals.
      </p>

      <p style="font-size: 14px; color: #334155; margin-bottom: 20px;">
        If you ever have questions, need assistance, or would like to share additional feedback, simply reply to this email. Our team is always happy to help.
      </p>

      <p style="font-size: 14px; color: #334155; margin-bottom: 24px;">
        Thank you once again for being a part of the Sky States community.
      </p>

      <p style="font-size: 14px; color: #334155; margin-top: 24px; margin-bottom: 4px; font-weight: 600;">Warm regards,</p>
      <p style="font-size: 14px; color: #0369a1; font-weight: 700; margin: 0;">The Sky States Team</p>
      
      <div style="font-size: 11px; color: #94a3b8; margin-top: 36px; border-top: 1px solid #f1f5f9; padding-top: 16px; text-align: center;">
        Sky States · <a href="https://skystates.us" style="color: #94a3b8; text-decoration: none;">skystates.us</a>
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: getFromAddress(),
    to: email,
    replyTo: import.meta.env?.SMTP_REPLY_TO || process.env.SMTP_REPLY_TO || 'support@skystates.us',
    subject,
    html,
  });

  return { sent: true };
}



