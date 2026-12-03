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
import { ExpenseModel, LedgerModel, MemberModel } from '../models/index.ts';
import { createMessNotification, recordActivityLog } from '../services/auditService.ts';
import { fromPaisa, getTodayISO, round2, toPaisa } from '../services/financialEngine.ts';
import {
  postLedgerReversal,
  recordExpenseLedger,
  withMongoTransaction,
} from '../services/ledgerService.ts';

const router = Router({ mergeParams: true });

const createExpenseSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.string().trim().min(1).max(60),
  amount: z.number().positive().max(10000000),
  paidByMemberId: z.string().trim(),
  description: z.string().trim().min(1).max(300),
  receiptRef: z.string().trim().max(500).optional(),
  paymentMethod: z.string().trim().max(40).optional().default('Mess Fund'),
  allocationType: z.enum(['shared', 'individual']).optional().default('shared'),
  sharedRuleOverride: z.enum(['equal', 'by_meal_count', 'custom']).optional(),
  targetMemberId: z.string().trim().optional(),
  customAllocations: z
    .array(
      z.object({
        memberId: z.string().trim(),
        amount: z.number().min(0),
      })
    )
    .optional()
    .default([]),
  approvalStatus: z.enum(['approved', 'pending', 'rejected']).optional(),
});

const updateExpenseSchema = createExpenseSchema.partial();

const approvalSchema = z.object({
  approvalStatus: z.enum(['approved', 'pending', 'rejected']),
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

      const filter: Record<string, unknown> = { messId };
      if (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)) {
        filter.month = req.query.month;
      }
      if (typeof req.query.category === 'string' && req.query.category.trim()) {
        filter.category = req.query.category.trim();
      }
      if (
        (typeof req.query.dateFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.dateFrom)) ||
        (typeof req.query.dateTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.dateTo))
      ) {
        const range: Record<string, string> = {};
        if (typeof req.query.dateFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.dateFrom)) {
          range.$gte = req.query.dateFrom;
        }
        if (typeof req.query.dateTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.dateTo)) {
          range.$lte = req.query.dateTo;
        }
        filter.expenseDate = range;
      }
      if (
        req.query.status === 'approved' ||
        req.query.status === 'pending' ||
        req.query.status === 'rejected'
      ) {
        filter.status = req.query.status;
      }

      const items = await ExpenseModel.find(filter).sort({ expenseDate: -1 }).lean();
      const visible = items.filter((e) => {
        if (isPrivilege) return true;
        if ((e.allocationType || 'shared') === 'shared') return true;
        return req.memberId && String(e.targetMemberId) === req.memberId;
      });

      res.json({
        expenses: visible.map((e) => ({
          id: String(e._id),
          messId,
          date: e.expenseDate,
          month: e.month,
          category: e.category,
          amount: e.amount,
          paidByMemberId: String(e.paidBy),
          paidByName: e.paidByName,
          description: e.description,
          receiptRef: e.receiptImage,
          paymentMethod: e.paymentMethod,
          allocationType: e.allocationType || 'shared',
          sharedRuleOverride: e.sharedRuleOverride,
          targetMemberId: e.targetMemberId ? String(e.targetMemberId) : undefined,
          customAllocations: (e.customAllocations || []).map(
            (c: { memberId: unknown; amount: number }) => ({
              memberId: String(c.memberId),
              amount: c.amount,
            })
          ),
          approvalStatus: e.status,
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load expenses.' });
    }
  }
);

router.get(
  '/summary',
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
      const month =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : getTodayISO().slice(0, 7);

      const items = await ExpenseModel.find({ messId, month }).lean();
      const visible = items.filter((e) => {
        if (isPrivilege) return true;
        if ((e.allocationType || 'shared') === 'shared') return true;
        return req.memberId && String(e.targetMemberId) === req.memberId;
      });

      let approvedPaisa = 0;
      let pendingPaisa = 0;
      let rejectedPaisa = 0;
      const categoryTotals = new Map<string, number>();
      const dateTotals = new Map<string, number>();

      for (const e of visible) {
        const paisa = toPaisa(e.amount);
        if (e.status === 'pending') {
          pendingPaisa += paisa;
        } else if (e.status === 'rejected') {
          rejectedPaisa += paisa;
        } else {
          approvedPaisa += paisa;
          categoryTotals.set(e.category, (categoryTotals.get(e.category) || 0) + paisa);
          dateTotals.set(e.expenseDate, (dateTotals.get(e.expenseDate) || 0) + paisa);
        }
      }

      res.json({
        month,
        totalApproved: fromPaisa(approvedPaisa),
        totalPending: fromPaisa(pendingPaisa),
        totalRejected: fromPaisa(rejectedPaisa),
        categorySummary: Array.from(categoryTotals.entries()).map(([category, paisa]) => ({
          category,
          total: fromPaisa(paisa),
        })),
        dateSummary: Array.from(dateTotals.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, paisa]) => ({
            date,
            total: fromPaisa(paisa),
          })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to summarize expenses.' });
    }
  }
);

router.post(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(['owner', 'manager', 'member']),
  validateSchema(createExpenseSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const body = req.body as z.infer<typeof createExpenseSchema>;
      const month = body.date.slice(0, 7);

      if (await isMonthFinalized(messId, month)) {
        res.status(423).json({ error: `Month ${month} is finalized and locked.` });
        return;
      }

      if (req.messRole === 'member' || req.messRole === 'manager') {
        if (!req.memberId || body.paidByMemberId !== req.memberId) {
          res.status(403).json({
            error: 'Members and Managers can only submit expense requests paid by themselves.',
          });
          return;
        }
      }

      if (!isValidObjectId(body.paidByMemberId)) {
        res.status(400).json({ error: 'Invalid payer member ID.' });
        return;
      }
      const payer = await MemberModel.findOne({ _id: body.paidByMemberId, messId });
      if (!payer) {
        res.status(404).json({ error: 'Paying member not found.' });
        return;
      }

      if (body.allocationType === 'individual') {
        if (!body.targetMemberId || !isValidObjectId(body.targetMemberId)) {
          res.status(400).json({
            error: 'Individual expenses require a valid target member.',
          });
          return;
        }
        const targetExists = await MemberModel.exists({ _id: body.targetMemberId, messId });
        if (!targetExists) {
          res.status(404).json({ error: 'Target member not found in this Mess.' });
          return;
        }
      }

      const amount = round2(body.amount);
      if (body.sharedRuleOverride === 'custom') {
        const sumCustomPaisa = body.customAllocations.reduce(
          (acc, c) => acc + toPaisa(c.amount),
          0
        );
        if (Math.abs(sumCustomPaisa - toPaisa(amount)) > 1) {
          res.status(400).json({
            error: 'Custom allocation amounts must add up to the total expense amount.',
          });
          return;
        }
      }

      const isOwner = req.messRole === 'owner' || req.messRole === 'super_admin';
      const status = isOwner ? body.approvalStatus || 'approved' : 'pending';

      const created = await withMongoTransaction(async (session) => {
        const docs = await ExpenseModel.create(
          [
            {
              messId,
              category: body.category,
              description: body.description,
              amount,
              expenseDate: body.date,
              month,
              paidBy: payer._id,
              paidByName: payer.fullName,
              receiptImage: body.receiptRef || undefined,
              paymentMethod: body.paymentMethod,
              allocationType: body.allocationType,
              sharedRuleOverride: body.sharedRuleOverride,
              targetMemberId:
                body.allocationType === 'individual' && body.targetMemberId
                  ? new Types.ObjectId(body.targetMemberId)
                  : undefined,
              customAllocations: body.customAllocations
                .filter((c) => isValidObjectId(c.memberId))
                .map((c) => ({
                  memberId: new Types.ObjectId(c.memberId),
                  amount: round2(c.amount),
                })),
              status,
              ...(status === 'approved' ? { approvedBy: req.user!._id } : {}),
              createdBy: req.user!._id,
            },
          ],
          session ? { session } : undefined
        );
        const doc = docs[0];

        if (status === 'approved') {
          await recordExpenseLedger({
            messId,
            expenseId: String(doc._id),
            memberId: String(payer._id),
            memberName: payer.fullName,
            category: body.category,
            description: body.description,
            amount,
            date: body.date,
            month,
            createdBy: String(req.user!._id),
            createdByName: req.user!.name,
            session,
          });
        }
        return doc;
      });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Expenses',
        action: `Added ${body.allocationType} ${body.category} expense (${status})`,
        recordId: String(created._id),
        details: `${body.description} · ${amount}`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ id: String(created._id), status });
    } catch {
      res.status(500).json({ error: 'Failed to create expense.' });
    }
  }
);

router.patch(
  '/:expenseId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(updateExpenseSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { expenseId } = req.params;
      if (!isValidObjectId(expenseId)) {
        res.status(400).json({ error: 'Invalid expense ID.' });
        return;
      }

      const expense = await ExpenseModel.findOne({ _id: expenseId, messId });
      if (!expense) {
        res.status(404).json({ error: 'Expense not found.' });
        return;
      }

      const isOwner = req.messRole === 'owner' || req.messRole === 'super_admin';
      if (expense.status === 'approved' && !isOwner) {
        res.status(403).json({
          error: 'Approved expenses can only be modified by the Mess Owner.',
        });
        return;
      }

      const body = req.body as z.infer<typeof updateExpenseSchema>;
      const targetMonth = body.date ? body.date.slice(0, 7) : expense.month;
      if ((await isMonthFinalized(messId, expense.month)) || (await isMonthFinalized(messId, targetMonth))) {
        res.status(423).json({ error: 'Cannot edit expenses in a finalized month.' });
        return;
      }

      const prevSnapshot = {
        amount: expense.amount,
        category: expense.category,
        description: expense.description,
        expenseDate: expense.expenseDate,
        month: expense.month,
        paidById: String(expense.paidBy),
        paidByName: expense.paidByName,
      };

      if (body.paidByMemberId !== undefined) {
        if (!isValidObjectId(body.paidByMemberId)) {
          res.status(400).json({ error: 'Invalid payer member ID.' });
          return;
        }
        const payer = await MemberModel.findOne({ _id: body.paidByMemberId, messId });
        if (!payer) {
          res.status(404).json({ error: 'Paying member not found.' });
          return;
        }
        expense.paidBy = payer._id;
        expense.paidByName = payer.fullName;
      }

      const nextAmount = body.amount !== undefined ? round2(body.amount) : expense.amount;
      const nextAllocationType = body.allocationType ?? expense.allocationType;
      const nextSharedRule = body.sharedRuleOverride ?? expense.sharedRuleOverride;
      const nextTargetMemberId =
        body.targetMemberId !== undefined
          ? body.targetMemberId
          : expense.targetMemberId
          ? String(expense.targetMemberId)
          : undefined;

      if (nextAllocationType === 'individual') {
        if (!nextTargetMemberId || !isValidObjectId(nextTargetMemberId)) {
          res.status(400).json({ error: 'Individual expenses require a valid target member.' });
          return;
        }
        const targetExists = await MemberModel.exists({ _id: nextTargetMemberId, messId });
        if (!targetExists) {
          res.status(404).json({ error: 'Target member not found in this Mess.' });
          return;
        }
        expense.targetMemberId = new Types.ObjectId(nextTargetMemberId);
      } else if (body.allocationType === 'shared') {
        expense.targetMemberId = undefined;
      }

      const nextCustomAllocations =
        body.customAllocations !== undefined
          ? body.customAllocations
          : expense.customAllocations.map((c: { memberId: unknown; amount: number }) => ({
              memberId: String(c.memberId),
              amount: c.amount,
            }));

      if (nextSharedRule === 'custom') {
        const sumCustomPaisa = nextCustomAllocations.reduce(
          (acc: number, c: { amount: number }) => acc + toPaisa(c.amount),
          0
        );
        if (Math.abs(sumCustomPaisa - toPaisa(nextAmount)) > 1) {
          res.status(400).json({
            error: 'Custom allocation amounts must add up to the total expense amount.',
          });
          return;
        }
      }

      if (body.date !== undefined) {
        expense.expenseDate = body.date;
        expense.month = targetMonth;
      }
      if (body.category !== undefined) expense.category = body.category;
      if (body.description !== undefined) expense.description = body.description;
      if (body.amount !== undefined) expense.amount = nextAmount;
      if (body.receiptRef !== undefined) expense.receiptImage = body.receiptRef || undefined;
      if (body.paymentMethod !== undefined) expense.paymentMethod = body.paymentMethod;
      if (body.allocationType !== undefined) expense.allocationType = body.allocationType;
      if (body.sharedRuleOverride !== undefined) expense.sharedRuleOverride = body.sharedRuleOverride;
      if (body.customAllocations !== undefined) {
        expense.customAllocations = body.customAllocations
          .filter((c) => isValidObjectId(c.memberId))
          .map((c) => ({
            memberId: new Types.ObjectId(c.memberId),
            amount: round2(c.amount),
          }));
      }

      const needsLedgerUpdate =
        expense.status === 'approved' &&
        (toPaisa(prevSnapshot.amount) !== toPaisa(expense.amount) ||
          prevSnapshot.paidById !== String(expense.paidBy) ||
          prevSnapshot.expenseDate !== expense.expenseDate);

      await withMongoTransaction(async (session) => {
        await expense.save({ session });
        if (needsLedgerUpdate) {
          const ts = Date.now().toString(36);
          const expRef = `EXP-${expenseId.slice(-6).toUpperCase()}`;
          const origEntry = await LedgerModel.findOne({
            messId,
            reference: expRef,
            transactionType: 'expense_paid',
            isReversal: false,
          })
            .sort({ timestamp: -1 })
            .session(session || null)
            .lean();

          await postLedgerReversal({
            messId,
            originalTransactionId: origEntry?.transactionId,
            originalReference: expRef,
            memberId: prevSnapshot.paidById,
            memberName: prevSnapshot.paidByName,
            month: prevSnapshot.month,
            date: prevSnapshot.expenseDate,
            originalDebit: prevSnapshot.amount,
            originalCredit: 0,
            amount: prevSnapshot.amount,
            reason: `Expense ${expense.category} updated: reversing previous amount (${prevSnapshot.amount})`,
            createdBy: String(req.user!._id),
            createdByName: req.user!.name,
            idempotencyKey: `expense:${expenseId}:rev:${ts}`,
            session,
          });

          await recordExpenseLedger({
            messId,
            expenseId,
            memberId: String(expense.paidBy),
            memberName: expense.paidByName,
            category: expense.category,
            description: expense.description,
            amount: expense.amount,
            date: expense.expenseDate,
            month: expense.month,
            createdBy: String(req.user!._id),
            createdByName: req.user!.name,
            cycleSuffix: `edit-${ts}`,
            session,
          });
        }
      });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Expenses',
        action: `Updated ${expense.category} expense`,
        recordId: expenseId,
        previousValue: prevSnapshot,
        newValue: {
          amount: expense.amount,
          category: expense.category,
          description: expense.description,
          expenseDate: expense.expenseDate,
        },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update expense.' });
    }
  }
);

async function handleExpenseApprovalChange(
  req: AuthenticatedRequest,
  res: Response,
  approvalStatus: 'approved' | 'pending' | 'rejected'
): Promise<void> {
  const messId = String(req.mess!._id);
  const { expenseId } = req.params;
  if (!isValidObjectId(expenseId)) {
    res.status(400).json({ error: 'Invalid expense ID.' });
    return;
  }

  const expense = await ExpenseModel.findOne({ _id: expenseId, messId });
  if (!expense) {
    res.status(404).json({ error: 'Expense not found.' });
    return;
  }
  if (await isMonthFinalized(messId, expense.month)) {
    res.status(423).json({ error: `Month ${expense.month} is finalized.` });
    return;
  }

  const prev = expense.status;
  if (prev === approvalStatus) {
    res.json({ ok: true, status: approvalStatus });
    return;
  }

  expense.status = approvalStatus;
  expense.approvedBy = req.user!._id;

  await withMongoTransaction(async (session) => {
    await expense.save({ session });
    const ts = Date.now().toString(36);

    if (prev !== 'approved' && approvalStatus === 'approved') {
      await recordExpenseLedger({
        messId,
        expenseId,
        memberId: String(expense.paidBy),
        memberName: expense.paidByName,
        category: expense.category,
        description: expense.description,
        amount: expense.amount,
        date: expense.expenseDate,
        month: expense.month,
        createdBy: String(req.user!._id),
        createdByName: req.user!.name,
        cycleSuffix: ts,
        session,
      });
    } else if (prev === 'approved' && approvalStatus !== 'approved') {
      const expRef = `EXP-${expenseId.slice(-6).toUpperCase()}`;
      const origEntry = await LedgerModel.findOne({
        messId,
        reference: expRef,
        transactionType: 'expense_paid',
        isReversal: false,
      })
        .sort({ timestamp: -1 })
        .session(session || null)
        .lean();

      await postLedgerReversal({
        messId,
        originalTransactionId: origEntry?.transactionId,
        originalReference: expRef,
        memberId: String(expense.paidBy),
        memberName: expense.paidByName,
        month: expense.month,
        date: expense.expenseDate,
        originalDebit: expense.amount,
        originalCredit: 0,
        amount: expense.amount,
        reason: `Expense ${expense.category} marked ${approvalStatus}`,
        createdBy: String(req.user!._id),
        createdByName: req.user!.name,
        idempotencyKey: `expense:${expenseId}:rev:${approvalStatus}:${ts}`,
        session,
      });
    }
  });

  await recordActivityLog({
    messId,
    userId: String(req.user!._id),
    actorName: req.user!.name,
    module: 'Expenses',
    action: `Marked expense ${approvalStatus}`,
    recordId: expenseId,
    previousValue: { status: prev },
    newValue: { status: approvalStatus },
    ipAddress: getClientIp(req),
  });

  const payer = await MemberModel.findById(expense.paidBy).lean();
  if (payer?.userId) {
    await createMessNotification({
      messId,
      targetUserId: String(payer.userId),
      title: `Expense ${approvalStatus === 'approved' ? 'Approved' : approvalStatus === 'rejected' ? 'Rejected' : 'Updated'}`,
      message: `${expense.category} expense (${expense.amount}) was ${approvalStatus}.`,
      notificationType: 'approval',
    });
  }

  res.json({ ok: true, status: approvalStatus });
}

router.patch(
  '/:expenseId/approval',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(approvalSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { approvalStatus } = req.body as z.infer<typeof approvalSchema>;
      await handleExpenseApprovalChange(req, res, approvalStatus);
    } catch {
      res.status(500).json({ error: 'Failed to update expense approval.' });
    }
  }
);

router.post(
  '/:expenseId/approve',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      await handleExpenseApprovalChange(req, res, 'approved');
    } catch {
      res.status(500).json({ error: 'Failed to approve expense.' });
    }
  }
);

router.post(
  '/:expenseId/reject',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      await handleExpenseApprovalChange(req, res, 'rejected');
    } catch {
      res.status(500).json({ error: 'Failed to reject expense.' });
    }
  }
);

router.delete(
  '/:expenseId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { expenseId } = req.params;
      if (!isValidObjectId(expenseId)) {
        res.status(400).json({ error: 'Invalid expense ID.' });
        return;
      }

      const expense = await ExpenseModel.findOne({ _id: expenseId, messId });
      if (!expense) {
        res.status(404).json({ error: 'Expense not found.' });
        return;
      }
      if (await isMonthFinalized(messId, expense.month)) {
        res.status(423).json({ error: `Month ${expense.month} is finalized.` });
        return;
      }
      if (
        expense.status === 'approved' &&
        req.messRole !== 'owner' &&
        req.messRole !== 'super_admin'
      ) {
        res.status(403).json({
          error: 'Approved expenses can only be deleted by the Mess Owner.',
        });
        return;
      }

      await withMongoTransaction(async (session) => {
        await ExpenseModel.deleteOne({ _id: expense._id }, session ? { session } : undefined);
        if (expense.status === 'approved') {
          const expRef = `EXP-${expenseId.slice(-6).toUpperCase()}`;
          const origEntry = await LedgerModel.findOne({
            messId,
            reference: expRef,
            transactionType: 'expense_paid',
            isReversal: false,
          })
            .sort({ timestamp: -1 })
            .session(session || null)
            .lean();

          await postLedgerReversal({
            messId,
            originalTransactionId: origEntry?.transactionId,
            originalReference: expRef,
            memberId: String(expense.paidBy),
            memberName: expense.paidByName,
            month: expense.month,
            date: getTodayISO(),
            originalDebit: expense.amount,
            originalCredit: 0,
            amount: expense.amount,
            reason: `Deleted ${expense.category} expense: ${expense.description}`,
            createdBy: String(req.user!._id),
            createdByName: req.user!.name,
            idempotencyKey: `expense:${expenseId}:deleted:${Date.now().toString(36)}`,
            session,
          });
        }
      });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Expenses',
        action: `Deleted ${expense.category} expense`,
        recordId: expenseId,
        previousValue: { amount: expense.amount },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete expense.' });
    }
  }
);

export default router;
