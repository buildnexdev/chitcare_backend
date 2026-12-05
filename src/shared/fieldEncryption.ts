import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';

const resolveKey = () => {
  const raw = process.env.FIELD_ENCRYPTION_KEY || process.env.JWT_SECRET || 'chit-dev-field-key';
  return createHash('sha256').update(raw).digest();
};

export const encryptField = (plainText: string | null | undefined): string | null => {
  if (!plainText) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, resolveKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
};

export const decryptField = (payload: string | null | undefined): string | null => {
  if (!payload) return null;
  const [ivB64, tagB64, dataB64] = payload.split(':');
  if (!ivB64 || !tagB64 || !dataB64) return null;
  try {
    const decipher = createDecipheriv(ALGORITHM, resolveKey(), Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
};

export const lastDigits = (value: string | null | undefined, count = 4): string | null => {
  if (!value) return null;
  const digits = String(value).replace(/\D/g, '');
  if (!digits) return null;
  return digits.slice(-count);
};

export const maskAadhaar = (last4: string | null | undefined): string | null => {
  if (!last4) return null;
  return `XXXX-XXXX-${last4}`;
};

export const maskPan = (value: string | null | undefined, last4?: string | null): string | null => {
  if (last4) return `XXXXXX${last4}`;
  if (!value) return null;
  const clean = value.replace(/\s/g, '').toUpperCase();
  if (clean.length < 4) return 'XXXX';
  return `${'*'.repeat(Math.max(0, clean.length - 4))}${clean.slice(-4)}`;
};

export const maskAccountNumber = (last4: string | null | undefined): string | null => {
  if (!last4) return null;
  return `XXXXXX${last4}`;
};
