import { Router, type Request, type Response } from 'express';
import { Types } from 'mongoose';
import multer from 'multer';
import { z } from 'zod';
import { cloudinary, isCloudinaryConfigured } from '../config/db.ts';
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
  ActivityLogModel,
  MarketDutyModel,
  MemberModel,
  NoticeModel,
  NotificationModel,
} from '../models/index.ts';
import { createMessNotification, recordActivityLog } from '../services/auditService.ts';
import { calculateMonthlyAccounts } from '../services/financialEngine.ts';
import {
  ClosingConflictError,
  finalizeMonthlyClosing,
  previewMonthlyClosing,
  reopenMonthlyClosing,
} from '../services/monthlyClosingService.ts';

const router = Router({ mergeParams: true });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, PNG, WEBP, and GIF image files are allowed.'));
    }
  },
});

const finalizeSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  notes: z.string().trim().max(300).optional(),
  zeroMealOverrideApproved: z.boolean().optional().default(false),
});

const reopenSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  notes: z.string().trim().max(300).optional(),
});

const noticeSchema = z.object({
  title: z.string().trim().min(2).max(120),
  message: z.string().trim().min(2).max(500),
  type: z.enum(['notice', 'announcement', 'meeting', 'reminder', 'market_duty']),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  targetMemberId: z.string().trim().optional(),
  targetMemberName: z.string().trim().max(80).optional(),
  amountDue: z.number().min(0).max(10000000).optional(),
});

const dutySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  assignedMemberId: z.string().trim(),
  status: z.enum(['pending', 'completed']).optional().default('pending'),
  notes: z.string().trim().max(300).optional(),
  sendNotification: z.boolean().optional().default(false),
});

router.get(
  '/messes/:messId/financial-summary',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const month =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : new Date().toISOString().slice(0, 7);

      const summary = await calculateMonthlyAccounts(messId, month);
      res.json({ summary });
    } catch {
      res.status(500).json({ error: 'Failed to compute monthly financial summary.' });
    }
  }
);

router.post(
  '/messes/:messId/monthly-closing/preview',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const month =
        typeof req.body?.month === 'string' && /^\d{4}-\d{2}$/.test(req.body.month)
          ? req.body.month
          : typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : new Date().toISOString().slice(0, 7);

      const preview = await previewMonthlyClosing(messId, month);
      res.json(preview);
    } catch {
      res.status(500).json({ error: 'Failed to generate monthly closing preview.' });
    }
  }
);

router.post(
  '/messes/:messId/monthly-closing/finalize',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(finalizeSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { month, notes, zeroMealOverrideApproved } = req.body as z.infer<
        typeof finalizeSchema
      >;

      const result = await finalizeMonthlyClosing({
        messId,
        messName: req.mess!.name,
        month,
        actorUserId: String(req.user!._id),
        actorName: req.user!.name,
        notes,
        zeroMealOverrideApproved,
        ipAddress: getClientIp(req),
      });

      res.json({
        ok: true,
        alreadyFinalized: result.alreadyFinalized,
        monthlyAccountId: String(result.account._id),
        summary: result.summary,
      });
    } catch (err) {
      if (err instanceof ClosingConflictError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: 'Failed to finalize monthly closing.' });
    }
  }
);

router.post(
  '/messes/:messId/monthly-closing/reopen',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(reopenSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { month, notes } = req.body as z.infer<typeof reopenSchema>;

      const result = await reopenMonthlyClosing({
        messId,
        month,
        actorUserId: String(req.user!._id),
        actorName: req.user!.name,
        notes,
        ipAddress: getClientIp(req),
      });

      res.json({
        ok: true,
        alreadyOpen: result.alreadyOpen,
        reversedLedgerCount: result.reversedLedgerCount,
      });
    } catch (err) {
      if (err instanceof ClosingConflictError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: 'Failed to reopen month.' });
    }
  }
);

// Notices (supports both /api/messes/:messId/notices and /api/notices)
async function handleListNotices(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const messId = String(req.mess!._id);
    const notices = await NoticeModel.find({ messId }).sort({ createdAt: -1 }).lean();
    res.json({
      notices: notices.map((n) => ({
        id: String(n._id),
        messId,
        title: n.title,
        message: n.description,
        type: n.noticeType,
        dueDate: n.dueDate,
        expiresAt: n.expiryDate,
        targetMemberId: n.targetMemberId ? String(n.targetMemberId) : undefined,
        targetMemberName: n.targetMemberName,
        amountDue: n.amountDue,
        isResolved: n.status === 'resolved',
        status: n.status,
        createdAt: n.createdAt,
      })),
    });
  } catch {
    res.status(500).json({ error: 'Failed to load notices.' });
  }
}

async function handleCreateNotice(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const messId = String(req.mess!._id);
    const body = req.body as z.infer<typeof noticeSchema>;

    let targetMemberId: Types.ObjectId | undefined;
    let targetUserId: string | undefined;
    if (body.targetMemberId && isValidObjectId(body.targetMemberId)) {
      targetMemberId = new Types.ObjectId(body.targetMemberId);
      const targetMember = await MemberModel.findOne({ _id: targetMemberId, messId }).lean();
      if (targetMember?.userId) {
        targetUserId = String(targetMember.userId);
      }
    }

    const created = await NoticeModel.create({
      messId,
      title: body.title,
      description: body.message,
      noticeType: body.type,
      dueDate: body.dueDate,
      expiryDate: body.expiresAt,
      targetMemberId,
      targetMemberName: body.targetMemberName,
      amountDue: body.amountDue,
      status: 'active',
      createdBy: req.user!._id,
    });

    await recordActivityLog({
      messId,
      userId: String(req.user!._id),
      actorName: req.user!.name,
      module: 'Notice Board',
      action: `Published ${body.type}: ${body.title}`,
      recordId: String(created._id),
      ipAddress: getClientIp(req),
    });

    await createMessNotification({
      messId,
      targetUserId,
      title: body.title,
      message: body.message,
      notificationType: body.type === 'reminder' ? 'payment' : 'notice',
    });

    res.status(201).json({ id: String(created._id) });
  } catch {
    res.status(500).json({ error: 'Failed to create notice.' });
  }
}

async function handleUpdateNotice(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const messId = String(req.mess!._id);
    const { noticeId } = req.params;
    if (!isValidObjectId(noticeId)) {
      res.status(400).json({ error: 'Invalid notice ID.' });
      return;
    }

    const body = req.body as z.infer<typeof noticeSchema>;
    const updated = await NoticeModel.findOneAndUpdate(
      { _id: noticeId, messId },
      {
        $set: {
          title: body.title,
          description: body.message,
          noticeType: body.type,
          dueDate: body.dueDate,
          expiryDate: body.expiresAt,
          targetMemberId:
            body.targetMemberId && isValidObjectId(body.targetMemberId)
              ? new Types.ObjectId(body.targetMemberId)
              : undefined,
          targetMemberName: body.targetMemberName,
          amountDue: body.amountDue,
        },
      },
      { new: true }
    );

    if (!updated) {
      res.status(404).json({ error: 'Notice not found.' });
      return;
    }

    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to update notice.' });
  }
}

async function handleDeleteNotice(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const messId = String(req.mess!._id);
    const { noticeId } = req.params;
    if (!isValidObjectId(noticeId)) {
      res.status(400).json({ error: 'Invalid notice ID.' });
      return;
    }
    await NoticeModel.deleteOne({ _id: noticeId, messId });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete notice.' });
  }
}

router.get('/messes/:messId/notices', requireDb, requireAuth, requireMessMembership(), handleListNotices);
router.get('/notices', requireDb, requireAuth, requireMessMembership(), handleListNotices);

router.post(
  '/messes/:messId/notices',
  requireDb,
  requireAuth,
  requireMessMembership(['owner', 'manager']),
  validateSchema(noticeSchema),
  handleCreateNotice
);
router.post(
  '/notices',
  requireDb,
  requireAuth,
  requireMessMembership(['owner', 'manager']),
  validateSchema(noticeSchema),
  handleCreateNotice
);

router.patch(
  '/messes/:messId/notices/:noticeId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner', 'manager']),
  validateSchema(noticeSchema),
  handleUpdateNotice
);
router.patch(
  '/notices/:noticeId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner', 'manager']),
  validateSchema(noticeSchema),
  handleUpdateNotice
);

router.patch(
  '/messes/:messId/notices/:noticeId/resolve',
  requireDb,
  requireAuth,
  requireMessMembership(['owner', 'manager']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { noticeId } = req.params;
      if (!isValidObjectId(noticeId)) {
        res.status(400).json({ error: 'Invalid notice ID.' });
        return;
      }
      const isResolved = Boolean(req.body?.isResolved);
      await NoticeModel.findOneAndUpdate(
        { _id: noticeId, messId },
        { $set: { status: isResolved ? 'resolved' : 'active' } }
      );
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update notice status.' });
    }
  }
);

router.delete(
  '/messes/:messId/notices/:noticeId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner', 'manager']),
  handleDeleteNotice
);
router.delete(
  '/notices/:noticeId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner', 'manager']),
  handleDeleteNotice
);

// Market Duties
router.post(
  '/messes/:messId/market-duties',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(dutySchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const body = req.body as z.infer<typeof dutySchema>;
      if (!isValidObjectId(body.assignedMemberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }
      const member = await MemberModel.findOne({ _id: body.assignedMemberId, messId });
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      const created = await MarketDutyModel.create({
        messId,
        memberId: member._id,
        memberName: member.fullName,
        dutyDate: body.date,
        month: body.date.slice(0, 7),
        dutyDescription: body.notes,
        status: body.status,
        notified: Boolean(body.sendNotification),
        assignedBy: req.user!._id,
        ...(body.status === 'completed' ? { completedAt: new Date() } : {}),
      });

      if (body.sendNotification) {
        await NoticeModel.create({
          messId,
          title: `Market Duty: ${member.fullName} (${body.date})`,
          description: `${member.fullName} is assigned for daily bazaar duty on ${body.date}.${body.notes ? ` Note: ${body.notes}` : ''}`,
          noticeType: 'market_duty',
          dueDate: body.date,
          expiryDate: body.date,
          targetMemberId: member._id,
          targetMemberName: member.fullName,
          status: 'active',
          createdBy: req.user!._id,
        });

        if (member.userId) {
          await createMessNotification({
            messId,
            targetUserId: String(member.userId),
            title: 'Market Duty Assigned',
            message: `You are assigned for bazaar duty on ${body.date}.`,
            notificationType: 'market_duty',
          });
        }
      }

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Market Duty',
        action: `Assigned market duty for ${member.fullName}`,
        recordId: String(created._id),
        details: `Date: ${body.date}`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ id: String(created._id) });
    } catch {
      res.status(500).json({ error: 'Failed to assign market duty.' });
    }
  }
);

router.patch(
  '/messes/:messId/market-duties/:dutyId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(dutySchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { dutyId } = req.params;
      if (!isValidObjectId(dutyId)) {
        res.status(400).json({ error: 'Invalid duty ID.' });
        return;
      }
      const body = req.body as z.infer<typeof dutySchema>;
      if (!isValidObjectId(body.assignedMemberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }
      const member = await MemberModel.findOne({ _id: body.assignedMemberId, messId });
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      await MarketDutyModel.findOneAndUpdate(
        { _id: dutyId, messId },
        {
          $set: {
            memberId: member._id,
            memberName: member.fullName,
            dutyDate: body.date,
            month: body.date.slice(0, 7),
            dutyDescription: body.notes,
            status: body.status,
            ...(body.status === 'completed' ? { completedAt: new Date() } : {}),
          },
        }
      );

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update market duty.' });
    }
  }
);

router.patch(
  '/messes/:messId/market-duties/:dutyId/status',
  requireDb,
  requireAuth,
  requireMessMembership(['owner', 'manager', 'member']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { dutyId } = req.params;
      if (!isValidObjectId(dutyId)) {
        res.status(400).json({ error: 'Invalid duty ID.' });
        return;
      }
      const existingDuty = await MarketDutyModel.findOne({ _id: dutyId, messId });
      if (!existingDuty) {
        res.status(404).json({ error: 'Market duty not found.' });
        return;
      }
      if (
        req.messRole === 'member' &&
        (!req.memberId || String(existingDuty.memberId) !== req.memberId)
      ) {
        res.status(403).json({ error: 'You can only update your own assigned market duty.' });
        return;
      }
      const status = req.body?.status === 'completed' ? 'completed' : 'pending';
      existingDuty.status = status;
      existingDuty.completedAt = status === 'completed' ? new Date() : undefined;
      await existingDuty.save();
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update duty status.' });
    }
  }
);

router.delete(
  '/messes/:messId/market-duties/:dutyId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { dutyId } = req.params;
      if (!isValidObjectId(dutyId)) {
        res.status(400).json({ error: 'Invalid duty ID.' });
        return;
      }
      await MarketDutyModel.deleteOne({ _id: dutyId, messId });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete market duty.' });
    }
  }
);

// Activity Logs & Notifications
async function handleListActivityLogs(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const messId = String(req.mess!._id);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    const filter: Record<string, unknown> = { messId };
    if (typeof req.query.module === 'string' && req.query.module.trim()) {
      filter.module = req.query.module.trim();
    }

    const [logs, total] = await Promise.all([
      ActivityLogModel.find(filter)
        .sort({ timestamp: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ActivityLogModel.countDocuments(filter),
    ]);

    res.json({
      page,
      limit,
      total,
      logs: logs.map((l) => ({
        id: String(l._id),
        messId,
        actorUid: String(l.userId),
        actorName: l.actorName,
        module: l.module,
        action: l.action,
        details: l.details,
        recordId: l.recordId,
        createdAt: l.timestamp,
      })),
    });
  } catch {
    res.status(500).json({ error: 'Failed to load activity logs.' });
  }
}

router.get(
  '/messes/:messId/activity-logs',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  handleListActivityLogs
);
router.get(
  '/activity-logs',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  handleListActivityLogs
);

async function handleListNotifications(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const messId = String(req.mess!._id);
    const items = await NotificationModel.find({ messId, userId: req.user!._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    res.json({
      notifications: items.map((n) => ({
        id: String(n._id),
        title: n.title,
        message: n.message,
        notificationType: n.notificationType,
        isRead: n.isRead,
        createdAt: n.createdAt,
      })),
    });
  } catch {
    res.status(500).json({ error: 'Failed to load notifications.' });
  }
}

async function handleMarkAllRead(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const messId = String(req.mess!._id);
    await NotificationModel.updateMany(
      { messId, userId: req.user!._id, isRead: false },
      { $set: { isRead: true } }
    );
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to mark notifications as read.' });
  }
}

async function handleMarkSingleRead(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const messId = String(req.mess!._id);
    const notificationId = req.params.notificationId || req.params.id;
    if (!isValidObjectId(notificationId)) {
      res.status(400).json({ error: 'Invalid notification ID.' });
      return;
    }
    const updated = await NotificationModel.findOneAndUpdate(
      { _id: notificationId, messId, userId: req.user!._id },
      { $set: { isRead: true } },
      { new: true }
    );
    if (!updated) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to mark notification as read.' });
  }
}

router.get('/messes/:messId/notifications', requireDb, requireAuth, requireMessMembership(), handleListNotifications);
router.get('/notifications', requireDb, requireAuth, requireMessMembership(), handleListNotifications);

router.patch('/messes/:messId/notifications/read-all', requireDb, requireAuth, requireMessMembership(), handleMarkAllRead);
router.patch('/notifications/read-all', requireDb, requireAuth, requireMessMembership(), handleMarkAllRead);

router.patch(
  '/messes/:messId/notifications/:notificationId/read',
  requireDb,
  requireAuth,
  requireMessMembership(),
  handleMarkSingleRead
);
router.patch(
  '/notifications/:id/read',
  requireDb,
  requireAuth,
  requireMessMembership(),
  handleMarkSingleRead
);

// Cloudinary Image Upload (receipts & profile photos)
router.post(
  '/uploads/image',
  requireDb,
  requireAuth,
  upload.single('file'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      if (!isCloudinaryConfigured()) {
        res.status(503).json({
          error:
            'Cloudinary is not configured yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in Secrets, or paste an image URL directly.',
          code: 'CLOUDINARY_NOT_CONFIGURED',
        });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select an image file to upload.' });
        return;
      }

      const folderRaw = typeof req.body?.folder === 'string' ? req.body.folder : 'receipts';
      const folder = ['avatars', 'receipts'].includes(folderRaw) ? folderRaw : 'receipts';

      const result = await new Promise<{ secure_url: string; public_id: string }>(
        (resolve, reject) => {
          const stream = cloudinary.uploader.upload_stream(
            {
              folder: `messmate/${folder}`,
              resource_type: 'image',
              transformation: [{ width: 1200, crop: 'limit', quality: 'auto' }],
            },
            (err, uploadResult) => {
              if (err || !uploadResult) {
                reject(err || new Error('Upload failed'));
                return;
              }
              resolve({
                secure_url: uploadResult.secure_url,
                public_id: uploadResult.public_id,
              });
            }
          );
          stream.end(file.buffer);
        }
      );

      res.json({ url: result.secure_url, publicId: result.public_id });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Image upload failed.',
      });
    }
  }
);

export default router;
