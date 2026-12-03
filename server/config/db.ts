import { ServerApiVersion } from 'mongodb';
import mongoose from 'mongoose';
import { v2 as cloudinary } from 'cloudinary';
import { env } from './env.ts';

let lastDbError: string | null = null;
let connectionAttempted = false;

function resolveDbName(uri: string): string {
  try {
    const cleaned = uri.replace(/^mongodb(\+srv)?:\/\/[^/]+/, '');
    const pathPart = cleaned.split('?')[0].replace(/^\/+/, '').trim();
    if (!pathPart || pathPart.toLowerCase() === 'test') {
      return 'messmate';
    }
    return pathPart;
  } catch {
    return 'messmate';
  }
}

if (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export function isCloudinaryConfigured(): boolean {
  return Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
}

export { cloudinary };

export function isDbConfigured(): boolean {
  return Boolean(env.MONGODB_URI);
}

export function isDbConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export function getDbStatus(): {
  configured: boolean;
  connected: boolean;
  readyState: number;
  dbName: string;
  error: string | null;
} {
  return {
    configured: isDbConfigured(),
    connected: isDbConnected(),
    readyState: mongoose.connection.readyState,
    dbName: isDbConnected() ? mongoose.connection.name : resolveDbName(env.MONGODB_URI),
    error: lastDbError,
  };
}

function formatDbErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Unable to connect to MongoDB Atlas';
  if (
    raw.includes('SSL alert number 80') ||
    raw.includes('ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR') ||
    raw.includes('tlsv1 alert internal error')
  ) {
    return 'MongoDB Atlas rejected the TLS handshake (SSL alert 80). Add 0.0.0.0/0 under Atlas Security -> Network Access and confirm your cluster is active.';
  }
  return raw;
}

export async function connectDB(): Promise<boolean> {
  if (!env.MONGODB_URI) {
    lastDbError = 'MONGODB_URI is not configured in environment secrets.';
    return false;
  }
  if (mongoose.connection.readyState === 1) {
    lastDbError = null;
    return true;
  }
  if (mongoose.connection.readyState === 2) {
    return false;
  }
  connectionAttempted = true;
  try {
    const dbName = resolveDbName(env.MONGODB_URI);
    await mongoose.connect(env.MONGODB_URI, {
      dbName,
      serverSelectionTimeoutMS: 5000,
      serverApi: {
        version: ServerApiVersion.v1,
        strict: false,
        deprecationErrors: true,
      },
    });
    await mongoose.connection.db?.admin().ping();
    lastDbError = null;
    return true;
  } catch (err) {
    lastDbError = formatDbErrorMessage(err);
    if (!connectionAttempted) {
      connectionAttempted = true;
    }
    return false;
  }
}

mongoose.connection.on('connected', () => {
  lastDbError = null;
});

mongoose.connection.on('error', (err) => {
  lastDbError = formatDbErrorMessage(err);
});
