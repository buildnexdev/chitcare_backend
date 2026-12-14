/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the crypto for the shared api security.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';

/*
  API payload security
  - Every API has its own secret key:  key = HMAC-SHA256(API_SECURITY_MASTER, "<ApiName>Key")  (hex, 64 chars)
  - Request  : the JSON payload is AES-256-CBC encrypted with that key and sent as
               { "<ApiName>Token": "<hex(iv + cipher)>" }
  - Response : { "statusCode": "01", "response": "<JWT signed with HS512 using the same key>" }
*/

const DEV_MASTER = 'chit-dev-api-security-master';

/*
 * This function is used to define the masterSecret type.
*/
export const masterSecret = () => process.env.API_SECURITY_MASTER?.trim() || DEV_MASTER;

/*
 * This function is used to define the deriveApiKey type.
*/
export const deriveApiKey = (keyName: string) =>
  createHmac('sha256', masterSecret()).update(keyName).digest('hex');

/** Hex string "iv(16 bytes) + AES-256-CBC cipher text". */
export const encryptPayload = (keyHex: string, payload: unknown): string => {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', Buffer.from(keyHex, 'hex'), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload ?? {}), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, encrypted]).toString('hex');
};

/*
 * This function is used to define the decryptPayload type.
*/
export const decryptPayload = (keyHex: string, tokenHex: string): unknown => {
  if (!/^[0-9a-f]+$/i.test(tokenHex) || tokenHex.length < 64 || tokenHex.length % 2 !== 0) {
    throw new Error('Malformed token');
  }
  const raw = Buffer.from(tokenHex, 'hex');
  const decipher = createDecipheriv('aes-256-cbc', Buffer.from(keyHex, 'hex'), raw.subarray(0, 16));
  const plain = Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8');
  return JSON.parse(plain);
};

/*
 * This function is used to define the signResponse type.
*/
export const signResponse = (keyHex: string, payload: Record<string, unknown>): string =>
  jwt.sign(payload, keyHex, { algorithm: 'HS512', noTimestamp: true });
