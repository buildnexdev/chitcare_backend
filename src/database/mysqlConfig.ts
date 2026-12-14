/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the mysql config for the database.
 */
import 'dotenv/config';
import type { ConnectionOptions } from 'mysql2/promise';

/*
 * This function is used to define the envFlag type.
*/
function envFlag(name: string, defaultValue = false): boolean {
  const raw = process.env[name];
  if (raw == null || raw === '') {
    return defaultValue;
  }
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

export const mysqlHost = process.env.DB_HOST ?? '127.0.0.1';
export const mysqlPort = Number(process.env.DB_PORT ?? 3306);
export const mysqlUser = process.env.DB_USER ?? 'root';
export const mysqlPassword = process.env.DB_PASSWORD ?? 'root';
export const mysqlDatabase = process.env.DB_NAME ?? 'chitcare_db';

if (!Number.isInteger(mysqlPort) || mysqlPort < 1 || mysqlPort > 65535) {
  throw new Error('Database port must be an integer between 1 and 65535.');
}

const sslEnabled = envFlag('DB_SSL');

/**
 * MySQL 8 caching_sha2_password needs TLS, a pinned serverPublicKey, or
 * allowPublicKeyRetrieval. Default to retrieval when TLS is off so local MAMP
 * and typical private-network hosts can connect. Set DB_SSL=true in production
 * when the server supports it, or DB_ALLOW_PUBLIC_KEY_RETRIEVAL=false to refuse.
 */
const allowPublicKeyRetrieval = envFlag('DB_ALLOW_PUBLIC_KEY_RETRIEVAL', !sslEnabled);

const sslAuth: Pick<ConnectionOptions, 'ssl' | 'allowPublicKeyRetrieval'> = sslEnabled
  ? {
      ssl: {
        rejectUnauthorized: envFlag('DB_SSL_REJECT_UNAUTHORIZED', true),
      },
    }
  : { allowPublicKeyRetrieval };

export const mysqlBaseOptions: ConnectionOptions = {
  host: mysqlHost,
  port: mysqlPort,
  user: mysqlUser,
  password: mysqlPassword,
  ...sslAuth,
};
