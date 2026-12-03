import bcrypt from 'bcryptjs';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  getClientIp,
  isValidObjectId,
  requireAuth,
  requireDb,
  requireMessMembership,
  validateSchema,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import {
  ManagerRequestModel,
  MemberModel,
  NotificationModel,
  UserModel,
} from '../models/index.ts';
import { recordActivityLog } from '../services/auditService.ts';

const router = Router({ mergeParams: true });

const createManagerRequestSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(6).max(32),
  email: z.string().trim().email().max(160),
  reason: z.string().trim().max(400).optional().default(''),
  password: z.string().min(8).max(128).optional().or(z.literal('')),
});

const reviewManagerRequestSchema = z.object({
  reviewNote: z.string().trim().max(300).optional().default(''),
});

function serializeManagerRequest(doc: {
  _id: unknown;
  messId: unknown;
  applicantUserId: unknown;
  applicantMemberId?: unknown;
  fullName: string;
  phone: string;
  email: string;
  reason?: string;
  hasRequestedPassword?: boolean;
  status: string;
  reviewedBy?: unknown;
  reviewedByName?: string;
  reviewNote?: string;
  reviewedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}) {
  return {
    id: String(doc._id),
    messId: String(doc.messId),
    applicantUid: String(doc.applicantUserId),
    applicantMemberId: doc.applicantMemberId ? String(doc.applicantMemberId) : undefined,
    fullName: doc.fullName,
    phone: doc.phone,
    email: doc.email,
    reason: doc.reason || '',
    hasPasswordSet: Boolean(doc.hasRequestedPassword),
    status: doc.status as 'pending' | 'approved' | 'rejected',
    reviewedByUid: doc.reviewedBy ? String(doc.reviewedBy) : undefined,
    reviewedByName: doc.reviewedByName,
    reviewNote: doc.reviewNote,
    reviewedAt: doc.reviewedAt ? new Date(doc.reviewedAt).toISOString() : undefined,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : undefined,
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : undefined,
  };
}

router.get(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const isOwner = req.messRole === 'owner' || req.messRole === 'super_admin';
      const filter = isOwner
        ? { messId }
        : { messId, applicantUserId: req.user!._id };

      const items = await ManagerRequestModel.find(filter)
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();

      res.json({ requests: items.map(serializeManagerRequest) });
    } catch {
      res.status(500).json({ error: 'Failed to load manager requests.' });
    }
  }
);

router.post(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(),
  validateSchema(createManagerRequestSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mess = req.mess!;
      const messId = String(mess._id);
      const userId = req.user!._id;

      if (
        req.messRole === 'owner' ||
        req.messRole === 'super_admin' ||
        req.messRole === 'manager'
      ) {
        res.status(400).json({
          error: 'You already have Manager or Owner permissions in this Mess workspace.',
        });
        return;
      }

      const body = req.body as z.infer<typeof createManagerRequestSchema>;
      const applicantUser = await UserModel.findById(userId).select('+passwordHash');
      if (!applicantUser) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      const providedPassword = (body.password || '').trim();
      if (!providedPassword && !applicantUser.passwordHash) {
        res.status(400).json({
          error:
            'Please set a Manager login password (minimum 8 characters) so you can sign in with your phone number after Admin approval.',
        });
        return;
      }

      const passwordHash = providedPassword
        ? await bcrypt.hash(providedPassword, 12)
        : undefined;

      const existingPending = await ManagerRequestModel.findOne({
        messId,
        applicantUserId: userId,
        status: 'pending',
      });

      let saved;
      if (existingPending) {
        existingPending.fullName = body.fullName;
        existingPending.phone = body.phone;
        existingPending.email = body.email.toLowerCase();
        existingPending.reason = body.reason || '';
        if (passwordHash) {
          existingPending.requestedPasswordHash = passwordHash;
          existingPending.hasRequestedPassword = true;
        } else if (applicantUser.passwordHash) {
          existingPending.hasRequestedPassword = true;
        }
        await existingPending.save();
        saved = existingPending.toObject();
      } else {
        const created = await ManagerRequestModel.create({
          messId,
          applicantUserId: userId,
          applicantMemberId: req.memberId,
          fullName: body.fullName,
          phone: body.phone,
          email: body.email.toLowerCase(),
          reason: body.reason || '',
          requestedPasswordHash: passwordHash,
          hasRequestedPassword: Boolean(passwordHash || applicantUser.passwordHash),
          status: 'pending',
        });
        saved = created.toObject();
      }

      await NotificationModel.create({
        messId,
        userId: mess.ownerId,
        title: 'New Manager Role Request',
        message: `${body.fullName} (${body.phone}) requested Manager access for ${mess.name}.`,
        notificationType: 'approval',
        isRead: false,
      });

      await recordActivityLog({
        messId,
        userId: String(userId),
        actorName: body.fullName,
        module: 'User Management',
        action: 'Submitted manager role request',
        recordId: String(saved._id),
        details: `Phone: ${body.phone}`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ request: serializeManagerRequest(saved) });
    } catch {
      res.status(500).json({ error: 'Failed to submit manager role request.' });
    }
  }
);

router.post(
  '/:requestId/approve',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(reviewManagerRequestSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mess = req.mess!;
      const messId = String(mess._id);
      const { requestId } = req.params;
      if (!isValidObjectId(requestId)) {
        res.status(400).json({ error: 'Invalid request ID.' });
        return;
      }

      const requestDoc = await ManagerRequestModel.findOne({
        _id: requestId,
        messId,
      }).select('+requestedPasswordHash');
      if (!requestDoc) {
        res.status(404).json({ error: 'Manager request not found.' });
        return;
      }
      if (requestDoc.status === 'approved') {
        res.status(400).json({ error: 'This manager request has already been approved.' });
        return;
      }

      const targetUser = await UserModel.findById(requestDoc.applicantUserId).select('+passwordHash');
      if (!targetUser) {
        res.status(404).json({ error: 'Applicant user account no longer exists.' });
        return;
      }

      const membership = targetUser.messMemberships.find(
        (m: { messId: unknown }) => String(m.messId) === messId
      );
      if (!membership) {
        res.status(400).json({ error: 'Applicant is no longer a member of this Mess.' });
        return;
      }

      const isPrimaryOwner = String(mess.ownerId) === String(targetUser._id);
      if (!isPrimaryOwner) {
        membership.role = 'manager';
      }
      if (requestDoc.phone) {
        targetUser.phone = requestDoc.phone;
      }
      if (requestDoc.requestedPasswordHash) {
        targetUser.passwordHash = requestDoc.requestedPasswordHash;
      }
      await targetUser.save();

      const memberIdToUpdate = requestDoc.applicantMemberId || membership.memberId;
      if (memberIdToUpdate && !isPrimaryOwner) {
        await MemberModel.findByIdAndUpdate(memberIdToUpdate, {
          role: 'manager',
          ...(requestDoc.phone ? { phone: requestDoc.phone } : {}),
        });
      }

      const { reviewNote } = req.body as z.infer<typeof reviewManagerRequestSchema>;
      requestDoc.status = 'approved';
      requestDoc.reviewedBy = req.user!._id;
      requestDoc.reviewedByName = req.user!.name;
      requestDoc.reviewNote = reviewNote || undefined;
      requestDoc.reviewedAt = new Date();
      requestDoc.requestedPasswordHash = undefined;
      await requestDoc.save();

      await NotificationModel.create({
        messId,
        userId: targetUser._id,
        title: 'Manager Access Approved',
        message: `Admin ${req.user!.name} approved your Manager role for ${mess.name}. You can now sign in with your phone number and password.`,
        notificationType: 'approval',
        isRead: false,
      });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'User Management',
        action: 'Approved manager role request',
        recordId: String(requestDoc._id),
        details: `${requestDoc.fullName} (${requestDoc.phone}) promoted to Manager`,
        ipAddress: getClientIp(req),
      });

      res.json({ request: serializeManagerRequest(requestDoc.toObject()) });
    } catch {
      res.status(500).json({ error: 'Failed to approve manager request.' });
    }
  }
);

router.post(
  '/:requestId/reject',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(reviewManagerRequestSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mess = req.mess!;
      const messId = String(mess._id);
      const { requestId } = req.params;
      if (!isValidObjectId(requestId)) {
        res.status(400).json({ error: 'Invalid request ID.' });
        return;
      }

      const requestDoc = await ManagerRequestModel.findOne({ _id: requestId, messId });
      if (!requestDoc) {
        res.status(404).json({ error: 'Manager request not found.' });
        return;
      }

      const { reviewNote } = req.body as z.infer<typeof reviewManagerRequestSchema>;
      requestDoc.status = 'rejected';
      requestDoc.reviewedBy = req.user!._id;
      requestDoc.reviewedByName = req.user!.name;
      requestDoc.reviewNote = reviewNote || undefined;
      requestDoc.reviewedAt = new Date();
      requestDoc.requestedPasswordHash = undefined;
      await requestDoc.save();

      await NotificationModel.create({
        messId,
        userId: requestDoc.applicantUserId,
        title: 'Manager Request Declined',
        message: reviewNote
          ? `Your Manager request was declined: ${reviewNote}`
          : `Your Manager request for ${mess.name} was declined by the Admin.`,
        notificationType: 'approval',
        isRead: false,
      });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'User Management',
        action: 'Rejected manager role request',
        recordId: String(requestDoc._id),
        details: `${requestDoc.fullName} (${requestDoc.phone})`,
        ipAddress: getClientIp(req),
      });

      res.json({ request: serializeManagerRequest(requestDoc.toObject()) });
    } catch {
      res.status(500).json({ error: 'Failed to reject manager request.' });
    }
  }
);

export default router;
