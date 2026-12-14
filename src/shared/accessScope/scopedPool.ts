/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the scoped pool for the access scope.
 */
import type { Pool, PoolConnection } from 'mysql2/promise';
import { getAccessScope } from './scopeContext';
import { applyAccessScope } from './sqlScope';

/*
  Wraps the shared pool (and every connection taken from it) so that, while a request scope is
  active, each query is rewritten by applyAccessScope. Outside a request (startup migrations,
  login lookups, background jobs) queries run untouched.
*/

type QueryLike = (sql: unknown, values?: unknown) => Promise<unknown>;

/*
 * This function is used to define the rewriteArgs type.
*/
const rewriteArgs = (args: unknown[]): unknown[] => {
  const scope = getAccessScope();
  if (!scope) return args;
  const [first, second, ...rest] = args;
  if (typeof first === 'string') {
    const scoped = applyAccessScope(first, second, scope);
    return [scoped.sql, ...(second === undefined && scoped.values === undefined ? [] : [scoped.values]), ...rest];
  }
  if (first && typeof first === 'object' && typeof (first as { sql?: unknown }).sql === 'string') {
    const options = first as { sql: string; values?: unknown };
    const scoped = applyAccessScope(options.sql, options.values ?? second, scope);
    return [{ ...options, sql: scoped.sql, values: scoped.values }, ...(second === undefined ? [] : [second]), ...rest];
  }
  return args;
};

/*
 * This function is used to define the wrapConnection type.
*/
const wrapConnection = (connection: PoolConnection): PoolConnection =>
  new Proxy(connection, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, target);
      if (prop === 'query' || prop === 'execute') {
        return (...args: unknown[]) => (value as QueryLike).apply(target, rewriteArgs(args) as [unknown, unknown]);
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

/*
 * This function is used to define the createScopedPool type.
*/
export const createScopedPool = (raw: Pool): Pool =>
  new Proxy(raw, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (prop === 'query' || prop === 'execute') {
        return (...args: unknown[]) => (value as QueryLike).apply(target, rewriteArgs(args) as [unknown, unknown]);
      }
      if (prop === 'getConnection') {
        return async () => wrapConnection((await (value as () => Promise<PoolConnection>).call(target)) as PoolConnection);
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
