/**
 * Minimal WebAuthn helpers for platform fingerprint / Windows Hello sign-in.
 * Supports ES256 (P-256) credentials with attestation "none".
 */
import crypto from 'node:crypto';

export type StoredPublicKey = {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
};

const challenges = new Map<string, { challenge: string; userId: number | null; purpose: 'register' | 'login'; expires: number }>();

export const b64url = (buf: Buffer | Uint8Array) =>
  Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');

export const fromB64url = (value: string) => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
};

export const randomChallenge = () => b64url(crypto.randomBytes(32));

export const rememberChallenge = (
  purpose: 'register' | 'login',
  challenge: string,
  userId: number | null
) => {
  const id = crypto.randomBytes(16).toString('hex');
  challenges.set(id, { challenge, userId, purpose, expires: Date.now() + 2 * 60_000 });
  return id;
};

export const takeChallenge = (id: string, purpose: 'register' | 'login') => {
  const row = challenges.get(id);
  challenges.delete(id);
  if (!row || row.purpose !== purpose || row.expires < Date.now()) return null;
  return row;
};

type Cbor = null | boolean | number | string | Buffer | Cbor[] | Map<string | number, Cbor>;

const readLen = (buf: Buffer, offset: { i: number }, extra: number) => {
  if (extra < 24) return extra;
  if (extra === 24) return buf[offset.i++]!;
  if (extra === 25) {
    const n = buf.readUInt16BE(offset.i);
    offset.i += 2;
    return n;
  }
  if (extra === 26) {
    const n = buf.readUInt32BE(offset.i);
    offset.i += 4;
    return n;
  }
  throw new Error('Unsupported CBOR length');
};

const decodeCbor = (buf: Buffer, offset: { i: number }): Cbor => {
  const first = buf[offset.i++]!;
  const major = first >> 5;
  const extra = first & 31;
  if (major === 0) return readLen(buf, offset, extra);
  if (major === 1) return -1 - readLen(buf, offset, extra);
  if (major === 2) {
    const len = readLen(buf, offset, extra);
    const out = buf.subarray(offset.i, offset.i + len);
    offset.i += len;
    return Buffer.from(out);
  }
  if (major === 3) {
    const len = readLen(buf, offset, extra);
    const out = buf.subarray(offset.i, offset.i + len).toString('utf8');
    offset.i += len;
    return out;
  }
  if (major === 4) {
    const len = readLen(buf, offset, extra);
    const arr: Cbor[] = [];
    for (let n = 0; n < len; n += 1) arr.push(decodeCbor(buf, offset));
    return arr;
  }
  if (major === 5) {
    const len = readLen(buf, offset, extra);
    const map = new Map<string | number, Cbor>();
    for (let n = 0; n < len; n += 1) {
      const key = decodeCbor(buf, offset);
      const value = decodeCbor(buf, offset);
      if (typeof key !== 'string' && typeof key !== 'number') throw new Error('Unsupported CBOR map key');
      map.set(key, value);
    }
    return map;
  }
  if (major === 7 && extra === 20) return false;
  if (major === 7 && extra === 21) return true;
  if (major === 7 && extra === 22) return null;
  throw new Error('Unsupported CBOR value');
};

export const decodeCborBuffer = (buf: Buffer) => decodeCbor(buf, { i: 0 });

const coseToJwk = (cose: Map<string | number, Cbor>): StoredPublicKey => {
  const kty = cose.get(1);
  const alg = cose.get(3);
  const crv = cose.get(-1);
  const x = cose.get(-2);
  const y = cose.get(-3);
  if (kty !== 2 || alg !== -7 || crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y)) {
    throw new Error('Only ES256 platform credentials are supported.');
  }
  return { kty: 'EC', crv: 'P-256', x: b64url(x), y: b64url(y) };
};

export const parseRegistration = (attestationObject: Buffer) => {
  const root = decodeCborBuffer(attestationObject);
  if (!(root instanceof Map)) throw new Error('Invalid attestation object');
  const authData = root.get('authData');
  if (!Buffer.isBuffer(authData) || authData.length < 55) throw new Error('Invalid authenticator data');

  const flags = authData[32]!;
  if ((flags & 0x01) === 0) throw new Error('User presence is required.');
  if ((flags & 0x04) === 0) throw new Error('Fingerprint or device PIN is required.');
  if ((flags & 0x40) === 0) throw new Error('Attested credential data is missing.');

  const signCount = authData.readUInt32BE(33);
  const credIdLen = authData.readUInt16BE(53);
  const credId = authData.subarray(55, 55 + credIdLen);
  const coseBuf = authData.subarray(55 + credIdLen);
  const cose = decodeCborBuffer(coseBuf);
  if (!(cose instanceof Map)) throw new Error('Invalid credential public key');

  return {
    rpIdHash: authData.subarray(0, 32),
    credentialId: b64url(credId),
    publicKey: coseToJwk(cose),
    signCount,
  };
};

export const assertClientData = (
  clientDataJSON: Buffer,
  expected: { type: string; challenge: string; origin: string }
) => {
  const data = JSON.parse(clientDataJSON.toString('utf8')) as {
    type?: string;
    challenge?: string;
    origin?: string;
  };
  if (data.type !== expected.type) throw new Error('Unexpected WebAuthn response type.');
  if (data.challenge !== expected.challenge) throw new Error('WebAuthn challenge mismatch.');
  if (data.origin !== expected.origin) throw new Error('WebAuthn origin mismatch.');
};

export const verifyAssertion = (opts: {
  authenticatorData: Buffer;
  clientDataJSON: Buffer;
  signature: Buffer;
  publicKey: StoredPublicKey;
  rpId: string;
  expectedSignCount: number;
}) => {
  const { authenticatorData, clientDataJSON, signature, publicKey, rpId, expectedSignCount } = opts;
  if (authenticatorData.length < 37) throw new Error('Invalid authenticator data');
  const rpHash = crypto.createHash('sha256').update(rpId).digest();
  if (!authenticatorData.subarray(0, 32).equals(rpHash)) throw new Error('Relying party mismatch.');
  const flags = authenticatorData[32]!;
  if ((flags & 0x01) === 0) throw new Error('User presence is required.');
  if ((flags & 0x04) === 0) throw new Error('Fingerprint or device PIN is required.');

  const signCount = authenticatorData.readUInt32BE(33);
  if (expectedSignCount > 0 && signCount > 0 && signCount <= expectedSignCount) {
    throw new Error('Biometric credential appears cloned. Sign in with your password.');
  }

  const key = crypto.createPublicKey({ key: publicKey, format: 'jwk' });
  const clientHash = crypto.createHash('sha256').update(clientDataJSON).digest();
  const signed = Buffer.concat([authenticatorData, clientHash]);
  const ok = crypto.verify('sha256', signed, key, signature);
  if (!ok) throw new Error('Biometric signature is invalid.');
  return signCount;
};

export const rpFromOrigin = (originHeader: string | undefined) => {
  if (!originHeader) throw new Error('Origin header is required for biometric sign-in.');
  const url = new URL(originHeader);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Invalid origin.');
  return { origin: url.origin, rpId: url.hostname };
};
