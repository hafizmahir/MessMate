import crypto from 'crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  isValidObjectId,
  requireAuth,
  requireDb,
  requireMessMembership,
  validateSchema,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { MessFeedbackModel } from '../models/index.ts';
import { createMessNotification } from '../services/auditService.ts';

const router = Router({ mergeParams: true });

const createFeedbackSchema = z.object({
  rating: z.enum(['good', 'bad']),
  category: z.enum([
    'Food Quality',
    'Meal Quantity',
    'Cleanliness',
    'Bazaar Quality',
    'Timing',
    'General',
  ]),
  message: z.string().trim().min(2).max(500),
});

const replySchema = z.object({
  message: z.string().trim().min(1).max(500),
});

const statusSchema = z.object({
  status: z.enum(['open', 'resolved']),
});

function serializeFeedback(doc: {
  _id: unknown;
  messId: unknown;
  authorUid: string;
  authorMemberId?: string;
  authorName: string;
  authorRole: string;
  authorPhotoUrl?: string;
  rating: string;
  category: string;
  message: string;
  status: string;
  replies?: Array<{
    id: string;
    senderUid: string;
    senderName: string;
    senderRole: string;
    message: string;
    createdAt: string;
  }>;
  createdAt?: Date;
  updatedAt?: Date;
}) {
  return {
    id: String(doc._id),
    messId: String(doc.messId),
    authorUid: doc.authorUid,
    authorMemberId: doc.authorMemberId,
    authorName: doc.authorName,
    authorRole: doc.authorRole,
    authorPhotoUrl: doc.authorPhotoUrl,
    rating: doc.rating,
    category: doc.category,
    message: doc.message,
    status: doc.status,
    replies: doc.replies || [],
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
      const items = await MessFeedbackModel.find({ messId })
        .sort({ createdAt: -1 })
        .limit(150)
        .lean();
      res.json({ feedbacks: items.map(serializeFeedback) });
    } catch {
      res.status(500).json({ error: 'Failed to load mess chat and reviews.' });
    }
  }
);

router.post(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(),
  validateSchema(createFeedbackSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const user = req.user!;
      const body = req.body as z.infer<typeof createFeedbackSchema>;

      const item = await MessFeedbackModel.create({
        messId,
        authorUid: String(user._id),
        authorMemberId: req.memberId,
        authorName: user.name,
        authorRole: req.messRole || 'member',
        authorPhotoUrl: user.profileImage,
        rating: body.rating,
        category: body.category,
        message: body.message,
        status: 'open',
        replies: [],
      });

      await createMessNotification({
        messId,
        title: `${body.rating === 'good' ? 'Good Review' : 'Issue Reported'} · ${body.category}`,
        message: `${user.name}: ${body.message.slice(0, 120)}`,
        notificationType: 'notice',
      });

      res.status(201).json({ feedback: serializeFeedback(item.toObject()) });
    } catch {
      res.status(500).json({ error: 'Failed to submit review message.' });
    }
  }
);

router.post(
  '/:feedbackId/replies',
  requireDb,
  requireAuth,
  requireMessMembership(),
  validateSchema(replySchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const feedbackId = String(req.params.feedbackId || '');
      if (!isValidObjectId(feedbackId)) {
        res.status(400).json({ error: 'Invalid feedback ID.' });
        return;
      }

      const item = await MessFeedbackModel.findOne({ _id: feedbackId, messId });
      if (!item) {
        res.status(404).json({ error: 'Feedback message not found.' });
        return;
      }

      if (item.replies.length >= 50) {
        res.status(400).json({ error: 'Maximum replies reached for this thread.' });
        return;
      }

      const { message } = req.body as z.infer<typeof replySchema>;
      item.replies.push({
        id: crypto.randomBytes(6).toString('hex'),
        senderUid: String(req.user!._id),
        senderName: req.user!.name,
        senderRole: req.messRole || 'member',
        message,
        createdAt: new Date().toISOString(),
      });
      await item.save();

      res.json({ feedback: serializeFeedback(item.toObject()) });
    } catch {
      res.status(500).json({ error: 'Failed to post reply.' });
    }
  }
);

router.patch(
  '/:feedbackId/status',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(statusSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const feedbackId = String(req.params.feedbackId || '');
      if (!isValidObjectId(feedbackId)) {
        res.status(400).json({ error: 'Invalid feedback ID.' });
        return;
      }

      const { status } = req.body as z.infer<typeof statusSchema>;
      const updated = await MessFeedbackModel.findOneAndUpdate(
        { _id: feedbackId, messId },
        { $set: { status } },
        { new: true }
      ).lean();

      if (!updated) {
        res.status(404).json({ error: 'Feedback message not found.' });
        return;
      }

      res.json({ feedback: serializeFeedback(updated) });
    } catch {
      res.status(500).json({ error: 'Failed to update status.' });
    }
  }
);

router.delete(
  '/:feedbackId',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const feedbackId = String(req.params.feedbackId || '');
      if (!isValidObjectId(feedbackId)) {
        res.status(400).json({ error: 'Invalid feedback ID.' });
        return;
      }

      const item = await MessFeedbackModel.findOne({ _id: feedbackId, messId });
      if (!item) {
        res.status(404).json({ error: 'Feedback message not found.' });
        return;
      }

      const isPrivilege =
        req.messRole === 'owner' || req.messRole === 'super_admin';
      if (!isPrivilege && item.authorUid !== String(req.user!._id)) {
        res.status(403).json({ error: 'You can only delete your own review messages.' });
        return;
      }

      await item.deleteOne();
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete review message.' });
    }
  }
);

export default router;
