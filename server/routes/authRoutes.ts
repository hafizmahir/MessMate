import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getFirebaseAdminAuth } from 'firebase-admin/auth';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env.ts';
import {
  authRateLimiter,
  clearRefreshCookie,
  hashToken,
  isValidObjectId,
  requireAuth,
  requireDb,
  requireSameOriginForCookiePost,
  setRefreshCookie,
  signAccessToken,
  signRefreshToken,
  validateSchema,
  verifyRefreshToken,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { MemberModel, MessModel, UserModel, type IUser } from '../models/index.ts';
import {
  ensureDefaultMessMembership,
  getOrInitAdminConfig,
  isActiveAdminUser,
} from '../services/adminService.ts';
import { sendEmailNotification } from '../services/emailService.ts';

const router = Router();

function getFirebaseVerifierAuth() {
  const adminApp = getApps().length
    ? getApp()
    : initializeApp({ projectId: env.FIREBASE_PROJECT_ID });
  return getFirebaseAdminAuth(adminApp);
}

const firebaseGoogleSchema = z.object({
  idToken: z.string().min(20).max(8000),
  portalMode: z.enum(['member', 'admin']).optional().default('member'),
  preferredLanguage: z.enum(['en', 'bn']).optional().default('en'),
});

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().max(32).optional().default(''),
  password: z.string().min(8).max(128),
  preferredLanguage: z.enum(['en', 'bn']).optional().default('en'),
});

const loginSchema = z
  .object({
    identifier: z.string().trim().min(3).max(160).optional(),
    email: z.string().trim().min(3).max(160).optional(),
    password: z.string().min(1).max(128),
    portalMode: z.enum(['member', 'admin']).optional().default('member'),
  })
  .refine((d) => Boolean(d.identifier || d.email), {
    message: 'Please provide an email address or phone number.',
  });

function normalizePhoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('880') && digits.length === 13) {
    return digits.slice(2);
  }
  return digits;
}

const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(160),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(16).max(200),
  newPassword: z.string().min(8).max(128),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().max(32).optional(),
  profileImage: z.string().trim().max(24000).optional(),
  preferredLanguage: z.enum(['en', 'bn']).optional(),
  activeMessId: z.string().trim().optional(),
  address: z.string().trim().max(240).optional(),
  emergencyContact: z.string().trim().max(120).optional(),
});

export async function serializeUser(user: IUser) {
  const messIds = user.messMemberships.map((m) => m.messId);
  const messes = messIds.length
    ? await MessModel.find({ _id: { $in: messIds } })
        .select('_id name messCode settings.financialSettings.currency ownerId')
        .lean()
    : [];

  const messMap = new Map(messes.map((m) => [String(m._id), m]));

  const memberships = user.messMemberships
    .filter((m) => messMap.has(String(m.messId)))
    .map((m) => {
      const messInfo = messMap.get(String(m.messId));
      const isOwner = String(messInfo?.ownerId) === String(user._id);
      return {
        messId: String(m.messId),
        messName: messInfo?.name || 'Mess Workspace',
        messCode: messInfo?.messCode || '',
        currency: messInfo?.settings?.financialSettings?.currency || 'BDT',
        memberId: m.memberId ? String(m.memberId) : undefined,
        role: isOwner ? 'owner' : m.role,
        joinedAt: m.joinedAt,
      };
    });

  const activeMessId =
    user.activeMessId && memberships.some((m) => m.messId === String(user.activeMessId))
      ? String(user.activeMessId)
      : memberships[0]?.messId;

  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    phone: user.phone,
    profileImage: user.profileImage,
    role: user.role,
    accountStatus: user.accountStatus,
    preferredLanguage: user.preferredLanguage,
    emailVerified: user.emailVerified,
    activeMessId,
    messMemberships: memberships,
  };
}

router.post(
  '/register',
  requireDb,
  authRateLimiter,
  validateSchema(registerSchema),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const { name, email, phone, password, preferredLanguage } = req.body as z.infer<
        typeof registerSchema
      >;
      const normalizedEmail = email.toLowerCase();
      const adminConfig = await getOrInitAdminConfig();
      if (normalizedEmail === adminConfig.activeAdminEmail.toLowerCase()) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const existing = await UserModel.findOne({ email: normalizedEmail }).lean();
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 12);
      const user = await UserModel.create({
        name,
        email: normalizedEmail,
        phone,
        passwordHash,
        role: 'member', // Always non-privileged at registration
        accountStatus: 'active',
        preferredLanguage,
        emailVerified: true,
        messMemberships: [],
      });

      await ensureDefaultMessMembership(user);

      const accessToken = signAccessToken(user);
      const refreshToken = signRefreshToken(user);
      user.refreshTokenHash = hashToken(refreshToken);
      await user.save();

      setRefreshCookie(req, res, refreshToken);
      res.status(201).json({
        accessToken,
        user: await serializeUser(user),
      });
    } catch {
      res.status(500).json({ error: 'Failed to create account.' });
    }
  }
);

router.post(
  '/login',
  requireDb,
  authRateLimiter,
  validateSchema(loginSchema),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const { identifier, email, password } = req.body as z.infer<typeof loginSchema>;
      const rawLogin = (identifier || email || '').trim();

      const adminConfig = await getOrInitAdminConfig();

      let user: IUser | null = null;
      if (rawLogin.includes('@')) {
        user = await UserModel.findOne({ email: rawLogin.toLowerCase() }).select('+passwordHash');
      } else {
        const targetDigits = normalizePhoneDigits(rawLogin);
        if (targetDigits.length < 6) {
          res.status(401).json({ error: 'Invalid phone number or password.' });
          return;
        }
        const candidates = await UserModel.find({
          phone: { $exists: true, $ne: '' },
        }).select('+passwordHash');
        const matched = candidates.filter(
          (c) => normalizePhoneDigits(c.phone || '') === targetDigits
        );
        if (matched.length === 1) {
          user = matched[0];
        } else if (matched.length > 1) {
          for (const candidate of matched) {
            if (candidate.passwordHash && (await bcrypt.compare(password, candidate.passwordHash))) {
              user = candidate;
              break;
            }
          }
          if (!user) user = matched[0];
        }
      }

      if (!user) {
        res.status(401).json({ error: 'Invalid email, phone number, or password.' });
        return;
      }

      if (user.accountStatus !== 'active') {
        res.status(403).json({ error: 'Your account is currently suspended or inactive.' });
        return;
      }

      if (!user.passwordHash) {
        res.status(401).json({
          error:
            'This account uses Google Sign-In and does not have a password yet. Sign in with Google, or submit a Manager request / set a password first.',
        });
        return;
      }

      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        res.status(401).json({ error: 'Invalid email, phone number, or password.' });
        return;
      }

      const requestedPortal = (req.body as { portalMode?: string }).portalMode;
      if (requestedPortal === 'admin') {
        if (!isActiveAdminUser(user, adminConfig)) {
          res.status(403).json({
            error:
              'Admin Panel access denied. Only the authorized System Admin can access /admin.',
          });
          return;
        }
      }

      await ensureDefaultMessMembership(user);
      const serialized = await serializeUser(user);

      const accessToken = signAccessToken(user);
      const refreshToken = signRefreshToken(user);
      user.refreshTokenHash = hashToken(refreshToken);
      await user.save();

      setRefreshCookie(req, res, refreshToken);
      res.json({
        accessToken,
        user: serialized,
      });
    } catch {
      res.status(500).json({ error: 'Sign-in failed. Please try again.' });
    }
  }
);

router.post(
  '/firebase-google',
  requireDb,
  authRateLimiter,
  validateSchema(firebaseGoogleSchema),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const { idToken, portalMode, preferredLanguage } = req.body as z.infer<
        typeof firebaseGoogleSchema
      >;

      const decoded = await getFirebaseVerifierAuth().verifyIdToken(idToken);
      if (!decoded.email || decoded.email_verified !== true) {
        res.status(403).json({
          error: 'A verified Google email address is required to sign in.',
        });
        return;
      }

      const normalizedEmail = decoded.email.trim().toLowerCase();
      const adminConfig = await getOrInitAdminConfig();
      const matchesActiveAdminEmail =
        normalizedEmail === adminConfig.activeAdminEmail.trim().toLowerCase();

      let user = await UserModel.findOne({
        $or: [{ email: normalizedEmail }, { firebaseUid: decoded.uid }],
      });

      if (!user) {
        user = await UserModel.create({
          name: (decoded.name || normalizedEmail.split('@')[0] || 'MessMate User').slice(0, 80),
          email: normalizedEmail,
          phone: decoded.phone_number || '',
          authProvider: 'google',
          firebaseUid: decoded.uid,
          profileImage: typeof decoded.picture === 'string' ? decoded.picture.slice(0, 500) : undefined,
          role: matchesActiveAdminEmail ? 'super_admin' : 'member',
          accountStatus: 'active',
          preferredLanguage,
          emailVerified: true,
          messMemberships: [],
        });
        if (matchesActiveAdminEmail && !adminConfig.adminUserId) {
          adminConfig.adminUserId = user._id;
          await adminConfig.save();
        }
      } else {
        if (user.accountStatus !== 'active') {
          res.status(403).json({ error: 'Your account is currently suspended or inactive.' });
          return;
        }
        let dirty = false;
        // Never allow a revoked Google UID to re-hijack if email differs from current active admin email
        if (user.email.toLowerCase() === normalizedEmail && !user.firebaseUid) {
          user.firebaseUid = decoded.uid;
          dirty = true;
        }
        if (decoded.picture && !user.profileImage) {
          user.profileImage = String(decoded.picture).slice(0, 500);
          dirty = true;
        }
        if (matchesActiveAdminEmail && !adminConfig.adminUserId) {
          user.role = 'super_admin';
          adminConfig.adminUserId = user._id;
          await adminConfig.save();
          dirty = true;
        }
        if (dirty) await user.save();
      }

      if (portalMode === 'admin' && !isActiveAdminUser(user, adminConfig)) {
        res.status(403).json({
          error:
            'Admin Panel access denied: only the authorized System Admin Google account can access /admin.',
        });
        return;
      }

      await ensureDefaultMessMembership(user);
      const serialized = await serializeUser(user);

      const accessToken = signAccessToken(user);
      const refreshToken = signRefreshToken(user);
      user.refreshTokenHash = hashToken(refreshToken);
      await user.save();

      setRefreshCookie(req, res, refreshToken);
      res.json({
        accessToken,
        user: serialized,
      });
    } catch {
      res.status(401).json({
        error: 'Unable to verify Google Sign-In token. Please try signing in again.',
      });
    }
  }
);

router.post(
  '/refresh',
  requireDb,
  requireSameOriginForCookiePost,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const cookieToken = req.cookies?.messmate_refresh as string | undefined;
      if (!cookieToken) {
        res.status(401).json({ error: 'No refresh session found.' });
        return;
      }

      const decoded = verifyRefreshToken(cookieToken);
      if (!isValidObjectId(decoded.sub)) {
        res.status(401).json({ error: 'Invalid refresh token.' });
        return;
      }

      const user = await UserModel.findById(decoded.sub).select('+refreshTokenHash');
      if (!user || user.accountStatus !== 'active' || !user.refreshTokenHash) {
        res.status(401).json({ error: 'Session expired. Please sign in again.' });
        return;
      }

      const incomingHash = hashToken(cookieToken);
      if (incomingHash !== user.refreshTokenHash) {
        user.refreshTokenHash = undefined;
        await user.save();
        clearRefreshCookie(req, res);
        res.status(401).json({ error: 'Refresh session invalidated. Please sign in again.' });
        return;
      }

      await ensureDefaultMessMembership(user);
      const newAccessToken = signAccessToken(user);
      const newRefreshToken = signRefreshToken(user);
      user.refreshTokenHash = hashToken(newRefreshToken);
      await user.save();

      setRefreshCookie(req, res, newRefreshToken);
      res.json({
        accessToken: newAccessToken,
        user: await serializeUser(user),
      });
    } catch {
      clearRefreshCookie(req, res);
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
  }
);

router.post(
  '/logout',
  requireSameOriginForCookiePost,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const cookieToken = req.cookies?.messmate_refresh as string | undefined;
      if (cookieToken) {
        try {
          const decoded = verifyRefreshToken(cookieToken);
          if (isValidObjectId(decoded.sub)) {
            await UserModel.findByIdAndUpdate(decoded.sub, { $unset: { refreshTokenHash: 1 } });
          }
        } catch {
          // Ignore invalid token during logout
        }
      }
      clearRefreshCookie(req, res);
      res.json({ ok: true });
    } catch {
      clearRefreshCookie(req, res);
      res.json({ ok: true });
    }
  }
);

function resolveResetClientUrl(req: Request): string {
  const rawOrigin =
    typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
  if (
    rawOrigin &&
    (rawOrigin === env.CLIENT_URL ||
      rawOrigin === env.APP_URL ||
      env.CORS_ORIGINS.includes(rawOrigin) ||
      rawOrigin.endsWith('.netlify.app'))
  ) {
    return rawOrigin;
  }
  return env.CLIENT_URL || env.APP_URL;
}

router.post(
  '/forgot-password',
  requireDb,
  authRateLimiter,
  validateSchema(forgotPasswordSchema),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const { email } = req.body as z.infer<typeof forgotPasswordSchema>;
      const user = await UserModel.findOne({ email: email.toLowerCase() });

      if (user && user.accountStatus === 'active') {
        const rawToken = crypto.randomBytes(32).toString('hex');
        user.resetPasswordTokenHash = hashToken(rawToken);
        user.resetPasswordExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
        await user.save();

        const resetUrl = `${resolveResetClientUrl(req)}/?resetToken=${rawToken}`;
        await sendEmailNotification({
          to: user.email,
          subject: 'MessMate Password Reset',
          text: `Use the following token or link within 30 minutes to reset your MessMate password:\n\nToken: ${rawToken}\nLink: ${resetUrl}\n\nIf you did not request this, please ignore this email.`,
        });
      }

      res.json({
        message:
          'If an account matches that email address, password reset instructions have been sent.',
      });
    } catch {
      res.status(500).json({ error: 'Unable to process password reset request.' });
    }
  }
);

router.post(
  '/reset-password',
  requireDb,
  authRateLimiter,
  validateSchema(resetPasswordSchema),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const { token, newPassword } = req.body as z.infer<typeof resetPasswordSchema>;
      const tokenHash = hashToken(token);

      const user = await UserModel.findOne({
        resetPasswordTokenHash: tokenHash,
        resetPasswordExpiresAt: { $gt: new Date() },
      }).select('+resetPasswordTokenHash +resetPasswordExpiresAt');

      if (!user) {
        res.status(400).json({ error: 'Password reset token is invalid or has expired.' });
        return;
      }

      user.passwordHash = await bcrypt.hash(newPassword, 12);
      user.resetPasswordTokenHash = undefined;
      user.resetPasswordExpiresAt = undefined;
      user.refreshTokenHash = undefined;
      await user.save();

      res.json({ message: 'Password updated successfully. You can now sign in.' });
    } catch {
      res.status(500).json({ error: 'Failed to reset password.' });
    }
  }
);

router.post(
  '/change-password',
  requireDb,
  requireAuth,
  validateSchema(changePasswordSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { currentPassword, newPassword } = req.body as z.infer<typeof changePasswordSchema>;
      const user = await UserModel.findById(req.user!._id).select('+passwordHash');
      if (!user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      if (!user.passwordHash) {
        res.status(400).json({
          error: 'Google-authenticated accounts manage passwords via Google Account settings.',
        });
        return;
      }

      const ok = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!ok) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }

      user.passwordHash = await bcrypt.hash(newPassword, 12);
      const refreshToken = signRefreshToken(user);
      user.refreshTokenHash = hashToken(refreshToken);
      await user.save();

      setRefreshCookie(req, res, refreshToken);
      res.json({ message: 'Password updated successfully.' });
    } catch {
      res.status(500).json({ error: 'Failed to change password.' });
    }
  }
);

router.get(
  '/me',
  requireDb,
  requireAuth,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const user = await ensureDefaultMessMembership(req.user!);
      res.json({ user: await serializeUser(user) });
    } catch {
      res.status(500).json({ error: 'Failed to load profile.' });
    }
  }
);

router.patch(
  '/profile',
  requireDb,
  requireAuth,
  validateSchema(updateProfileSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const body = req.body as z.infer<typeof updateProfileSchema>;
      const user = req.user!;

      if (body.name !== undefined) user.name = body.name;
      if (body.phone !== undefined) user.phone = body.phone;
      if (body.profileImage !== undefined && body.profileImage.length > 0) {
        user.profileImage = body.profileImage;
      }
      if (body.preferredLanguage !== undefined) user.preferredLanguage = body.preferredLanguage;
      if (body.activeMessId !== undefined) {
        if (
          !isValidObjectId(body.activeMessId) ||
          !user.messMemberships.some((m) => String(m.messId) === body.activeMessId)
        ) {
          res.status(403).json({ error: 'Selected Mess workspace is not accessible.' });
          return;
        }
        user.activeMessId = user.messMemberships.find(
          (m) => String(m.messId) === body.activeMessId
        )?.messId;
      }

      await user.save();

      // Sync member profile fields across linked Member documents where relevant
      if (
        body.name !== undefined ||
        body.phone !== undefined ||
        body.profileImage !== undefined ||
        body.address !== undefined ||
        body.emergencyContact !== undefined
      ) {
        const memberUpdates: Record<string, unknown> = {};
        if (body.name !== undefined) memberUpdates.fullName = body.name;
        if (body.phone !== undefined && body.phone.trim()) memberUpdates.phone = body.phone;
        if (body.profileImage !== undefined && body.profileImage.trim()) {
          memberUpdates.photoUrl = body.profileImage;
        }
        if (body.address !== undefined) memberUpdates.address = body.address;
        if (body.emergencyContact !== undefined) {
          memberUpdates.emergencyContact = body.emergencyContact;
        }
        if (Object.keys(memberUpdates).length > 0) {
          await MemberModel.updateMany({ userId: user._id }, { $set: memberUpdates });
        }
      }

      res.json({ user: await serializeUser(user) });
    } catch {
      res.status(500).json({ error: 'Failed to update profile.' });
    }
  }
);

export default router;
