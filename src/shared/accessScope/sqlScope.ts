/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the sql scope for the shared access scope.
 */
import type { AccessScope } from './scopeContext';
import { getTableScope, type TableScope } from './scopeMetadata';

/*
  Central SQL scoping.

  Every statement issued through the shared pool while a request scope is active is rewritten so
  it can only touch rows of the signed-in user's company (and branch for branch users):

    SELECT ... FROM tbl t JOIN other o ...   ->  FROM (SELECT * FROM tbl WHERE <scope>) t JOIN (...) o
    UPDATE / DELETE tbl ...                  ->  WHERE (<scope>) AND (<original where>)
    INSERT INTO tbl (cols) VALUES (...)      ->  companyId / branch column are appended automatically

  The scope values come from the server (tblUser), never from request input.
*/

type TokenType = 'ws' | 'word' | 'quoted' | 'string' | 'num' | 'punct' | 'param';

/*
 * This function is used to define the Token type.
*/
type Token = { type: TokenType; text: string };

const RESERVED_AFTER_TABLE = new Set([
  'SET', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'CROSS', 'NATURAL', 'STRAIGHT_JOIN', 'ON', 'USING',
  'ORDER', 'GROUP', 'HAVING', 'LIMIT', 'UNION', 'FOR', 'LOCK', 'USE', 'FORCE', 'IGNORE', 'PARTITION', 'VALUES',
  'VALUE', 'SELECT', 'INTO', 'FROM', 'WINDOW', 'PROCEDURE',
]);

/*
 * This function is used to define the tokenize type.
*/
const tokenize = (sql: string): Token[] => {
  const tokens: Token[] = [];
  const n = sql.length;
  let i = 0;
  while (i < n) {
    const ch = sql[i];
    if (/\s/.test(ch)) {
      let j = i + 1;
      while (j < n && /\s/.test(sql[j])) j += 1;
      tokens.push({ type: 'ws', text: sql.slice(i, j) });
      i = j;
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      const j = end === -1 ? n : end + 2;
      tokens.push({ type: 'ws', text: sql.slice(i, j) });
      i = j;
    } else if (ch === '#' || (ch === '-' && sql[i + 1] === '-' && /\s/.test(sql[i + 2] ?? ' '))) {
      let j = i;
      while (j < n && sql[j] !== '\n') j += 1;
      tokens.push({ type: 'ws', text: sql.slice(i, j) });
      i = j;
    } else if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === '\\') j += 2;
        else if (sql[j] === ch) {
          if (sql[j + 1] === ch) j += 2;
          else break;
        } else j += 1;
      }
      tokens.push({ type: 'string', text: sql.slice(i, Math.min(j + 1, n)) });
      i = Math.min(j + 1, n);
    } else if (ch === '`') {
      let j = i + 1;
      while (j < n && sql[j] !== '`') j += 1;
      tokens.push({ type: 'quoted', text: sql.slice(i, Math.min(j + 1, n)) });
      i = Math.min(j + 1, n);
    } else if (/[A-Za-z_@]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$@]/.test(sql[j])) j += 1;
      tokens.push({ type: 'word', text: sql.slice(i, j) });
      i = j;
    } else if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[0-9A-Za-z_.]/.test(sql[j])) j += 1;
      tokens.push({ type: 'num', text: sql.slice(i, j) });
      i = j;
    } else if (ch === '?') {
      tokens.push({ type: 'param', text: '?' });
      i += 1;
    } else {
      tokens.push({ type: 'punct', text: ch });
      i += 1;
    }
  }
  return tokens;
};

/*
 * This function is used to define the isWs type.
*/
const isWs = (t: Token | undefined) => !t || t.type === 'ws';

/*
 * This function is used to define the upper type.
*/
const upper = (t: Token | undefined) => (t && t.type === 'word' ? t.text.toUpperCase() : '');

/*
 * This function is used to define the identName type.
*/
const identName = (t: Token) => (t.type === 'quoted' ? t.text.slice(1, -1) : t.text);

/*
 * This function is used to define the nextSig type.
*/
const nextSig = (tokens: Token[], from: number): number => {
  let i = from;
  while (i < tokens.length && isWs(tokens[i])) i += 1;
  return i;
};

/*
 * This function is used to define the matchingParen type.
*/
const matchingParen = (tokens: Token[], open: number): number => {
  let depth = 0;
  for (let i = open; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type !== 'punct') continue;
    if (t.text === '(') depth += 1;
    else if (t.text === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
};

/*
 * This function is used to define the quote type.
*/
const quote = (name: string) => `\`${name.replace(/`/g, '')}\``;

const predicateFor = (meta: TableScope, ref: string | null, scope: AccessScope): string => {
  const col = (name: string) => (ref ? `${ref}.${quote(name)}` : quote(name));
  const parts: string[] = [];
  if (meta.companyCol) parts.push(`${col(meta.companyCol)} = ${scope.companyId}`);
  if (!scope.isAdmin && scope.branchId) {
    const branchId = Number(scope.branchId);
    if (meta.branchSql) {
      parts.push(`(${meta.branchSql(ref ?? quote(meta.table), branchId)})`);
    } else if (meta.branchCol) {
      parts.push(
        meta.sharedWhenNoBranch
          ? `(${col(meta.branchCol)} = ${branchId} OR ${col(meta.branchCol)} IS NULL)`
          : `${col(meta.branchCol)} = ${branchId}`
      );
    }
  }
  return parts.length ? parts.join(' AND ') : '1 = 1';
};

type Target = { meta: TableScope; ref: string };

/** Parses `tbl [AS] [alias]` starting at token index `start` (first token of the table name). */
const parseTableRef = (
  tokens: Token[],
  start: number
): { name: string; nameEnd: number; aliasEnd: number; alias: string | null } | null => {
  const first = tokens[start];
  if (!first || (first.type !== 'word' && first.type !== 'quoted')) return null;
  const afterName = nextSig(tokens, start + 1);
  if (tokens[afterName]?.type === 'punct' && tokens[afterName].text === '.') return null; // db.table
  if (tokens[afterName]?.type === 'punct' && tokens[afterName].text === '(') return null; // function call
  let aliasEnd = start;
  let alias: string | null = null;
  const k = afterName;
  if (upper(tokens[k]) === 'AS') {
    const a = nextSig(tokens, k + 1);
    if (tokens[a] && (tokens[a].type === 'word' || tokens[a].type === 'quoted')) {
      alias = tokens[a].text;
      aliasEnd = a;
    }
  } else if (
    tokens[k] &&
    (tokens[k].type === 'quoted' || (tokens[k].type === 'word' && !RESERVED_AFTER_TABLE.has(upper(tokens[k]))))
  ) {
    alias = tokens[k].text;
    aliasEnd = k;
  }
  return { name: identName(first), nameEnd: start, aliasEnd, alias };
};

const firstKeyword = (tokens: Token[]): string => {
  for (const t of tokens) {
    if (t.type === 'ws' || (t.type === 'punct' && t.text === '(')) continue;
    return upper(t);
  }
  return '';
};

type Rewritten = { sql: string; changed: boolean; bulkParam?: { index: number; values: unknown[] } };

/** Inserts `pred` into the depth-0 WHERE of a statement (or creates one). */
const injectWhere = (out: string[], tokens: Token[], from: number, pred: string): void => {
  let depth = 0;
  let whereIdx = -1;
  let endIdx = tokens.length;
  let stopIdx = -1;
  for (let i = from; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type === 'punct') {
      if (t.text === '(') depth += 1;
      else if (t.text === ')') depth -= 1;
      else if (t.text === ';' && depth === 0) {
        endIdx = i;
        break;
      }
    } else if (depth === 0 && t.type === 'word') {
      const w = t.text.toUpperCase();
      if (w === 'WHERE' && whereIdx === -1) whereIdx = i;
      else if (stopIdx === -1 && (w === 'ORDER' || w === 'LIMIT' || w === 'GROUP' || w === 'HAVING')) stopIdx = i;
    }
  }
  if (whereIdx !== -1) {
    out[whereIdx] = `WHERE (${pred}) AND (`;
    const closeAt = stopIdx !== -1 && stopIdx > whereIdx ? stopIdx : endIdx;
    out[closeAt - 1] = `${out[closeAt - 1]}) `;
    // keep spacing readable when closing right before the next clause
    return;
  }
  const at = stopIdx !== -1 ? stopIdx : endIdx;
  out[at > 0 ? at - 1 : 0] = `${out[at > 0 ? at - 1 : 0]} WHERE ${pred} `;
};

const rewriteTokens = (tokens: Token[], scope: AccessScope, params: unknown): Rewritten => {
  const kind = firstKeyword(tokens);
  if (!['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REPLACE'].includes(kind)) {
    return { sql: tokens.map((t) => t.text).join(''), changed: false };
  }

  // Multiple statements in one call are not rewritten (none are issued from request handlers).
  let depth = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type === 'punct') {
      if (t.text === '(') depth += 1;
      else if (t.text === ')') depth -= 1;
      else if (t.text === ';' && depth === 0 && nextSig(tokens, i + 1) < tokens.length) {
        return { sql: tokens.map((x) => x.text).join(''), changed: false };
      }
    }
  }

  const out = tokens.map((t) => t.text);
  let changed = false;
  let bulkParam: Rewritten['bulkParam'];
  const consumed = new Set<number>(); // token indexes that belong to a DML target / replaced reference
  let firstFromSkipped = kind !== 'DELETE';

  const target: Target[] = [];
  const first = nextSig(tokens, 0);

  if (kind === 'UPDATE') {
    let p = first;
    while (['LOW_PRIORITY', 'IGNORE'].includes(upper(tokens[nextSig(tokens, p + 1)]))) p = nextSig(tokens, p + 1);
    const ref = parseTableRef(tokens, nextSig(tokens, p + 1));
    if (ref) {
      const meta = getTableScope(ref.name);
      if (meta) target.push({ meta, ref: ref.alias ?? quote(ref.name) });
      for (let i = ref.nameEnd; i <= ref.aliasEnd; i += 1) consumed.add(i);
    }
  }

  if (kind === 'INSERT' || kind === 'REPLACE') {
    let p = first;
    for (;;) {
      const nx = nextSig(tokens, p + 1);
      if (upper(tokens[nx]) === 'INTO') {
        p = nx;
        break;
      }
      if (nx >= tokens.length || !['LOW_PRIORITY', 'DELAYED', 'HIGH_PRIORITY', 'IGNORE'].includes(upper(tokens[nx]))) break;
      p = nx;
    }
    const nameIdx = nextSig(tokens, p + 1);
    const nameTok = tokens[nameIdx];
    const meta = nameTok && (nameTok.type === 'word' || nameTok.type === 'quoted') ? getTableScope(identName(nameTok)) : undefined;
    if (meta) {
      const open = nextSig(tokens, nameIdx + 1);
      if (tokens[open]?.type === 'punct' && tokens[open].text === '(') {
        const close = matchingParen(tokens, open);
        const cols = new Set<string>();
        for (let i = open + 1; i < close; i += 1) {
          if (tokens[i].type === 'word' || tokens[i].type === 'quoted') cols.add(identName(tokens[i]).toLowerCase());
        }
        const add: { column: string; value: number }[] = [];
        if (meta.companyCol && !cols.has(meta.companyCol.toLowerCase())) add.push({ column: meta.companyCol, value: scope.companyId });
        if (!scope.isAdmin && scope.branchId && meta.branchCol && !cols.has(meta.branchCol.toLowerCase())) {
          add.push({ column: meta.branchCol, value: Number(scope.branchId) });
        }
        const valuesIdx = nextSig(tokens, close + 1);
        const kw = upper(tokens[valuesIdx]);
        if (add.length && (kw === 'VALUES' || kw === 'VALUE')) {
          out[close - 1] = `${out[close - 1]}${add.map((a) => `, ${quote(a.column)}`).join('')}`;
          const extra = add.map((a) => `, ${a.value}`).join('');
          const afterValues = nextSig(tokens, valuesIdx + 1);
          if (tokens[afterValues]?.type === 'param') {
            let index = 0;
            for (let i = 0; i < afterValues; i += 1) if (tokens[i].type === 'param') index += 1;
            if (Array.isArray(params) && Array.isArray(params[index])) {
              bulkParam = {
                index,
                values: (params[index] as unknown[][]).map((row) => [...row, ...add.map((a) => a.value)]),
              };
            }
          } else {
            let cursor = afterValues;
            for (;;) {
              if (!(tokens[cursor]?.type === 'punct' && tokens[cursor].text === '(')) break;
              const rowClose = matchingParen(tokens, cursor);
              if (rowClose === -1) break;
              out[rowClose - 1] = `${out[rowClose - 1]}${extra}`;
              const comma = nextSig(tokens, rowClose + 1);
              if (tokens[comma]?.type === 'punct' && tokens[comma].text === ',') cursor = nextSig(tokens, comma + 1);
              else break;
            }
          }
          changed = true;
        }
      }
      for (let i = nameIdx; i <= nameIdx; i += 1) consumed.add(i);
    }
  }

  // FROM / JOIN table references are replaced by scoped derived tables.
  const replaceRef = (startIdx: number): { done: number } | null => {
    const ref = parseTableRef(tokens, startIdx);
    if (!ref || consumed.has(startIdx)) return null;
    const meta = getTableScope(ref.name);
    if (!meta) return null;
    const alias = ref.alias ?? quote(ref.name);
    out[startIdx] = `(SELECT * FROM ${quote(meta.table)} WHERE ${predicateFor(meta, null, scope)}) ${alias}`;
    for (let i = startIdx + 1; i <= ref.aliasEnd; i += 1) out[i] = '';
    changed = true;
    return { done: ref.aliasEnd };
  };

  const deleteTargets: Target[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const w = upper(tokens[i]);
    if (w !== 'FROM' && w !== 'JOIN' && w !== 'STRAIGHT_JOIN') continue;
    const startIdx = nextSig(tokens, i + 1);
    if (tokens[startIdx]?.type === 'punct') continue;

    if (w === 'FROM' && !firstFromSkipped) {
      firstFromSkipped = true;
      const ref = parseTableRef(tokens, startIdx);
      if (ref) {
        const meta = getTableScope(ref.name);
        if (meta) deleteTargets.push({ meta, ref: ref.alias ?? quote(ref.name) });
        for (let k = startIdx; k <= ref.aliasEnd; k += 1) consumed.add(k);
      }
      continue;
    }

    let result = replaceRef(startIdx);
    if (w === 'FROM') {
      // comma separated FROM list
      let last = result ? result.done : startIdx;
      for (;;) {
        const comma = nextSig(tokens, last + 1);
        if (!(tokens[comma]?.type === 'punct' && tokens[comma].text === ',')) break;
        const nx = nextSig(tokens, comma + 1);
        if (tokens[nx]?.type === 'punct') break;
        result = replaceRef(nx);
        const ref = parseTableRef(tokens, nx);
        last = result ? result.done : ref ? ref.aliasEnd : nx;
      }
    }
  }

  const dml = [...target, ...deleteTargets];
  if (dml.length) {
    const pred = dml.map((d) => predicateFor(d.meta, d.ref, scope)).join(' AND ');
    injectWhere(out, tokens, 0, pred);
    changed = true;
  }

  return { sql: out.join(''), changed, bulkParam };
};

const cache = new Map<string, Rewritten>();

export type ScopedQuery = { sql: string; values: unknown };

export const applyAccessScope = (sql: string, values: unknown, scope: AccessScope): ScopedQuery => {
  if (typeof sql !== 'string' || !sql) return { sql, values };
  const key = `${scope.companyId}|${scope.isAdmin ? 'A' : scope.branchId}|${sql}`;
  let result = cache.get(key);
  if (!result || result.bulkParam) {
    result = rewriteTokens(tokenize(sql), scope, values);
    if (!result.bulkParam) {
      if (cache.size > 3000) cache.clear();
      cache.set(key, result);
    }
  }
  if (!result.changed) return { sql, values };
  if (result.bulkParam && Array.isArray(values)) {
    const next = [...values];
    next[result.bulkParam.index] = result.bulkParam.values;
    return { sql: result.sql, values: next };
  }
  return { sql: result.sql, values };
};
