import {
  listCertificates,
  createCertificate,
  getCertificateById,
  deleteCertificateById,
} from '../../lib/certificates.js';
import { uploadToR2, deleteFromR2 } from '../../lib/r2.js';

export const prerender = false;

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function GET() {
  try {
    const certificates = await listCertificates();
    return json({ ok: true, certificates });
  } catch (err) {
    console.error('GET /api/certificates error:', err);
    return json({ error: 'Failed to load certificates.' }, 500);
  }
}

export async function POST({ request }) {
  try {
    const formData = await request.formData();
    const certificateNo = String(formData.get('certificate_no') || '').trim().toUpperCase();
    const studentName = String(formData.get('student_name') || '').trim();
    const email = String(formData.get('email') || '').trim().toLowerCase();
    const program = String(formData.get('program') || '').trim();
    const issueDate = String(formData.get('issue_date') || '').trim();
    const file = formData.get('file');

    if (!certificateNo) {
      return json({ error: 'Certificate number is required.' }, 400);
    }
    if (!studentName) {
      return json({ error: 'Student name is required.' }, 400);
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: 'Valid student email is required.' }, 400);
    }
    if (!file || typeof file === 'string' || file.size === 0) {
      return json({ error: 'Certificate image file is required.' }, 400);
    }

    const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      return json({ error: 'Only PNG, JPG, or WEBP image files are supported.' }, 400);
    }

    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const safeCertNo = certificateNo.replace(/[^A-Z0-9_-]/g, '');
    const key = `certificates/${safeCertNo}-${Date.now()}.${ext}`;

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const imageUrl = await uploadToR2(key, buffer, file.type);

    await createCertificate({
      certificate_no: certificateNo,
      student_name: studentName,
      email,
      program,
      issue_date: issueDate || null,
      r2_key: key,
      image_url: imageUrl,
    });

    return json({ ok: true, message: 'Certificate uploaded successfully.', image_url: imageUrl });
  } catch (err) {
    console.error('POST /api/certificates error:', err);
    if (err?.code === 'ER_DUP_ENTRY') {
      return json({ error: 'A certificate with this Certificate Number already exists.' }, 409);
    }
    return json({ error: 'Failed to upload certificate.' }, 500);
  }
}

export async function DELETE({ request }) {
  try {
    const body = await request.json();
    const id = Number(body.id);
    if (!id) {
      return json({ error: 'Certificate ID is required.' }, 400);
    }

    const cert = await getCertificateById(id);
    if (!cert) {
      return json({ error: 'Certificate not found.' }, 404);
    }

    if (cert.r2_key) {
      try {
        await deleteFromR2(cert.r2_key);
      } catch (r2Err) {
        console.warn('R2 delete warning:', r2Err);
      }
    }

    await deleteCertificateById(id);
    return json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/certificates error:', err);
    return json({ error: 'Failed to delete certificate.' }, 500);
  }
}
