import { Router, type Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import {
  getClientIp,
  isMonthFinalized,
  isValidObjectId,
  requireAuth,
  requireDb,
  requireMessMembership,
  validateSchema,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { LedgerModel, MemberModel } from '../models/index.ts';
import { recordActivityLog } from '../services/auditService.ts';
import { round2 } from '../services/financialEngine.ts';
import { postLedgerEntry, withMongoTransaction } from '../services/ledgerService.ts';

const router = Router({ mergeParams: true });

const correctionSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  memberId: z.string().trim().optional(),
  debit: z.number().min(0).max(10000000).optional().default(0),
  credit: z.number().min(0).max(10000000).optional().default(0),
  description: z.string().trim().min(3).max(300),
  reference: z.string().trim().max(120).optional(),
  reversalOfTransactionId: z.string().trim().max(80).optional(),
});

router.get(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const isPrivilege =
        req.messRole === 'owner' ||
        req.messRole === 'manager' ||
        req.messRole === 'super_admin';

      const filter: Record<string, unknown> = { messId: new Types.ObjectId(messId) };

      if (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)) {
        filter.month = req.query.month;
      }
      if (
        typeof req.query.transactionType === 'string' &&
        req.query.transactionType.trim().length > 0
      ) {
        filter.transactionType = req.query.transactionType.trim();
      }

      if (!isPrivilege) {
        if (!req.memberId || !isValidObjectId(req.memberId)) {
          res.json({
            entries: [],
            summary: { totalDebit: 0, totalCredit: 0, entryCount: 0 },
          });
          return;
        }
        filter.memberId = new Types.ObjectId(req.memberId);
      } else if (
        typeof req.query.memberId === 'string' &&
        isValidObjectId(req.query.memberId)
      ) {
        filter.memberId = new Types.ObjectId(req.query.memberId);
      }

      const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 250));
      const entries = await LedgerModel.find(filter)
        .sort({ timestamp: -1 })
        .limit(limit)
        .lean();

      const totalDebit = round2(entries.reduce((acc, e) => acc + (Number(e.debit) || 0), 0));
      const totalCredit = round2(entries.reduce((acc, e) => acc + (Number(e.credit) || 0), 0));

      res.json({
        entries: entries.map((e) => ({
          id: String(e._id),
          messId: String(e.messId),
          transactionId: e.transactionId,
          memberId: e.memberId ? String(e.memberId) : undefined,
          memberName: e.memberName,
          month: e.month,
          transactionType: e.transactionType,
          debit: e.debit,
          credit: e.credit,
          amount: e.amount,
          date: e.date,
          description: e.description,
          reference: e.reference,
          isReversal: Boolean(e.isReversal),
          reversalOfTransactionId: e.reversalOfTransactionId,
          createdByName: e.createdByName,
          timestamp: e.timestamp,
        })),
        summary: {
          totalDebit,
          totalCredit,
          entryCount: entries.length,
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to load financial ledger.' });
    }
  }
);

router.post(
  '/correction',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(correctionSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const body = req.body as z.infer<typeof correctionSchema>;

      if (body.date.slice(0, 7) !== body.month) {
        res.status(400).json({ error: 'Correction date must fall within the specified month.' });
        return;
      }

      if (body.debit <= 0 && body.credit <= 0) {
        res.status(400).json({ error: 'Either debit or credit must be greater than zero.' });
        return;
      }

      if (await isMonthFinalized(messId, body.month)) {
        res.status(403).json({
          error: 'Month is finalized. Reopen the month before posting ledger corrections.',
        });
        return;
      }

      let memberName: string | undefined;
      let resolvedMemberId: string | undefined;
      if (body.memberId) {
        if (!isValidObjectId(body.memberId)) {
          res.status(400).json({ error: 'Invalid member ID.' });
          return;
        }
        const member = await MemberModel.findOne({ _id: body.memberId, messId }).lean();
        if (!member) {
          res.status(404).json({ error: 'Member not found in this Mess.' });
          return;
        }
        resolvedMemberId = String(member._id);
        memberName = member.fullName;
      }

      const amount = round2(Math.max(body.debit, body.credit));
      const entry = await withMongoTransaction(async (session) =>
        postLedgerEntry({
          messId,
          memberId: resolvedMemberId,
          memberName,
          month: body.month,
          transactionType: 'financial_correction',
          debit: round2(body.debit),
          credit: round2(body.credit),
          amount,
          date: body.date,
          description: body.description,
          reference: body.reference,
          isReversal: Boolean(body.reversalOfTransactionId),
          reversalOfTransactionId: body.reversalOfTransactionId,
          createdBy: String(req.user!._id),
          createdByName: req.user!.name,
          session,
        })
      );

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Ledger',
        action: `Posted financial correction (${entry.transactionId})`,
        recordId: String(entry._id),
        details: `${body.description} | Debit: ${entry.debit}, Credit: ${entry.credit}`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        entry: {
          id: String(entry._id),
          messId: String(entry.messId),
          transactionId: entry.transactionId,
          memberId: entry.memberId ? String(entry.memberId) : undefined,
          memberName: entry.memberName,
          month: entry.month,
          transactionType: entry.transactionType,
          debit: entry.debit,
          credit: entry.credit,
          amount: entry.amount,
          date: entry.date,
          description: entry.description,
          reference: entry.reference,
          isReversal: entry.isReversal,
          reversalOfTransactionId: entry.reversalOfTransactionId,
          createdByName: entry.createdByName,
          timestamp: entry.timestamp,
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to post ledger correction.' });
    }
  }
);

export default router;
