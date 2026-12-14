/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the jwt for the config.
 */
export const jwtConfig = {
  algorithm: 'HS256' as const,
  secret: process.env.JWT_SECRET ?? 'chit_dev_jwt_secret_change_me',
  accessExpiresIn: process.env.JWT_EXPIRES_IN ?? '8h',
  refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  issuer: process.env.JWT_ISSUER ?? 'buildnexdev-chitcare-api',
  audience: process.env.JWT_AUDIENCE ?? 'buildnexdev-chitcare-clients',
};

if (!process.env.JWT_SECRET) {
  console.warn(
    '[jwt] JWT_SECRET is not set in .env. Using development fallback — set a strong secret before production.'
  );
}
