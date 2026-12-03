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
import { MonthlyAccountModel } from '../models/index.ts';
import {
  ClosingConflictError,
  finalizeMonthlyClosing,
  previewMonthlyClosing,
  reopenMonthlyClosing,
} from '../services/monthlyClosingService.ts';

const router = Router({ mergeParams: true });

const closeSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  notes: z.string().trim().max(300).optional(),
  zeroMealOverrideApproved: z.boolean().optional().default(false),
});

const reopenBodySchema = z.object({
  notes: z.string().trim().max(300).optional(),
});

function formatMonthlyAccountDoc(
  doc: {
    _id: unknown;
    messId: unknown;
    month: number;
    year: number;
    monthKey: string;
    totalMeals: number;
    totalMarketCost: number;
    totalSharedExpenses: number;
    totalIndividualExpenses: number;
    totalDeposits: number;
    mealRate: number;
    memberAccounts: Array<{
      memberId: unknown;
      memberCode: string;
      fullName: string;
      totalMeals: number;
      mealCost: number;
      allocatedSharedExpenses: number;
      fixedCharges: number;
      individualExpenses: number;
      otherIndividualCharges: number;
      totalBill: number;
      totalDeposits: number;
      previousBalance: number;
      closingBalance: number;
      dueAmount: number;
      creditBalance: number;
    }>;
    totalDue: number;
    totalCredit: number;
    openingCashBalance: number;
    closingCashBalance: number;
    status: 'open' | 'finalized';
    zeroMealOverrideApproved?: boolean;
    reopenCount?: number;
    notes?: string;
    finalizedBy?: unknown;
    finalizedAt?: Date;
    createdAt?: Date;
    updatedAt?: Date;
  },
  restrictToMemberId?: string
) {
  const accounts = (doc.memberAccounts || []).map((m) => ({
    ...m,
    memberId: String(m.memberId),
  }));
  const scopedAccounts = restrictToMemberId
    ? accounts.filter((m) => m.memberId === restrictToMemberId)
    : accounts;

  return {
    id: String(doc._id),
    messId: String(doc.messId),
    month: doc.month,
    year: doc.year,
    monthKey: doc.monthKey,
    totalMeals: doc.totalMeals,
    totalMarketCost: doc.totalMarketCost,
    totalSharedExpenses: doc.totalSharedExpenses,
    totalIndividualExpenses: doc.totalIndividualExpenses,
    totalDeposits: doc.totalDeposits,
    mealRate: doc.mealRate,
    memberAccounts: scopedAccounts,
    totalDue: doc.totalDue,
    totalCredit: doc.totalCredit,
    openingCashBalance: doc.openingCashBalance,
    closingCashBalance: doc.closingCashBalance,
    status: doc.status,
    zeroMealOverrideApproved: Boolean(doc.zeroMealOverrideApproved),
    reopenCount: doc.reopenCount || 0,
    notes: doc.notes,
    finalizedBy: doc.finalizedBy ? String(doc.finalizedBy) : undefined,
    finalizedAt: doc.finalizedAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

router.post(
  '/preview',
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
  '/close',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(closeSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { month, notes, zeroMealOverrideApproved } = req.body as z.infer<typeof closeSchema>;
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
        monthlyAccount: formatMonthlyAccountDoc(result.account.toObject()),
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
        req.messRole === 'super_admin';
      const restrictToMemberId = !isPrivilege ? req.memberId || '__none__' : undefined;

      const filter: Record<string, unknown> = { messId };
      if (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)) {
        filter.monthKey = req.query.month;
      }

      const accounts = await MonthlyAccountModel.find(filter)
        .sort({ year: -1, month: -1 })
        .lean();

      res.json({
        monthlyAccounts: accounts.map((acc) => formatMonthlyAccountDoc(acc, restrictToMemberId)),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load monthly accounts.' });
    }
  }
);

router.get(
  '/:accountId',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { accountId } = req.params;
      const isPrivilege =
        req.messRole === 'owner' ||
        req.messRole === 'super_admin';
      const restrictToMemberId = !isPrivilege ? req.memberId || '__none__' : undefined;

      let account = null;
      if (isValidObjectId(accountId)) {
        account = await MonthlyAccountModel.findOne({ _id: accountId, messId }).lean();
      } else if (/^\d{4}-\d{2}$/.test(accountId)) {
        account = await MonthlyAccountModel.findOne({ messId, monthKey: accountId }).lean();
      } else {
        res.status(400).json({ error: 'Invalid monthly account identifier.' });
        return;
      }

      if (!account) {
        res.status(404).json({ error: 'Monthly account record not found.' });
        return;
      }

      res.json({
        monthlyAccount: formatMonthlyAccountDoc(account, restrictToMemberId),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load monthly account details.' });
    }
  }
);

router.post(
  '/:accountId/reopen',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(reopenBodySchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { accountId } = req.params;
      const { notes } = req.body as z.infer<typeof reopenBodySchema>;

      let account = null;
      if (isValidObjectId(accountId)) {
        account = await MonthlyAccountModel.findOne({ _id: accountId, messId }).lean();
      } else if (/^\d{4}-\d{2}$/.test(accountId)) {
        account = await MonthlyAccountModel.findOne({ messId, monthKey: accountId }).lean();
      } else {
        res.status(400).json({ error: 'Invalid monthly account identifier.' });
        return;
      }

      if (!account) {
        res.status(404).json({ error: 'Monthly account record not found.' });
        return;
      }

      const result = await reopenMonthlyClosing({
        messId,
        month: account.monthKey,
        actorUserId: String(req.user!._id),
        actorName: req.user!.name,
        notes,
        ipAddress: getClientIp(req),
      });

      res.json({
        ok: true,
        alreadyOpen: result.alreadyOpen,
        reversedLedgerCount: result.reversedLedgerCount,
        monthlyAccount: formatMonthlyAccountDoc(result.account.toObject()),
      });
    } catch (err) {
      if (err instanceof ClosingConflictError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: 'Failed to reopen monthly account.' });
    }
  }
);

export default router;
