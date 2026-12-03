import bcrypt from 'bcryptjs';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  clearRefreshCookie,
  getClientIp,
  hashToken,
  isValidObjectId,
  requireAuth,
  requireDb,
  requireSuperAdmin,
  setRefreshCookie,
  signAccessToken,
  signRefreshToken,
  validateSchema,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import {
  ManagerRequestModel,
  MemberModel,
  MessModel,
  NotificationModel,
  UserModel,
} from '../models/index.ts';
import {
  ensureDefaultMessMembership,
  getOrCreatePrimaryMess,
  getOrInitAdminConfig,
  isActiveAdminUser,
} from '../services/adminService.ts';
import { recordActivityLog } from '../services/auditService.ts';
import { serializeUser } from './authRoutes.ts';

const router = Router();

router.use(requireDb, requireAuth, requireSuperAdmin);

const updateStatusSchema = z.object({
  accountStatus: z.enum(['active', 'inactive', 'suspended']),
});

const updateRoleSchema = z.object({
  role: z.enum(['member', 'manager']),
});

const reviewRequestSchema = z.object({
  reviewNote: z.string().trim().max(300).optional().default(''),
});

const updateAdminCredentialsSchema = z.object({
  currentPassword: z.string().max(128).optional().default(''),
  newEmail: z.string().trim().email().max(160),
  newPassword: z.string().min(8).max(128),
});

const transferOwnershipSchema = z.object({
  targetUserId: z.string().trim().min(12).max(64),
  currentPassword: z.string().max(128).optional().default(''),
  confirmPhrase: z.literal('TRANSFER'),
});

router.get('/overview', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const adminConfig = await getOrInitAdminConfig();
    const defaultMess = await getOrCreatePrimaryMess(adminConfig);
    const defaultMessId = String(defaultMess._id);

    const [users, members, managerRequests] = await Promise.all([
      UserModel.find({}).sort({ createdAt: -1 }).lean(),
      MemberModel.find({ messId: defaultMess._id }).sort({ memberCode: 1 }).lean(),
      ManagerRequestModel.find({ messId: defaultMess._id }).sort({ createdAt: -1 }).limit(150).lean(),
    ]);

    const memberById = new Map(members.map((m) => [String(m._id), m]));
    const currentAdminDoc = await UserModel.findById(req.user!._id).select('+passwordHash').lean();

    const mappedUsers = users.map((u) => {
      const membership = (u.messMemberships || []).find(
        (m: { messId: unknown }) => String(m.messId) === defaultMessId
      );
      const isPrimaryAdmin =
        (adminConfig.adminUserId && String(u._id) === String(adminConfig.adminUserId)) ||
        u.role === 'super_admin';
      const linkedMember = membership?.memberId
        ? memberById.get(String(membership.memberId))
        : undefined;
      return {
        id: String(u._id),
        name: u.name,
        email: u.email,
        phone: u.phone || linkedMember?.phone || '',
        profileImage: u.profileImage,
        globalRole: u.role,
        role: isPrimaryAdmin ? 'owner' : membership?.role || (u.role === 'manager' ? 'manager' : 'member'),
        accountStatus: u.accountStatus,
        memberId: membership?.memberId ? String(membership.memberId) : undefined,
        memberCode: linkedMember?.memberCode,
        isPrimaryAdmin,
        joinedAt: membership?.joinedAt,
        createdAt: u.createdAt,
      };
    });

    res.json({
      adminEmail: adminConfig.activeAdminEmail,
      hasAdminPasswordConfigured: Boolean(currentAdminDoc?.passwordHash),
      defaultMess: {
        id: defaultMessId,
        name: defaultMess.name,
        messCode: defaultMess.messCode,
      },
      users: mappedUsers,
      members: members.map((m) => ({
        id: String(m._id),
        messId: String(m.messId),
        userId: m.userId ? String(m.userId) : undefined,
        memberCode: m.memberCode,
        fullName: m.fullName,
        status: m.status,
        role: m.role,
        joiningDate: m.joiningDate,
        phone: m.phone,
        email: m.email,
        monthlyFixedCharge: m.monthlyFixedCharge,
        previousBalance: m.openingBalance,
      })),
      managerRequests: managerRequests.map((doc) => ({
        id: String(doc._id),
        messId: String(doc.messId),
        applicantUid: String(doc.applicantUserId),
        applicantMemberId: doc.applicantMemberId ? String(doc.applicantMemberId) : undefined,
        fullName: doc.fullName,
        phone: doc.phone,
        email: doc.email,
        reason: doc.reason || '',
        hasPasswordSet: Boolean(doc.hasRequestedPassword),
        status: doc.status,
        reviewedByUid: doc.reviewedBy ? String(doc.reviewedBy) : undefined,
        reviewedByName: doc.reviewedByName,
        reviewNote: doc.reviewNote,
        reviewedAt: doc.reviewedAt ? new Date(doc.reviewedAt).toISOString() : undefined,
        createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : undefined,
        updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : undefined,
      })),
    });
  } catch {
    res.status(500).json({ error: 'Failed to load Admin overview.' });
  }
});

router.patch(
  '/users/:userId/status',
  validateSchema(updateStatusSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { userId } = req.params;
      if (!isValidObjectId(userId)) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const config = await getOrInitAdminConfig();
      const targetUser = await UserModel.findById(userId);
      if (!targetUser) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      if (isActiveAdminUser(targetUser, config) || String(targetUser._id) === String(req.user!._id)) {
        res.status(400).json({ error: 'Active Admin account status cannot be suspended or disabled.' });
        return;
      }

      const { accountStatus } = req.body as z.infer<typeof updateStatusSchema>;
      targetUser.accountStatus = accountStatus;
      if (accountStatus !== 'active') {
        targetUser.refreshTokenHash = undefined;
      }
      await targetUser.save();

      const primaryMess = await getOrCreatePrimaryMess(config);
      await recordActivityLog({
        messId: String(primaryMess._id),
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Admin Panel',
        action: `Changed ${targetUser.name} account status to ${accountStatus}`,
        recordId: String(targetUser._id),
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, accountStatus });
    } catch {
      res.status(500).json({ error: 'Failed to update account status.' });
    }
  }
);

router.patch(
  '/users/:userId/role',
  validateSchema(updateRoleSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { userId } = req.params;
      if (!isValidObjectId(userId)) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const config = await getOrInitAdminConfig();
      const defaultMess = await getOrCreatePrimaryMess(config);
      const targetUser = await UserModel.findById(userId);
      if (!targetUser) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      if (
        isActiveAdminUser(targetUser, config) ||
        String(targetUser._id) === String(req.user!._id) ||
        String(defaultMess.ownerId) === String(targetUser._id)
      ) {
        res.status(400).json({ error: 'Primary Admin role cannot be downgraded.' });
        return;
      }

      const { role } = req.body as z.infer<typeof updateRoleSchema>;
      targetUser.role = role;
      const membership = targetUser.messMemberships.find(
        (m: { messId: unknown }) => String(m.messId) === String(defaultMess._id)
      );
      if (membership) {
        membership.role = role;
      }
      await targetUser.save();

      if (membership?.memberId) {
        await MemberModel.findByIdAndUpdate(membership.memberId, { role });
      } else {
        await MemberModel.updateMany(
          { messId: defaultMess._id, userId: targetUser._id },
          { $set: { role } }
        );
      }

      await recordActivityLog({
        messId: String(defaultMess._id),
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Admin Panel',
        action: `Updated ${targetUser.name} role to ${role}`,
        recordId: String(targetUser._id),
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, role });
    } catch {
      res.status(500).json({ error: 'Failed to update user role.' });
    }
  }
);

router.post(
  '/manager-requests/:requestId/approve',
  validateSchema(reviewRequestSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { requestId } = req.params;
      if (!isValidObjectId(requestId)) {
        res.status(400).json({ error: 'Invalid request ID.' });
        return;
      }

      const requestDoc = await ManagerRequestModel.findById(requestId).select('+requestedPasswordHash');
      if (!requestDoc) {
        res.status(404).json({ error: 'Manager request not found.' });
        return;
      }
      if (requestDoc.status === 'approved') {
        res.status(400).json({ error: 'This manager request has already been approved.' });
        return;
      }

      const mess = await MessModel.findById(requestDoc.messId);
      const targetUser = await UserModel.findById(requestDoc.applicantUserId).select('+passwordHash');
      if (!targetUser) {
        res.status(404).json({ error: 'Applicant account no longer exists.' });
        return;
      }

      const membership = targetUser.messMemberships.find(
        (m: { messId: unknown }) => String(m.messId) === String(requestDoc.messId)
      );
      const isPrimaryOwner = mess && String(mess.ownerId) === String(targetUser._id);
      if (membership && !isPrimaryOwner) {
        membership.role = 'manager';
      }
      if (!isPrimaryOwner && targetUser.role !== 'super_admin') {
        targetUser.role = 'manager';
      }
      if (requestDoc.phone) {
        targetUser.phone = requestDoc.phone;
      }
      if (requestDoc.requestedPasswordHash) {
        targetUser.passwordHash = requestDoc.requestedPasswordHash;
      }
      await targetUser.save();

      const memberIdToUpdate = requestDoc.applicantMemberId || membership?.memberId;
      if (memberIdToUpdate && !isPrimaryOwner) {
        await MemberModel.findByIdAndUpdate(memberIdToUpdate, {
          role: 'manager',
          ...(requestDoc.phone ? { phone: requestDoc.phone } : {}),
        });
      }

      const { reviewNote } = req.body as z.infer<typeof reviewRequestSchema>;
      requestDoc.status = 'approved';
      requestDoc.reviewedBy = req.user!._id;
      requestDoc.reviewedByName = req.user!.name;
      requestDoc.reviewNote = reviewNote || undefined;
      requestDoc.reviewedAt = new Date();
      requestDoc.requestedPasswordHash = undefined;
      await requestDoc.save();

      await NotificationModel.create({
        messId: requestDoc.messId,
        userId: targetUser._id,
        title: 'Manager Access Approved',
        message: `Admin approved your Manager role for ${mess?.name || 'MessMate'}. You can now manage notices.`,
        notificationType: 'approval',
        isRead: false,
      });

      await recordActivityLog({
        messId: String(requestDoc.messId),
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Admin Panel',
        action: 'Approved manager role request',
        recordId: String(requestDoc._id),
        details: `${requestDoc.fullName} promoted to Manager`,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, status: 'approved' });
    } catch {
      res.status(500).json({ error: 'Failed to approve manager request.' });
    }
  }
);

router.post(
  '/manager-requests/:requestId/reject',
  validateSchema(reviewRequestSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { requestId } = req.params;
      if (!isValidObjectId(requestId)) {
        res.status(400).json({ error: 'Invalid request ID.' });
        return;
      }

      const requestDoc = await ManagerRequestModel.findById(requestId);
      if (!requestDoc) {
        res.status(404).json({ error: 'Manager request not found.' });
        return;
      }

      const { reviewNote } = req.body as z.infer<typeof reviewRequestSchema>;
      requestDoc.status = 'rejected';
      requestDoc.reviewedBy = req.user!._id;
      requestDoc.reviewedByName = req.user!.name;
      requestDoc.reviewNote = reviewNote || undefined;
      requestDoc.reviewedAt = new Date();
      requestDoc.requestedPasswordHash = undefined;
      await requestDoc.save();

      await NotificationModel.create({
        messId: requestDoc.messId,
        userId: requestDoc.applicantUserId,
        title: 'Manager Request Declined',
        message: reviewNote
          ? `Your Manager request was declined: ${reviewNote}`
          : 'Your Manager request was declined by the Admin.',
        notificationType: 'approval',
        isRead: false,
      });

      await recordActivityLog({
        messId: String(requestDoc.messId),
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Admin Panel',
        action: 'Rejected manager role request',
        recordId: String(requestDoc._id),
        details: requestDoc.fullName,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, status: 'rejected' });
    } catch {
      res.status(500).json({ error: 'Failed to reject manager request.' });
    }
  }
);

router.post(
  '/credentials',
  validateSchema(updateAdminCredentialsSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const body = req.body as z.infer<typeof updateAdminCredentialsSchema>;
      const normalizedNewEmail = body.newEmail.trim().toLowerCase();

      const adminUser = await UserModel.findById(req.user!._id).select('+passwordHash +refreshTokenHash');
      if (!adminUser) {
        res.status(404).json({ error: 'Admin account not found.' });
        return;
      }

      if (adminUser.passwordHash) {
        if (!body.currentPassword) {
          res.status(400).json({ error: 'Please enter your current Admin password to confirm changes.' });
          return;
        }
        const ok = await bcrypt.compare(body.currentPassword, adminUser.passwordHash);
        if (!ok) {
          res.status(403).json({ error: 'Current Admin password is incorrect.' });
          return;
        }
      }

      if (normalizedNewEmail !== adminUser.email.trim().toLowerCase()) {
        const collision = await UserModel.findOne({
          email: normalizedNewEmail,
          _id: { $ne: adminUser._id },
        }).lean();
        if (collision) {
          res.status(409).json({
            error: 'That email is already used by another user account. Please choose a separate Gmail for Admin.',
          });
          return;
        }
      }

      const previousEmail = adminUser.email;
      adminUser.email = normalizedNewEmail;
      adminUser.passwordHash = await bcrypt.hash(body.newPassword, 12);
      adminUser.authProvider = 'local';
      // Clear Firebase Google UID link & old refresh tokens so previous Gmail/session stops working immediately
      adminUser.firebaseUid = undefined;
      adminUser.refreshTokenHash = undefined;
      adminUser.role = 'super_admin';
      adminUser.emailVerified = true;

      const accessToken = signAccessToken(adminUser);
      const refreshToken = signRefreshToken(adminUser);
      adminUser.refreshTokenHash = hashToken(refreshToken);
      await adminUser.save();

      const config = await getOrInitAdminConfig();
      config.adminUserId = adminUser._id;
      config.activeAdminEmail = normalizedNewEmail;
      config.passwordClaimed = true;
      await config.save();

      await MemberModel.updateMany({ userId: adminUser._id }, { $set: { email: normalizedNewEmail } });

      const defaultMess = await getOrCreatePrimaryMess(config);
      await recordActivityLog({
        messId: String(defaultMess._id),
        userId: String(adminUser._id),
        actorName: adminUser.name,
        module: 'Admin Panel',
        action: 'Rotated Admin Gmail and password credentials',
        recordId: String(adminUser._id),
        details: `Previous Admin email invalidated (${previousEmail})`,
        ipAddress: getClientIp(req),
      });

      setRefreshCookie(req, res, refreshToken);
      res.json({
        ok: true,
        adminEmail: normalizedNewEmail,
        accessToken,
        user: await serializeUser(adminUser),
      });
    } catch {
      res.status(500).json({ error: 'Failed to update Admin credentials.' });
    }
  }
);

router.post(
  '/transfer-ownership',
  validateSchema(transferOwnershipSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const body = req.body as z.infer<typeof transferOwnershipSchema>;
      if (!isValidObjectId(body.targetUserId)) {
        res.status(400).json({ error: 'Invalid target user ID.' });
        return;
      }

      const currentAdmin = await UserModel.findById(req.user!._id).select(
        '+passwordHash +refreshTokenHash'
      );
      if (!currentAdmin) {
        res.status(404).json({ error: 'Current Admin account not found.' });
        return;
      }

      if (currentAdmin.passwordHash) {
        if (!body.currentPassword) {
          res.status(400).json({
            error: 'Please enter your current Admin password to confirm ownership transfer.',
          });
          return;
        }
        const ok = await bcrypt.compare(body.currentPassword, currentAdmin.passwordHash);
        if (!ok) {
          res.status(403).json({ error: 'Current Admin password is incorrect.' });
          return;
        }
      }

      const targetUser = await UserModel.findById(body.targetUserId).select(
        '+passwordHash +refreshTokenHash'
      );
      if (!targetUser) {
        res.status(404).json({ error: 'Selected user account not found.' });
        return;
      }
      if (String(targetUser._id) === String(currentAdmin._id)) {
        res.status(400).json({ error: 'Cannot transfer Admin ownership to your own account.' });
        return;
      }
      if (targetUser.accountStatus !== 'active') {
        res.status(400).json({
          error: 'Only an active user account can receive Admin ownership.',
        });
        return;
      }

      const config = await getOrInitAdminConfig();
      const defaultMess = await getOrCreatePrimaryMess(config);
      const defaultMessIdStr = String(defaultMess._id);

      await ensureDefaultMessMembership(targetUser);
      const targetMembership = targetUser.messMemberships.find(
        (m: { messId: unknown }) => String(m.messId) === defaultMessIdStr
      );
      if (targetMembership) {
        targetMembership.role = 'owner';
      }
      targetUser.role = 'super_admin';
      targetUser.emailVerified = true;
      await targetUser.save();

      defaultMess.ownerId = targetUser._id;
      await defaultMess.save();

      const previousEmail = currentAdmin.email;
      config.adminUserId = targetUser._id;
      config.activeAdminEmail = targetUser.email.trim().toLowerCase();
      config.passwordClaimed = Boolean(targetUser.passwordHash);
      await config.save();

      currentAdmin.role = 'member';
      currentAdmin.firebaseUid = undefined;
      currentAdmin.refreshTokenHash = undefined;
      const prevMembership = currentAdmin.messMemberships.find(
        (m: { messId: unknown }) => String(m.messId) === defaultMessIdStr
      );
      if (prevMembership) {
        prevMembership.role = 'member';
      }
      await currentAdmin.save();

      await Promise.all([
        MemberModel.updateMany(
          { messId: defaultMess._id, userId: targetUser._id },
          { $set: { role: 'owner' } }
        ),
        MemberModel.updateMany(
          { messId: defaultMess._id, userId: currentAdmin._id },
          { $set: { role: 'member' } }
        ),
        NotificationModel.create({
          messId: defaultMess._id,
          userId: targetUser._id,
          title: 'Admin Ownership Transferred',
          message: `You are now the primary System Admin for ${defaultMess.name}. Sign in at /admin to manage MessMate.`,
          notificationType: 'system',
          isRead: false,
        }),
      ]);

      await recordActivityLog({
        messId: defaultMessIdStr,
        userId: String(currentAdmin._id),
        actorName: currentAdmin.name,
        module: 'Admin Panel',
        action: 'Transferred Admin ownership',
        recordId: String(targetUser._id),
        details: `Previous Admin (${previousEmail}) revoked; new Admin: ${targetUser.email}`,
        ipAddress: getClientIp(req),
      });

      clearRefreshCookie(req, res);
      res.json({
        ok: true,
        transferredToEmail: targetUser.email,
        transferredToName: targetUser.name,
      });
    } catch {
      res.status(500).json({ error: 'Failed to transfer Admin ownership.' });
    }
  }
);

export default router;
