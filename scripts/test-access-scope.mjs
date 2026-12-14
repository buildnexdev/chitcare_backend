/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the test access scope.
 */
// Access-scope test:  node scripts/test-access-scope.mjs [sweep]
// Needs the dev server on :5000 and the users made by scripts/scope-test-users.ts
import { createCipheriv, createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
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
export const call = async (method, path, name, payload, auth) => {
  const k = key(name);
  const headers = { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) };
  let url = `${BASE}${path}`;
  let body;
  if (method === 'GET') url += `?${name}Token=${encrypt(k, payload ?? {})}`;
  else body = JSON.stringify({ [`${name}Token`]: encrypt(k, payload ?? {}) });
  const res = await fetch(url, { method, headers, body });
  const json = await res.json();
  const opened = json.response ? jwt.verify(json.response, k, { algorithms: ['HS512'] }) : null;
  return { http: res.status, statusCode: json.statusCode, opened };
};

/*
 * This function is used to define the login type.
*/
const login = async (username, password) => {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const json = await res.json();
  return { http: res.status, json };
};

if (process.argv[2] === 'list') {
  const reg = fs.readFileSync(new URL('../../chitcare_frontend/src/services/apiSecurity/apiRegistry.generated.ts', import.meta.url), 'utf8');
  const all = [...reg.matchAll(/\[\s*"([A-Z]+)",\s*"([^"]+)",\s*"([^"]+)Token"/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`);
  const filter = new RegExp(process.argv[3] ?? '.');
  console.log(all.filter((l) => filter.test(l)).join('\n'));
  process.exit(0);
}

const users = {};
console.log('--- login rules');
for (const [label, name, pw] of [
  ['company admin (isAdmin=1, company 1)', 'admin', 'admin123'],
  ['admin company 2', 'zz_admin_c2', 'Test@1234'],
  ['admin company 0 (blocked)', 'zz_admin_c0', 'Test@1234'],
  ['branch user branch 1', 'zz_branch1', 'Test@1234'],
  ['branch user branch 2', 'zz_branch2', 'Test@1234'],
  ['branch user without branch (blocked)', 'zz_branch_nobranch', 'Test@1234'],
  ['branch user company 0 (blocked)', 'zz_branch_c0', 'Test@1234'],
]) {
  const r = await login(name, pw);
  const u = r.json?.data?.user;
  console.log(`${label.padEnd(40)} -> ${r.http} ${u ? `isAdmin=${u.isAdmin} company=${u.companyId} branch=${u.branchId}` : r.json?.message}`);
  if (r.json?.data?.token) users[name] = r.json.data.token;
}

/*
 * This function is used to define the total type.
*/
const total = (r) => {
  const d = r.opened?.data;
  if (Array.isArray(d)) return d.length;
  if (d && Array.isArray(d.items)) return d.items.length;
  if (d && Array.isArray(d.rows)) return d.rows.length;
  return d == null ? 0 : 1;
};

console.log('--- visibility');
const checks = [
  ['GET', '/branches', 'FetchBranchList'],
  ['GET', '/members', 'FetchMemberList'],
  ['GET', '/chit-groups', 'FetchChitGroupList'],
  ['GET', '/agents', 'FetchAgentList'],
  ['GET', '/employees', 'FetchEmployeeList'],
  ['GET', '/dashboard/overview', 'FetchDashboardOverviewList'],
];
const registry = fs.readFileSync(new URL('../../chitcare_frontend/src/services/apiSecurity/apiRegistry.generated.ts', import.meta.url), 'utf8');
const rows = [...registry.matchAll(/\[\s*"([A-Z]+)",\s*"([^"]+)",\s*"([^"]+)Token"/g)].map((m) => ({ method: m[1], pattern: m[2].replace(/^\/api/, ''), name: m[3] }));

/*
 * This function is used to define the byPattern type.
*/
const byPattern = (m, p) => rows.find((r) => r.method === m && r.pattern === p);

for (const [m, p] of checks) {
  const e = byPattern(m, p);
  if (!e) {
    console.log(`(no api ${m} ${p})`);
    continue;
  }
  const line = [];
  for (const u of ['admin', 'zz_admin_c2', 'zz_branch1', 'zz_branch2']) {
    const r = await call(m, p, e.name, {}, users[u]);
    line.push(r.statusCode === '01' ? `${u}=${total(r)}` : `${u}=${r.statusCode}:${r.opened?.message}`);
  }
  console.log(`${p.padEnd(18)} ${line.join('  ')}`);
}

if (process.argv[2] === 'sweep') {
  console.log('--- sweep (GET without path params)');
  const gets = rows.filter((r) => r.method === 'GET' && !r.pattern.includes(':'));
  const problems = {};
  for (const [who, tok] of Object.entries({ admin: users.admin, branch1: users.zz_branch1 })) {
    let ok = 0;
    for (const e of gets) {
      try {
        const r = await call('GET', e.pattern, e.name, {}, tok);
        if (r.statusCode === '111' || r.http >= 500) {
          (problems[e.pattern] ??= []).push(`${who}:${r.http}/${r.statusCode} ${r.opened?.message ?? ''}`.slice(0, 160));
        } else ok += 1;
      } catch (error) {
        (problems[e.pattern] ??= []).push(`${who}:ERR ${error.message}`.slice(0, 160));
      }
    }
    console.log(`${who}: ok=${ok}/${gets.length}`);
  }
  for (const [p, v] of Object.entries(problems)) console.log('PROBLEM', p, v.join(' | '));
}
