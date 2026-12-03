import crypto from 'crypto';
import { Router, type Response } from 'express';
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
import { DepositModel, LedgerModel, MemberModel } from '../models/index.ts';
import { createMessNotification, recordActivityLog } from '../services/auditService.ts';
import { sendEmailNotification } from '../services/emailService.ts';
import { getTodayISO, round2, toPaisa } from '../services/financialEngine.ts';
import {
  postLedgerReversal,
  recordDepositLedger,
  withMongoTransaction,
} from '../services/ledgerService.ts';

const router = Router({ mergeParams: true });

const createDepositSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  memberId: z.string().trim(),
  amount: z.number().positive().max(10000000),
  paymentMethod: z.string().trim().min(1).max(40),
  transactionRef: z.string().trim().max(80).optional(),
  receivedBy: z.string().trim().min(1).max(80).optional(),
  notes: z.string().trim().max(300).optional(),
  status: z.enum(['approved', 'pending']).optional(),
});

const updateDepositSchema = createDepositSchema.partial();

const approvalSchema = z.object({
  status: z.enum(['approved', 'pending', 'rejected']),
  note: z.string().trim().max(240).optional(),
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
      if (!isPrivilege) {
        if (!req.memberId) {
          res.json({ deposits: [] });
          return;
        }
        filter.memberId = req.memberId;
      } else if (typeof req.query.memberId === 'string' && isValidObjectId(req.query.memberId)) {
        filter.memberId = req.query.memberId;
      }

      if (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)) {
        filter.month = req.query.month;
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
        filter.depositDate = range;
      }
      if (
        req.query.status === 'approved' ||
        req.query.status === 'pending' ||
        req.query.status === 'rejected'
      ) {
        filter.status = req.query.status;
      }
      if (typeof req.query.paymentMethod === 'string' && req.query.paymentMethod.trim()) {
        filter.paymentMethod = req.query.paymentMethod.trim();
      }

      const items = await DepositModel.find(filter).sort({ depositDate: -1 }).lean();
      res.json({
        deposits: items.map((d) => ({
          id: String(d._id),
          messId,
          date: d.depositDate,
          month: d.month,
          memberId: String(d.memberId),
          memberName: d.memberName,
          amount: d.amount,
          paymentMethod: d.paymentMethod,
          transactionRef: d.transactionReference,
          receivedBy: d.receivedBy,
          receiptNumber: d.receiptNumber,
          notes: d.notes,
          status: d.status,
          history: d.history || [],
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load deposits.' });
    }
  }
);

router.get(
  '/:depositId',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { depositId } = req.params;
      if (!isValidObjectId(depositId)) {
        res.status(400).json({ error: 'Invalid deposit ID.' });
        return;
      }
      const deposit = await DepositModel.findOne({ _id: depositId, messId }).lean();
      if (!deposit) {
        res.status(404).json({ error: 'Deposit record not found.' });
        return;
      }

      const isPrivilege =
        req.messRole === 'owner' ||
        req.messRole === 'manager' ||
        req.messRole === 'super_admin';
      if (!isPrivilege && (!req.memberId || String(deposit.memberId) !== req.memberId)) {
        res.status(403).json({ error: 'Access denied to this deposit receipt.' });
        return;
      }

      res.json({
        deposit: {
          id: String(deposit._id),
          messId,
          date: deposit.depositDate,
          month: deposit.month,
          memberId: String(deposit.memberId),
          memberName: deposit.memberName,
          amount: deposit.amount,
          paymentMethod: deposit.paymentMethod,
          transactionRef: deposit.transactionReference,
          receivedBy: deposit.receivedBy,
          receiptNumber: deposit.receiptNumber,
          notes: deposit.notes,
          status: deposit.status,
          history: deposit.history || [],
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to load deposit details.' });
    }
  }
);

router.post(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(createDepositSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const body = req.body as z.infer<typeof createDepositSchema>;
      const month = body.date.slice(0, 7);

      if (await isMonthFinalized(messId, month)) {
        res.status(423).json({ error: `Month ${month} is finalized and locked.` });
        return;
      }
      if (!isValidObjectId(body.memberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }

      const member = await MemberModel.findOne({ _id: body.memberId, messId });
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      const cleanTxRef = body.transactionRef?.trim();
      if (cleanTxRef) {
        const dup = await DepositModel.findOne({
          messId,
          transactionReference: cleanTxRef,
        }).lean();
        if (dup) {
          res.status(409).json({
            error: `Transaction reference "${cleanTxRef}" has already been recorded in this Mess.`,
          });
          return;
        }
      }

      const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
      const receiptNumber = `RCP-${month.replace('-', '')}-${Date.now().toString().slice(-4)}-${suffix}`;
      const amount = round2(body.amount);
      const receivedBy = body.receivedBy || req.user!.name;
      const isOwner = req.messRole === 'owner' || req.messRole === 'super_admin';
      const status = isOwner ? body.status || 'approved' : 'pending';

      const created = await withMongoTransaction(async (session) => {
        const docs = await DepositModel.create(
          [
            {
              messId,
              memberId: member._id,
              memberName: member.fullName,
              amount,
              depositDate: body.date,
              month,
              paymentMethod: body.paymentMethod,
              transactionReference: cleanTxRef || undefined,
              receivedBy,
              receiptNumber,
              notes: body.notes || undefined,
              status,
              ...(status === 'approved' ? { approvedBy: req.user!._id } : {}),
              history: [
                {
                  action: status === 'approved' ? 'Recorded & Approved' : 'Submitted for Approval',
                  actorId: req.user!._id,
                  actorName: req.user!.name,
                  note: body.notes,
                },
              ],
              createdBy: req.user!._id,
            },
          ],
          session ? { session } : undefined
        );
        const doc = docs[0];

        if (status === 'approved') {
          await recordDepositLedger({
            messId,
            depositId: String(doc._id),
            memberId: String(member._id),
            memberName: member.fullName,
            amount,
            date: body.date,
            month,
            receiptNumber,
            paymentMethod: body.paymentMethod,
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
        module: 'Deposits',
        action: `Recorded deposit (${status}) for ${member.fullName}`,
        recordId: String(created._id),
        details: `${amount} via ${body.paymentMethod} (${receiptNumber})`,
        ipAddress: getClientIp(req),
      });

      if (member.userId) {
        await createMessNotification({
          messId,
          targetUserId: String(member.userId),
          title: 'Deposit Recorded',
          message: `A deposit of ${amount} (${receiptNumber}) was recorded for your account (${status}).`,
          notificationType: 'payment',
        });
      }

      if (member.email && status === 'approved') {
        void sendEmailNotification({
          to: member.email,
          subject: `[${req.mess!.name}] Deposit Receipt ${receiptNumber}`,
          text: `Hello ${member.fullName},\n\nYour deposit of ${amount} (${body.paymentMethod}) on ${body.date} has been recorded and approved.\nReceipt #: ${receiptNumber}\n\nThank you,\n${req.mess!.name}`,
        });
      }

      res.status(201).json({ id: String(created._id), receiptNumber, status });
    } catch (err) {
      const msg =
        err instanceof Error && err.message.includes('duplicate')
          ? 'Duplicate receipt or transaction reference.'
          : 'Failed to record deposit.';
      res.status(500).json({ error: msg });
    }
  }
);

router.patch(
  '/:depositId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(updateDepositSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { depositId } = req.params;
      if (!isValidObjectId(depositId)) {
        res.status(400).json({ error: 'Invalid deposit ID.' });
        return;
      }

      const deposit = await DepositModel.findOne({ _id: depositId, messId });
      if (!deposit) {
        res.status(404).json({ error: 'Deposit record not found.' });
        return;
      }

      const isOwner = req.messRole === 'owner' || req.messRole === 'super_admin';
      if (deposit.status === 'approved' && !isOwner) {
        res.status(403).json({
          error: 'Approved deposits can only be modified by the Mess Owner.',
        });
        return;
      }

      const body = req.body as z.infer<typeof updateDepositSchema>;
      const targetMonth = body.date ? body.date.slice(0, 7) : deposit.month;
      if (
        (await isMonthFinalized(messId, deposit.month)) ||
        (await isMonthFinalized(messId, targetMonth))
      ) {
        res.status(423).json({ error: 'Cannot edit deposits in a finalized month.' });
        return;
      }

      const prevSnapshot = {
        amount: deposit.amount,
        paymentMethod: deposit.paymentMethod,
        depositDate: deposit.depositDate,
        month: deposit.month,
        memberId: String(deposit.memberId),
        memberName: deposit.memberName,
      };

      if (body.memberId !== undefined) {
        if (!isValidObjectId(body.memberId)) {
          res.status(400).json({ error: 'Invalid member ID.' });
          return;
        }
        const member = await MemberModel.findOne({ _id: body.memberId, messId });
        if (!member) {
          res.status(404).json({ error: 'Member not found.' });
          return;
        }
        deposit.memberId = member._id;
        deposit.memberName = member.fullName;
      }

      if (body.transactionRef !== undefined) {
        const cleanTxRef = body.transactionRef.trim();
        if (cleanTxRef) {
          const dup = await DepositModel.findOne({
            messId,
            transactionReference: cleanTxRef,
            _id: { $ne: deposit._id },
          }).lean();
          if (dup) {
            res.status(409).json({
              error: `Transaction reference "${cleanTxRef}" has already been recorded in this Mess.`,
            });
            return;
          }
          deposit.transactionReference = cleanTxRef;
        } else {
          deposit.transactionReference = undefined;
        }
      }

      if (body.date !== undefined) {
        deposit.depositDate = body.date;
        deposit.month = targetMonth;
      }
      if (body.amount !== undefined) deposit.amount = round2(body.amount);
      if (body.paymentMethod !== undefined) deposit.paymentMethod = body.paymentMethod;
      if (body.receivedBy !== undefined) deposit.receivedBy = body.receivedBy;
      if (body.notes !== undefined) deposit.notes = body.notes || undefined;

      deposit.history.push({
        action: 'Updated Deposit',
        actorId: req.user!._id,
        actorName: req.user!.name,
        note: body.notes,
        timestamp: new Date(),
      });

      const needsLedgerAdjustment =
        deposit.status === 'approved' &&
        (toPaisa(prevSnapshot.amount) !== toPaisa(deposit.amount) ||
          prevSnapshot.memberId !== String(deposit.memberId) ||
          prevSnapshot.depositDate !== deposit.depositDate);

      await withMongoTransaction(async (session) => {
        await deposit.save({ session });
        if (needsLedgerAdjustment) {
          const ts = Date.now().toString(36);
          const origEntry = await LedgerModel.findOne({
            messId,
            reference: deposit.receiptNumber,
            transactionType: 'deposit_received',
            isReversal: false,
          })
            .sort({ timestamp: -1 })
            .session(session || null)
            .lean();

          await postLedgerReversal({
            messId,
            originalTransactionId: origEntry?.transactionId,
            originalReference: deposit.receiptNumber,
            memberId: prevSnapshot.memberId,
            memberName: prevSnapshot.memberName,
            month: prevSnapshot.month,
            date: prevSnapshot.depositDate,
            originalDebit: 0,
            originalCredit: prevSnapshot.amount,
            amount: prevSnapshot.amount,
            reason: `Deposit ${deposit.receiptNumber} edited: reversing previous amount (${prevSnapshot.amount})`,
            createdBy: String(req.user!._id),
            createdByName: req.user!.name,
            idempotencyKey: `deposit:${depositId}:rev:${ts}`,
            session,
          });

          await recordDepositLedger({
            messId,
            depositId,
            memberId: String(deposit.memberId),
            memberName: deposit.memberName,
            amount: deposit.amount,
            date: deposit.depositDate,
            month: deposit.month,
            receiptNumber: deposit.receiptNumber,
            paymentMethod: deposit.paymentMethod,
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
        module: 'Deposits',
        action: `Updated deposit ${deposit.receiptNumber} (${deposit.memberName})`,
        recordId: depositId,
        previousValue: prevSnapshot,
        newValue: {
          amount: deposit.amount,
          paymentMethod: deposit.paymentMethod,
          depositDate: deposit.depositDate,
          memberId: String(deposit.memberId),
        },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update deposit record.' });
    }
  }
);

async function handleDepositApprovalChange(
  req: AuthenticatedRequest,
  res: Response,
  status: 'approved' | 'pending' | 'rejected',
  note?: string
): Promise<void> {
  const messId = String(req.mess!._id);
  const { depositId } = req.params;
  if (!isValidObjectId(depositId)) {
    res.status(400).json({ error: 'Invalid deposit ID.' });
    return;
  }

  const deposit = await DepositModel.findOne({ _id: depositId, messId });
  if (!deposit) {
    res.status(404).json({ error: 'Deposit record not found.' });
    return;
  }
  if (await isMonthFinalized(messId, deposit.month)) {
    res.status(423).json({ error: `Month ${deposit.month} is finalized.` });
    return;
  }

  const prevStatus = deposit.status;
  if (prevStatus === status) {
    res.json({ ok: true, status });
    return;
  }

  deposit.status = status;
  deposit.approvedBy = req.user!._id;
  deposit.history.push({
    action: `Status changed to ${status}`,
    actorId: req.user!._id,
    actorName: req.user!.name,
    note,
    timestamp: new Date(),
  });

  await withMongoTransaction(async (session) => {
    await deposit.save({ session });
    const ts = Date.now().toString(36);

    if (prevStatus !== 'approved' && status === 'approved') {
      await recordDepositLedger({
        messId,
        depositId,
        memberId: String(deposit.memberId),
        memberName: deposit.memberName,
        amount: deposit.amount,
        date: deposit.depositDate,
        month: deposit.month,
        receiptNumber: deposit.receiptNumber,
        paymentMethod: deposit.paymentMethod,
        createdBy: String(req.user!._id),
        createdByName: req.user!.name,
        cycleSuffix: ts,
        session,
      });
    } else if (prevStatus === 'approved' && status !== 'approved') {
      const origEntry = await LedgerModel.findOne({
        messId,
        reference: deposit.receiptNumber,
        transactionType: 'deposit_received',
        isReversal: false,
      })
        .sort({ timestamp: -1 })
        .session(session || null)
        .lean();

      await postLedgerReversal({
        messId,
        originalTransactionId: origEntry?.transactionId,
        originalReference: deposit.receiptNumber,
        memberId: String(deposit.memberId),
        memberName: deposit.memberName,
        month: deposit.month,
        date: deposit.depositDate,
        originalDebit: 0,
        originalCredit: deposit.amount,
        amount: deposit.amount,
        reason: `Deposit ${deposit.receiptNumber} marked ${status}${note ? `: ${note}` : ''}`,
        createdBy: String(req.user!._id),
        createdByName: req.user!.name,
        idempotencyKey: `deposit:${depositId}:rev:${status}:${ts}`,
        session,
      });
    }
  });

  await recordActivityLog({
    messId,
    userId: String(req.user!._id),
    actorName: req.user!.name,
    module: 'Deposits',
    action: `Marked deposit ${deposit.receiptNumber} as ${status}`,
    recordId: depositId,
    previousValue: { status: prevStatus },
    newValue: { status },
    ipAddress: getClientIp(req),
  });

  const member = await MemberModel.findById(deposit.memberId).lean();
  if (member?.userId) {
    await createMessNotification({
      messId,
      targetUserId: String(member.userId),
      title: `Deposit ${status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Updated'}`,
      message: `Your deposit of ${deposit.amount} (${deposit.receiptNumber}) is now ${status}.`,
      notificationType: 'payment',
    });
  }
  if (member?.email && (status === 'approved' || status === 'rejected')) {
    void sendEmailNotification({
      to: member.email,
      subject: `[${req.mess!.name}] Deposit ${status.toUpperCase()} — ${deposit.receiptNumber}`,
      text: `Hello ${member.fullName},\n\nYour deposit of ${deposit.amount} (${deposit.receiptNumber}) has been ${status}.${note ? `\nNote: ${note}` : ''}\n\nThank you,\n${req.mess!.name}`,
    });
  }

  res.json({ ok: true, status });
}

router.patch(
  '/:depositId/approval',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(approvalSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { status, note } = req.body as z.infer<typeof approvalSchema>;
      await handleDepositApprovalChange(req, res, status, note);
    } catch {
      res.status(500).json({ error: 'Failed to update deposit status.' });
    }
  }
);

router.post(
  '/:depositId/approve',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 240) : undefined;
      await handleDepositApprovalChange(req, res, 'approved', note);
    } catch {
      res.status(500).json({ error: 'Failed to approve deposit.' });
    }
  }
);

router.post(
  '/:depositId/reject',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 240) : undefined;
      await handleDepositApprovalChange(req, res, 'rejected', note);
    } catch {
      res.status(500).json({ error: 'Failed to reject deposit.' });
    }
  }
);

router.delete(
  '/:depositId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { depositId } = req.params;
      if (!isValidObjectId(depositId)) {
        res.status(400).json({ error: 'Invalid deposit ID.' });
        return;
      }

      const deposit = await DepositModel.findOne({ _id: depositId, messId });
      if (!deposit) {
        res.status(404).json({ error: 'Deposit record not found.' });
        return;
      }
      if (await isMonthFinalized(messId, deposit.month)) {
        res.status(423).json({ error: `Month ${deposit.month} is finalized.` });
        return;
      }
      if (
        deposit.status === 'approved' &&
        req.messRole !== 'owner' &&
        req.messRole !== 'super_admin'
      ) {
        res.status(403).json({
          error: 'Approved deposits can only be deleted by the Mess Owner.',
        });
        return;
      }

      await withMongoTransaction(async (session) => {
        await DepositModel.deleteOne({ _id: deposit._id }, session ? { session } : undefined);
        if (deposit.status === 'approved') {
          const origEntry = await LedgerModel.findOne({
            messId,
            reference: deposit.receiptNumber,
            transactionType: 'deposit_received',
            isReversal: false,
          })
            .sort({ timestamp: -1 })
            .session(session || null)
            .lean();

          await postLedgerReversal({
            messId,
            originalTransactionId: origEntry?.transactionId,
            originalReference: deposit.receiptNumber,
            memberId: String(deposit.memberId),
            memberName: deposit.memberName,
            month: deposit.month,
            date: getTodayISO(),
            originalDebit: 0,
            originalCredit: deposit.amount,
            amount: deposit.amount,
            reason: `Deleted deposit ${deposit.receiptNumber} (${deposit.memberName})`,
            createdBy: String(req.user!._id),
            createdByName: req.user!.name,
            idempotencyKey: `deposit:${depositId}:deleted:${Date.now().toString(36)}`,
            session,
          });
        }
      });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Deposits',
        action: `Deleted deposit ${deposit.receiptNumber} (${deposit.memberName})`,
        recordId: depositId,
        previousValue: { amount: deposit.amount },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete deposit record.' });
    }
  }
);

export default router;

