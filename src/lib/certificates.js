import { query } from '../db/sqlite.js';

const SETTINGS_KEY = 'student_certificates';

async function readCertificatesStore() {
  const row = await query.get('SELECT value FROM settings WHERE `key` = ? LIMIT 1', [SETTINGS_KEY]);
  if (!row || !row.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeCertificatesStore(list) {
  const payload = JSON.stringify(list);
  await query.run(
    'INSERT INTO settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)',
    [SETTINGS_KEY, payload]
  );
}

export async function listCertificates() {
  const list = await readCertificatesStore();
  return list.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
}

export async function getCertificateById(id) {
  const list = await readCertificatesStore();
  return list.find((c) => Number(c.id) === Number(id)) || null;
}

export async function createCertificate({
  certificate_no,
  student_name,
  email,
  program = '',
  issue_date = null,
  r2_key,
  image_url,
}) {
  const list = await readCertificatesStore();
  const normalizedNo = String(certificate_no).trim().toUpperCase();
  const normalizedEmail = String(email).trim().toLowerCase();

  if (list.some((c) => String(c.certificate_no).trim().toUpperCase() === normalizedNo)) {
    const err = new Error('Duplicate certificate_no');
    err.code = 'ER_DUP_ENTRY';
    throw err;
  }

  const nextId = list.reduce((max, c) => Math.max(max, Number(c.id) || 0), 0) + 1;
  list.push({
    id: nextId,
    certificate_no: normalizedNo,
    student_name,
    email: normalizedEmail,
    program,
    issue_date: issue_date || null,
    r2_key,
    image_url,
    created_at: new Date().toISOString(),
  });

  await writeCertificatesStore(list);
}

export async function deleteCertificateById(id) {
  const list = await readCertificatesStore();
  const filtered = list.filter((c) => Number(c.id) !== Number(id));
  await writeCertificatesStore(filtered);
}

export async function verifyCertificate(certificateNo, email) {
  const list = await readCertificatesStore();
  const normalizedNo = String(certificateNo).trim().toUpperCase();
  const normalizedEmail = String(email).trim().toLowerCase();
  return (
    list.find(
      (c) =>
        String(c.certificate_no).trim().toUpperCase() === normalizedNo &&
        String(c.email || '').trim().toLowerCase() === normalizedEmail
    ) || null
  );
}
