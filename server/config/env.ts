import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

function readProvisionedFirebaseProjectId(): string {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
      return parsed.projectId.trim();
    }
  } catch {
    // Ignore if config file is missing
  }
  return 'messmate-a30be';
}

// Ephemeral fallback secrets for local/preview boot when env vars are not yet configured.
// Production deployments should always set JWT_ACCESS_SECRET and JWT_REFRESH_SECRET in Secrets.
const ephemeralAccessSecret = crypto.randomBytes(32).toString('hex');
const ephemeralRefreshSecret = crypto.randomBytes(32).toString('hex');

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: Number(process.env.PORT || 3000),
  APP_URL: (process.env.APP_URL || process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  CLIENT_URL: (process.env.CLIENT_URL || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  MONGODB_URI: (process.env.MONGODB_URI || '').trim(),
  JWT_ACCESS_SECRET: (process.env.JWT_ACCESS_SECRET || '').trim() || ephemeralAccessSecret,
  JWT_REFRESH_SECRET: (process.env.JWT_REFRESH_SECRET || '').trim() || ephemeralRefreshSecret,
  ACCESS_TOKEN_TTL: '15m' as const,
  REFRESH_TOKEN_TTL: '7d' as const,
  REFRESH_TOKEN_MAX_AGE_MS: 7 * 24 * 60 * 60 * 1000,
  CLOUDINARY_CLOUD_NAME: (process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
  CLOUDINARY_API_KEY: (process.env.CLOUDINARY_API_KEY || '').trim(),
  CLOUDINARY_API_SECRET: (process.env.CLOUDINARY_API_SECRET || '').trim(),
  SMTP_HOST: (process.env.SMTP_HOST || process.env.EMAIL_HOST || '').trim(),
  SMTP_PORT: Number(process.env.SMTP_PORT || process.env.EMAIL_PORT || 587),
  SMTP_USER: (process.env.SMTP_USER || process.env.EMAIL_USER || '').trim(),
  SMTP_PASS: (process.env.SMTP_PASS || process.env.EMAIL_PASSWORD || '').trim(),
  SMTP_FROM: (process.env.SMTP_FROM || process.env.EMAIL_FROM || 'MessMate <noreply@messmate.app>').trim(),
  FIREBASE_PROJECT_ID: (process.env.FIREBASE_PROJECT_ID || readProvisionedFirebaseProjectId()).trim(),
  ADMIN_INITIAL_EMAIL: (
    process.env.ADMIN_INITIAL_EMAIL ||
    (process.env.ADMIN_EMAILS || '').split(',')[0] ||
    'hafizurrahmanhafiz145@gmail.com'
  )
    .trim()
    .toLowerCase(),
  ADMIN_INITIAL_PASSWORD: (process.env.ADMIN_INITIAL_PASSWORD || '').trim(),
  CORS_ORIGINS: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean),
};

export function hasCustomJwtSecrets(): boolean {
  return Boolean(process.env.JWT_ACCESS_SECRET && process.env.JWT_REFRESH_SECRET);
}
