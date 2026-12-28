/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the middleware for the shared api security.
 */
import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import { ApiStatus } from '../apiStatus';
import { decryptPayload, signResponse } from './crypto';
import { buildRegistry, matchEntry, type ApiEntry } from './registry';

/*
  Response status codes:
    01 success | 02 failed | 100 data not found | 102 already exists | 111 database / server error
*/
export const toStatusCode = (status: number): string => {
  switch (status) {
    case ApiStatus.SUCCESS:
      return '01';
    case ApiStatus.NO_DATA:
      return '100';
    case ApiStatus.ALREADY_EXISTS:
      return '102';
    case ApiStatus.SERVER_ERROR:
      return '111';
    default:
      return '02';
  }
};

/*
 * This function is used to define the isEnforced type.
*/
export const isEnforced = () => String(process.env.API_SECURITY_ENFORCE ?? 'true').toLowerCase() !== 'false';

let cached: ApiEntry[] | null = null;

/*
 * This function is used to define the getRegistry type.
*/
export const getRegistry = (app: Express): ApiEntry[] => {
  if (!cached) cached = buildRegistry(app);
  return cached;
};

/*
 * This function is used to define the isEnvelope type.
*/
const isEnvelope = (body: unknown): body is { status: number; message?: string; data?: unknown } =>
  typeof body === 'object' &&
  body !== null &&
  typeof (body as { status?: unknown }).status === 'number' &&
  'data' in body;

/*
 * This function is used to define the wrapJson type.
*/
const wrapJson = (response: Response, entry: ApiEntry) => {
  const original = response.json.bind(response);
  response.json = ((body: unknown) => {
    const envelope = isEnvelope(body) ? body : { status: ApiStatus.SUCCESS, message: 'Success', data: body };
    const statusCode = toStatusCode(envelope.status);
    const failed = statusCode !== '01' && statusCode !== '100';
    const data = envelope.data ?? (failed ? [{ statusCode }] : null);
    return original({
      statusCode,
      response: signResponse(entry.key, { statusCode, status: envelope.status, message: envelope.message ?? '', data }),
    });
  }) as Response['json'];
};

/*
 * This function is used to define the reject type.
*/
const reject = (response: Response, entry: ApiEntry, message: string, status: number = ApiStatus.INVALID_REQUEST) => {
  wrapJson(response, entry);
  response.status(400).json({ status, message, data: null });
};

/*
 * This function is used to define the createApiSecurity type.
*/
export const createApiSecurity = (app: Express): RequestHandler =>
  (request: Request, response: Response, next: NextFunction) => {
    if (request.method === 'OPTIONS') return next();

    const pathname = request.originalUrl.split('?')[0];
    if (pathname === '/api/member-app' || pathname.startsWith('/api/member-app/')) {
      return next();
    }
    if (pathname === '/api/public' || pathname.startsWith('/api/public/')) {
      return next();
    }
    // Staff "Website On/Off" toggle: small boolean PATCH; keep JSON unencrypted so the
    // web registry does not need a new token row for this path.
    if (request.method === 'PATCH' && /\/api\/chit-groups\/[^/]+\/website\/?$/.test(pathname)) {
      return next();
    }
    const method = request.method === 'HEAD' ? 'GET' : request.method;
    const entry = matchEntry(getRegistry(app), method, pathname);
    if (!entry) return next(); // exempt route, or unknown route (404 follows)

    const isRead = method === 'GET';
    const isMultipart = String(request.headers['content-type'] ?? '').toLowerCase().startsWith('multipart/');
    const source = (isRead ? request.query : request.body) as Record<string, unknown> | undefined;
    const token = source?.[entry.tokenName];

    // File uploads keep using multipart/form-data; the response is still signed.
    if (typeof token !== 'string') {
      if (isMultipart) {
        wrapJson(response, entry);
        return next();
      }
      if (isEnforced()) return reject(response, entry, `Encrypted payload (${entry.tokenName}) is required.`);
      return next();
    }

    try {
      const plain = decryptPayload(entry.key, token);
      const value = plain && typeof plain === 'object' ? plain : {};
      if (isRead) {
        Object.defineProperty(request, 'query', { value, writable: true, configurable: true, enumerable: true });
      } else {
        request.body = value;
      }
    } catch {
      return reject(response, entry, 'Invalid or tampered payload.');
    }

    wrapJson(response, entry);
    return next();
  };
