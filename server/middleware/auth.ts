import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { z } from 'zod';
import { connectDB, isDbConnected, isDbConfigured } from '../config/db.ts';
import { env } from '../config/env.ts';
import {
  MessModel,
  MonthlyAccountModel,
  UserModel,
  type IMess,
  type IUser,
  type MessMembershipRole,
} from '../models/index.ts';
import { getOrInitAdminConfig, isActiveAdminUser } from '../services/adminService.ts';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: string;
  type: 'access' | 'refresh';
}

export interface AuthenticatedRequest extends Request {
  user?: IUser;
  mess?: IMess;
  messRole?: MessMembershipRole | 'super_admin';
  memberId?: string;
}

export function isValidObjectId(value: unknown): value is string {
  return typeof value === 'string' && mongoose.Types.ObjectId.isValid(value);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function signAccessToken(user: { _id: unknown; email: string; role: string }): string {
  const payload: AuthTokenPayload = {
    sub: String(user._id),
    email: user.email,
    role: user.role,
    type: 'access',
  };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, { expiresIn: env.ACCESS_TOKEN_TTL });
}

export function signRefreshToken(user: { _id: unknown; email: string; role: string }): string {
  const payload: AuthTokenPayload = {
    sub: String(user._id),
    email: user.email,
    role: user.role,
    type: 'refresh',
  };
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, { expiresIn: env.REFRESH_TOKEN_TTL });
}

export function verifyAccessToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as AuthTokenPayload;
  if (decoded.type !== 'access') {
    throw new Error('Invalid access token type');
  }
  return decoded;
}

export function verifyRefreshToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET) as AuthTokenPayload;
  if (decoded.type !== 'refresh') {
    throw new Error('Invalid refresh token type');
  }
  return decoded;
}

export function setRefreshCookie(req: Request, res: Response, refreshToken: string): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    env.APP_URL.startsWith('https://');
  res.cookie('messmate_refresh', refreshToken, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    ...(isHttps ? { partitioned: true } : {}),
    path: '/api/auth',
    maxAge: env.REFRESH_TOKEN_MAX_AGE_MS,
  });
}

export function clearRefreshCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    env.APP_URL.startsWith('https://');
  res.clearCookie('messmate_refresh', {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    ...(isHttps ? { partitioned: true } : {}),
    path: '/api/auth',
  });
}

export async function requireDb(_req: Request, res: Response, next: NextFunction): Promise<void> {
  if (isDbConnected()) {
    next();
    return;
  }
  if (!isDbConfigured()) {
    res.status(503).json({
      error: 'MongoDB Atlas is not configured yet. Please add MONGODB_URI in Secrets.',
      code: 'DB_NOT_CONFIGURED',
    });
    return;
  }
  const ok = await connectDB();
  if (!ok) {
    res.status(503).json({
      error: 'Unable to reach MongoDB Atlas. Please verify MONGODB_URI and network access.',
      code: 'DB_UNAVAILABLE',
    });
    return;
  }
  next();
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const decoded = verifyAccessToken(token);
    if (!isValidObjectId(decoded.sub)) {
      res.status(401).json({ error: 'Invalid session token.' });
      return;
    }

    const user = await UserModel.findById(decoded.sub);
    if (!user || user.accountStatus !== 'active') {
      res.status(401).json({ error: 'Account is inactive or no longer exists.' });
      return;
    }

    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }
}

export async function requireSuperAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.user;
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const config = await getOrInitAdminConfig();
    if (!isActiveAdminUser(user, config)) {
      res.status(403).json({
        error: 'Admin Panel access denied. Only the authorized System Admin can access this resource.',
      });
      return;
    }
    next();
  } catch {
    res.status(500).json({ error: 'Failed to verify Admin authorization.' });
  }
}

export function requireMessMembership(allowedRoles?: Array<MessMembershipRole | 'super_admin'>) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = req.user;
      if (!user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const messIdParam =
        req.params.messId ||
        (typeof req.query.messId === 'string' ? req.query.messId : undefined) ||
        req.body?.messId ||
        (user.activeMessId ? String(user.activeMessId) : undefined) ||
        (user.messMemberships[0]?.messId ? String(user.messMemberships[0].messId) : undefined);
      if (!isValidObjectId(messIdParam)) {
        res.status(400).json({ error: 'Invalid or missing Mess ID.' });
        return;
      }

      const mess = await MessModel.findById(messIdParam);
      if (!mess) {
        res.status(404).json({ error: 'Mess workspace not found.' });
        return;
      }

      const membership = user.messMemberships.find(
        (m) => String(m.messId) === String(mess._id)
      );

      let effectiveRole: MessMembershipRole | 'super_admin' | null = null;
      if (user.role === 'super_admin') {
        effectiveRole = 'super_admin';
      } else if (String(mess.ownerId) === String(user._id)) {
        effectiveRole = 'owner';
      } else if (membership) {
        effectiveRole = membership.role;
      }

      if (!effectiveRole) {
        res.status(403).json({ error: 'Access denied: you are not a member of this Mess.' });
        return;
      }

      if (allowedRoles && allowedRoles.length > 0) {
        const isAllowed =
          effectiveRole === 'super_admin' || allowedRoles.includes(effectiveRole);
        if (!isAllowed) {
          res.status(403).json({ error: 'Insufficient permissions for this action.' });
          return;
        }
      }

      req.mess = mess;
      req.messRole = effectiveRole;
      req.memberId = membership?.memberId ? String(membership.memberId) : undefined;
      next();
    } catch {
      res.status(500).json({ error: 'Failed to verify Mess permissions.' });
    }
  };
}

export function requireSameOriginForCookiePost(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const xrw = req.headers['x-requested-with'];
  const origin = req.headers.origin;
  const host = req.headers.host;

  const allowedHosts = new Set<string>();
  if (host) allowedHosts.add(host);
  for (const candidate of [env.APP_URL, env.CLIENT_URL, ...env.CORS_ORIGINS]) {
    if (!candidate) continue;
    try {
      allowedHosts.add(new URL(candidate).host);
    } catch {
      // Ignore malformed env origin
    }
  }

  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (!allowedHosts.has(originHost) && !originHost.endsWith('.netlify.app') && !originHost.endsWith('.run.app')) {
        res.status(403).json({ error: 'Cross-origin credential request rejected.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid origin header.' });
      return;
    }
  } else if (!xrw) {
    res.status(403).json({ error: 'Missing required request verification header.' });
    return;
  }
  next();
}

function stripDangerousKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripDangerousKeys);
  }
  if (value !== null && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (key.startsWith('$') || key.includes('.')) {
        continue;
      }
      clean[key] = stripDangerousKeys(val);
    }
    return clean;
  }
  return value;
}

export function sanitizeRequestBody(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object') {
    req.body = stripDangerousKeys(req.body);
  }
  next();
}

export function validateSchema<T extends z.ZodTypeAny>(schema: T) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const firstIssue = result.error.issues[0];
      res.status(400).json({
        error: firstIssue ? `${firstIssue.path.join('.') || 'Input'}: ${firstIssue.message}` : 'Invalid request payload.',
      });
      return;
    }
    req.body = result.data;
    next();
  };
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 35,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait a few minutes and try again.' },
});

export async function isMonthFinalized(messId: string, monthKey: string): Promise<boolean> {
  const existing = await MonthlyAccountModel.findOne({ messId, monthKey }).lean();
  return existing?.status === 'finalized';
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || '').slice(0, 64);
}
