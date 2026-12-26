/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 26/12/2026
 * @description CORS origins for staff web, Expo web, and native apps (no Origin).
 */
import cors from 'cors';

const DEFAULT_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:8081',
  'http://127.0.0.1:8081',
  'https://chitcare.buildnexdev.in',
];

const isLocalBrowser = (origin: string) =>
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);

export const allowedOriginList = () => {
  const fromEnv = (process.env.CORS_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return [...new Set([...fromEnv, ...DEFAULT_ORIGINS])];
};

export const corsMiddleware = cors({
  credentials: true,
  methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  origin: (origin, callback) => {
    if (!origin || allowedOriginList().includes(origin) || isLocalBrowser(origin)) {
      callback(null, true);
      return;
    }
    callback(null, false);
  },
});
