/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the test api security.
 */
// Smoke test for encrypted payloads:  node scripts/test-api-security.mjs
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';

const BASE = process.env.API_URL ?? 'http://localhost:5000/api';
const MASTER = process.env.API_SECURITY_MASTER?.trim() || 'chit-dev-api-security-master';

/*
 * This function is used to define the key type.
*/
const key = (name) => createHmac('sha256', MASTER).update(`${name}Key`).digest('hex');

/*
 * This function is used to define the encrypt type.
*/
const encrypt = (k, payload) => {
  const iv = randomBytes(16);
  const c = createCipheriv('aes-256-cbc', Buffer.from(k, 'hex'), iv);
  return Buffer.concat([iv, c.update(JSON.stringify(payload), 'utf8'), c.final()]).toString('hex');
};

/*
 * This function is used to define the call type.
*/
const call = async (method, path, token, name, payload, auth) => {
  const k = key(name);
  const headers = { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) };
  let url = `${BASE}${path}`;
  let body;
  if (method === 'GET') url += `?${name}Token=${encrypt(k, payload ?? {})}`;
  else body = JSON.stringify({ [`${name}Token`]: encrypt(k, payload ?? {}) });
  const res = await fetch(url, { method, headers, body });
  const json = await res.json();
  const opened = json.response ? jwt.verify(json.response, k, { algorithms: ['HS512'] }) : null;
  return { http: res.status, statusCode: json.statusCode, opened, raw: json };
};

const login = await (
  await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })
).json();
const auth = login.data.token;
console.log('login (plain, exempt):', login.status);

const list = await call('GET', '/roles', null, 'FetchRoleList', { page: '1' }, auth);
console.log('FetchRoleList        ->', list.http, list.statusCode, 'rows:', JSON.stringify(list.opened?.data)?.length);

const plain = await fetch(`${BASE}/roles`, { headers: { Authorization: `Bearer ${auth}` } });
const plainBody = await plain.json();
console.log('plain GET /roles     ->', plain.status, plainBody.statusCode, jwt.decode(plainBody.response)?.message);

const bad = await fetch(`${BASE}/roles?FetchRoleListToken=${'ab'.repeat(40)}`, { headers: { Authorization: `Bearer ${auth}` } });
const badBody = await bad.json();
console.log('tampered token       ->', bad.status, badBody.statusCode, jwt.decode(badBody.response)?.message);

const dupe = await call('POST', '/roles', null, 'AddRole', {}, auth);
console.log('AddRole (empty)      ->', dupe.http, dupe.statusCode, dupe.opened?.message, JSON.stringify(dupe.opened?.data));

const missing = await call('GET', '/roles/999999', null, 'FetchRole', {}, auth);
console.log('FetchRole 999999     ->', missing.http, missing.statusCode, missing.opened?.message);

const noAuth = await call('GET', '/roles', null, 'FetchRoleList', {}, undefined);
console.log('no bearer            ->', noAuth.http, noAuth.statusCode, noAuth.opened?.message);
