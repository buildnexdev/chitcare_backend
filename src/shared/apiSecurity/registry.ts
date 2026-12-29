/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the registry for the shared api security.
 */
import type { Express } from 'express';
import { deriveApiKey } from './crypto';

/*
 * This function is used to define the ApiEntry type.
*/
export type ApiEntry = {
  method: string;
  pattern: string;
  tokenName: string;
  keyName: string;
  key: string;
  segments: string[];
};

/** Calls that stay as normal (un-encrypted) requests. */
export const EXEMPT_ROUTES = new Set<string>([
  'POST /api/auth/login',
  'POST /api/auth/refresh',
  'POST /api/auth/logout',
  'POST /api/auth/biometric/register/options',
  'POST /api/auth/biometric/register/verify',
  'POST /api/auth/biometric/login/options',
  'POST /api/auth/biometric/login/verify',
  'GET /api/health',
  'GET /api/health/db',
  'GET /api/meta/status-codes',
  'POST /api/member-app/login',
  'GET /api/member-app/profile',
  'GET /api/member-app/groups',
  'GET /api/member-app/collections',
  'GET /api/member-app/dues',
  'GET /api/member-app/receipts',
  'GET /api/public/chit-groups',
  'GET /api/public/chit-groups/:groupId',
  'GET /api/public/branches',
  'POST /api/public/enquiries',
  'PATCH /api/chit-groups/:groupId/website',
]);

const VERBS: Record<string, string> = {
  GET: 'Fetch',
  POST: 'Add',
  PUT: 'Update',
  PATCH: 'Modify',
  DELETE: 'Delete',
};

const KEEP_PLURAL = new Set(['pos', 'status', 'access', 'news', 'address', 'bonus', 'series', 'analysis']);

/*
 * This function is used to define the singular type.
*/
const singular = (word: string) => {
  const lower = word.toLowerCase();
  if (KEEP_PLURAL.has(lower) || lower.length <= 3 || !lower.endsWith('s')) return word;
  if (/(ss|us|is)$/.test(lower)) return word;
  if (lower.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (/(ches|shes|xes|sses|zes)$/.test(lower)) return word.slice(0, -2);
  return word.slice(0, -1);
};

/*
 * This function is used to define the pascal type.
*/
const pascal = (segment: string) =>
  segment
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

/** e.g. POST /api/roles -> AddRole, GET /api/roles -> FetchRoleList, PUT /api/roles/:id -> UpdateRole */
const baseName = (method: string, pattern: string) => {
  const segments = pattern.split('/').filter(Boolean);
  if (segments[0] === 'api') segments.shift();
  const parts: string[] = [];
  segments.forEach((segment) => {
    if (segment.startsWith(':') || /[*{(]/.test(segment)) return;
    parts.push(pascal(singular(segment)));
  });
  const last = segments[segments.length - 1] ?? '';
  const isCollectionRead = method === 'GET' && !last.startsWith(':');
  return `${VERBS[method] ?? pascal(method.toLowerCase())}${parts.join('')}${isCollectionRead ? 'List' : ''}`;
};

/*
 * This function is used to define the Layer type.
*/
type Layer = {
  rawPath?: string | string[];
  route?: { path?: string | string[]; methods?: Record<string, boolean> };
  handle?: { stack?: Layer[] };
};

/*
 * This function is used to define the joinPath type.
*/
const joinPath = (prefix: string, path: string) => {
  const joined = `${prefix}/${path}`.replace(/\/+/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
};

/*
 * This function is used to define the collect type.
*/
const collect = (stack: Layer[], prefix: string, out: Array<{ method: string; pattern: string }>) => {
  for (const layer of stack) {
    const raw = layer.rawPath;
    const paths = (Array.isArray(raw) ? raw : [raw ?? '/']).filter((value): value is string => typeof value === 'string');
    if (layer.route) {
      const routePaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path ?? '/'];
      const methods = Object.keys(layer.route.methods ?? {}).filter((m) => VERBS[m.toUpperCase()]);
      for (const routePath of routePaths) {
        if (typeof routePath !== 'string') continue;
        for (const method of methods) out.push({ method: method.toUpperCase(), pattern: joinPath(prefix, routePath) });
      }
    } else if (layer.handle?.stack) {
      for (const mount of paths) collect(layer.handle.stack, joinPath(prefix, mount), out);
    }
  }
};

/*
 * This function is used to define the buildRegistry type.
*/
export const buildRegistry = (app: Express): ApiEntry[] => {
  const router = (app as unknown as { router?: { stack?: Layer[] } }).router;
  const found: Array<{ method: string; pattern: string }> = [];
  collect(router?.stack ?? [], '/', found);

  const used = new Set<string>();
  const entries: ApiEntry[] = [];
  for (const { method, pattern } of found) {
    if (!pattern.startsWith('/api/') || EXEMPT_ROUTES.has(`${method} ${pattern}`)) continue;
    if (/[*{(]/.test(pattern)) continue; // wildcard / regex routes are not supported
    const base = baseName(method, pattern);
    let name = base;
    for (let counter = 2; used.has(name); counter += 1) name = `${base}${counter}`;
    used.add(name);
    const keyName = `${name}Key`;
    entries.push({
      method,
      pattern,
      tokenName: `${name}Token`,
      keyName,
      key: deriveApiKey(keyName),
      segments: pattern.split('/').filter(Boolean),
    });
  }
  return entries;
};

/** Find the API entry for a concrete request; the most specific (most literal segments) pattern wins. */
export const matchEntry = (entries: ApiEntry[], method: string, pathname: string): ApiEntry | null => {
  const parts = pathname.split('/').filter(Boolean);
  let best: ApiEntry | null = null;
  let bestScore = -1;
  for (const entry of entries) {
    if (entry.method !== method || entry.segments.length !== parts.length) continue;
    let score = 0;
    let ok = true;
    for (let i = 0; i < parts.length; i += 1) {
      const pattern = entry.segments[i];
      if (pattern.startsWith(':')) continue;
      if (pattern.toLowerCase() !== parts[i].toLowerCase()) {
        ok = false;
        break;
      }
      score += 1;
    }
    if (ok && score > bestScore) {
      best = entry;
      bestScore = score;
    }
  }
  return best;
};
