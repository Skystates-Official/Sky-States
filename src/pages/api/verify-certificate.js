import { verifyCertificate } from '../../lib/certificates.js';

export const prerender = false;

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function POST({ request }) {
  try {
    const body = await request.json();
    const certificateNo = String(body.certificate_no || '').trim();
    const dob = String(body.dob || '').trim();

    if (!certificateNo) {
      return json({ verified: false, error: 'Please enter your Certificate Number.' }, 400);
    }
    if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      return json({ verified: false, error: 'Please enter a valid Date of Birth.' }, 400);
    }

    const cert = await verifyCertificate(certificateNo, dob);
    if (!cert) {
      return json(
        {
          verified: false,
          error: 'No matching certificate found. Please check your Certificate Number and Date of Birth.',
        },
        404
      );
    }

    return json({
      verified: true,
      certificate: {
        certificate_no: cert.certificate_no,
        student_name: cert.student_name,
        program: cert.program,
        issue_date: cert.issue_date,
        image_url: cert.image_url,
      },
    });
  } catch (err) {
    console.error('POST /api/verify-certificate error:', err);
    return json({ verified: false, error: 'Unable to verify certificate right now. Please try again.' }, 500);
  }
}
