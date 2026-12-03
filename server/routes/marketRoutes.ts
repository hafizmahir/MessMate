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
import { LedgerModel, MarketPurchaseModel, MemberModel } from '../models/index.ts';
import { recordActivityLog } from '../services/auditService.ts';
import { getTodayISO, round2, toPaisa, fromPaisa } from '../services/financialEngine.ts';
import {
  postLedgerReversal,
  recordMarketLedger,
  withMongoTransaction,
} from '../services/ledgerService.ts';

const router = Router({ mergeParams: true });

const marketSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  productName: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(60),
  quantity: z.number().positive().max(100000),
  unit: z.string().trim().min(1).max(24),
  unitPrice: z.number().min(0).max(10000000),
  purchasedByMemberId: z.string().trim(),
  paymentMethod: z.string().trim().min(1).max(40),
  receiptRef: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(300).optional(),
  status: z.enum(['approved', 'pending']).optional(),
});

const approvalSchema = z.object({
  status: z.enum(['approved', 'pending', 'rejected']),
});

router.get(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const filter: Record<string, unknown> = { messId };
      if (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)) {
        filter.month = req.query.month;
      }
      if (typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) {
        filter.purchaseDate = req.query.date;
      } else if (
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
        filter.purchaseDate = range;
      }
      if (typeof req.query.category === 'string' && req.query.category) {
        filter.category = req.query.category;
      }
      if (typeof req.query.memberId === 'string' && isValidObjectId(req.query.memberId)) {
        filter.purchasedBy = req.query.memberId;
      }
      if (
        req.query.status === 'approved' ||
        req.query.status === 'pending' ||
        req.query.status === 'rejected'
      ) {
        filter.status = req.query.status;
      }
      const items = await MarketPurchaseModel.find(filter).sort({ purchaseDate: -1 }).lean();
      res.json({
        marketPurchases: items.map((p) => ({
          id: String(p._id),
          messId,
          date: p.purchaseDate,
          month: p.month,
          productName: p.itemName,
          category: p.category,
          quantity: p.quantity,
          unit: p.unit,
          unitPrice: p.unitPrice,
          totalPrice: p.totalPrice,
          purchasedByMemberId: String(p.purchasedBy),
          purchasedByName: p.purchasedByName,
          paymentMethod: p.paymentMethod,
          receiptRef: p.receiptImage,
          notes: p.description,
          status: p.status,
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load market purchases.' });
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
      const targetDate =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : getTodayISO();
      const month =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : targetDate.slice(0, 7);

      const refDateObj = new Date(`${targetDate}T00:00:00.000Z`);
      const weekStartObj = new Date(refDateObj);
      weekStartObj.setUTCDate(refDateObj.getUTCDate() - 6);
      const weekStartISO = weekStartObj.toISOString().slice(0, 10);

      const purchases = await MarketPurchaseModel.find({
        messId,
        $or: [{ month }, { purchaseDate: { $gte: weekStartISO, $lte: targetDate } }],
      }).lean();

      let dailyPaisa = 0;
      let weeklyPaisa = 0;
      let monthlyPaisa = 0;
      let pendingCount = 0;
      const categoryTotals = new Map<string, number>();
      const memberTotals = new Map<string, { memberId: string; memberName: string; totalPaisa: number; count: number }>();

      for (const p of purchases) {
        if (p.month === month && p.status === 'pending') {
          pendingCount += 1;
        }
        if (p.status !== 'approved') continue;
        const pPaisa = toPaisa(p.totalPrice);
        if (p.purchaseDate === targetDate) dailyPaisa += pPaisa;
        if (p.purchaseDate >= weekStartISO && p.purchaseDate <= targetDate) weeklyPaisa += pPaisa;
        if (p.month === month) {
          monthlyPaisa += pPaisa;
          categoryTotals.set(p.category, (categoryTotals.get(p.category) || 0) + pPaisa);
          const mId = String(p.purchasedBy);
          const prev = memberTotals.get(mId) || {
            memberId: mId,
            memberName: p.purchasedByName,
            totalPaisa: 0,
            count: 0,
          };
          prev.totalPaisa += pPaisa;
          prev.count += 1;
          memberTotals.set(mId, prev);
        }
      }

      res.json({
        month,
        date: targetDate,
        dailyTotal: fromPaisa(dailyPaisa),
        weeklyTotal: fromPaisa(weeklyPaisa),
        monthlyTotal: fromPaisa(monthlyPaisa),
        pendingCount,
        categorySummary: Array.from(categoryTotals.entries()).map(([category, paisa]) => ({
          category,
          total: fromPaisa(paisa),
        })),
        memberSummary: Array.from(memberTotals.values()).map((m) => ({
          memberId: m.memberId,
          memberName: m.memberName,
          total: fromPaisa(m.totalPaisa),
          purchaseCount: m.count,
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to summarize market purchases.' });
    }
  }
);

router.post(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(marketSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const body = req.body as z.infer<typeof marketSchema>;
      const month = body.date.slice(0, 7);

      if (await isMonthFinalized(messId, month)) {
        res.status(423).json({ error: `Month ${month} is finalized and locked.` });
        return;
      }
      if (!isValidObjectId(body.purchasedByMemberId)) {
        res.status(400).json({ error: 'Invalid purchaser member ID.' });
        return;
      }

      const buyer = await MemberModel.findOne({ _id: body.purchasedByMemberId, messId });
      if (!buyer) {
        res.status(404).json({ error: 'Purchasing member not found.' });
        return;
      }

      const totalPrice = round2(body.quantity * body.unitPrice);
      const isOwner = req.messRole === 'owner' || req.messRole === 'super_admin';
      const status = isOwner ? body.status || 'approved' : 'pending';

      const created = await withMongoTransaction(async (session) => {
        const docs = await MarketPurchaseModel.create(
          [
            {
              messId,
              purchaseDate: body.date,
              month,
              itemName: body.productName,
              category: body.category,
              quantity: body.quantity,
              unit: body.unit,
              unitPrice: body.unitPrice,
              totalPrice,
              purchasedBy: buyer._id,
              purchasedByName: buyer.fullName,
              paymentMethod: body.paymentMethod,
              receiptImage: body.receiptRef || undefined,
              description: body.notes || undefined,
              status,
              ...(status === 'approved' ? { approvedBy: req.user!._id } : {}),
              createdBy: req.user!._id,
            },
          ],
          session ? { session } : undefined
        );
        const doc = docs[0];

        if (status === 'approved') {
          await recordMarketLedger({
            messId,
            purchaseId: String(doc._id),
            memberId: String(buyer._id),
            memberName: buyer.fullName,
            itemName: body.productName,
            amount: totalPrice,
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
        module: 'Market',
        action: `Added market purchase (${status}): ${created.itemName}`,
        recordId: String(created._id),
        details: `${created.quantity} ${created.unit} · ${totalPrice}`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ id: String(created._id), totalPrice, status });
    } catch {
      res.status(500).json({ error: 'Failed to save market purchase.' });
    }
  }
);

router.patch(
  '/:purchaseId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(marketSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { purchaseId } = req.params;
      if (!isValidObjectId(purchaseId)) {
        res.status(400).json({ error: 'Invalid purchase ID.' });
        return;
      }

      const purchase = await MarketPurchaseModel.findOne({ _id: purchaseId, messId });
      if (!purchase) {
        res.status(404).json({ error: 'Market purchase not found.' });
        return;
      }
      if (
        purchase.status === 'approved' &&
        req.messRole !== 'owner' &&
        req.messRole !== 'super_admin'
      ) {
        res.status(403).json({
          error: 'Approved market purchases can only be modified by the Mess Owner.',
        });
        return;
      }

      const body = req.body as z.infer<typeof marketSchema>;
      const newMonth = body.date.slice(0, 7);
      if ((await isMonthFinalized(messId, purchase.month)) || (await isMonthFinalized(messId, newMonth))) {
        res.status(423).json({ error: 'Cannot edit market purchases in a finalized month.' });
        return;
      }

      if (!isValidObjectId(body.purchasedByMemberId)) {
        res.status(400).json({ error: 'Invalid purchaser member ID.' });
        return;
      }
      const buyer = await MemberModel.findOne({ _id: body.purchasedByMemberId, messId });
      if (!buyer) {
        res.status(404).json({ error: 'Purchasing member not found.' });
        return;
      }

      const prevSnapshot = {
        totalPrice: purchase.totalPrice,
        purchaseDate: purchase.purchaseDate,
        month: purchase.month,
        memberId: String(purchase.purchasedBy),
        memberName: purchase.purchasedByName,
      };
      const totalPrice = round2(body.quantity * body.unitPrice);

      purchase.purchaseDate = body.date;
      purchase.month = newMonth;
      purchase.itemName = body.productName;
      purchase.category = body.category;
      purchase.quantity = body.quantity;
      purchase.unit = body.unit;
      purchase.unitPrice = body.unitPrice;
      purchase.totalPrice = totalPrice;
      purchase.purchasedBy = buyer._id;
      purchase.purchasedByName = buyer.fullName;
      purchase.paymentMethod = body.paymentMethod;
      if (body.receiptRef !== undefined) purchase.receiptImage = body.receiptRef || undefined;
      if (body.notes !== undefined) purchase.description = body.notes || undefined;

      const needsLedgerUpdate =
        purchase.status === 'approved' &&
        (toPaisa(prevSnapshot.totalPrice) !== toPaisa(totalPrice) ||
          prevSnapshot.memberId !== String(buyer._id) ||
          prevSnapshot.purchaseDate !== body.date);

      await withMongoTransaction(async (session) => {
        await purchase.save({ session });
        if (needsLedgerUpdate) {
          const ts = Date.now().toString(36);
          const mktRef = `MKT-${purchaseId.slice(-6).toUpperCase()}`;
          const origEntry = await LedgerModel.findOne({
            messId,
            reference: mktRef,
            transactionType: 'market_purchase_paid',
            isReversal: false,
          })
            .sort({ timestamp: -1 })
            .session(session || null)
            .lean();

          await postLedgerReversal({
            messId,
            originalTransactionId: origEntry?.transactionId,
            originalReference: mktRef,
            memberId: prevSnapshot.memberId,
            memberName: prevSnapshot.memberName,
            month: prevSnapshot.month,
            date: prevSnapshot.purchaseDate,
            originalDebit: prevSnapshot.totalPrice,
            originalCredit: 0,
            amount: prevSnapshot.totalPrice,
            reason: `Market purchase ${purchase.itemName} updated: reversing previous cost (${prevSnapshot.totalPrice})`,
            createdBy: String(req.user!._id),
            createdByName: req.user!.name,
            idempotencyKey: `market:${purchaseId}:rev:${ts}`,
            session,
          });

          await recordMarketLedger({
            messId,
            purchaseId,
            memberId: String(buyer._id),
            memberName: buyer.fullName,
            itemName: purchase.itemName,
            amount: totalPrice,
            date: purchase.purchaseDate,
            month: purchase.month,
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
        module: 'Market',
        action: `Updated market purchase: ${purchase.itemName}`,
        recordId: purchaseId,
        previousValue: { totalPrice: prevSnapshot.totalPrice },
        newValue: { totalPrice },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, totalPrice });
    } catch {
      res.status(500).json({ error: 'Failed to update market purchase.' });
    }
  }
);

router.patch(
  '/:purchaseId/approval',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(approvalSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { purchaseId } = req.params;
      if (!isValidObjectId(purchaseId)) {
        res.status(400).json({ error: 'Invalid purchase ID.' });
        return;
      }

      const purchase = await MarketPurchaseModel.findOne({ _id: purchaseId, messId });
      if (!purchase) {
        res.status(404).json({ error: 'Market purchase not found.' });
        return;
      }
      if (await isMonthFinalized(messId, purchase.month)) {
        res.status(423).json({ error: `Month ${purchase.month} is finalized.` });
        return;
      }

      const { status } = req.body as z.infer<typeof approvalSchema>;
      const prevStatus = purchase.status;
      if (prevStatus === status) {
        res.json({ ok: true });
        return;
      }

      purchase.status = status;
      purchase.approvedBy = req.user!._id;

      await withMongoTransaction(async (session) => {
        await purchase.save({ session });
        const ts = Date.now().toString(36);
        if (prevStatus !== 'approved' && status === 'approved') {
          await recordMarketLedger({
            messId,
            purchaseId,
            memberId: String(purchase.purchasedBy),
            memberName: purchase.purchasedByName,
            itemName: purchase.itemName,
            amount: purchase.totalPrice,
            date: purchase.purchaseDate,
            month: purchase.month,
            createdBy: String(req.user!._id),
            createdByName: req.user!.name,
            cycleSuffix: ts,
            session,
          });
        } else if (prevStatus === 'approved' && status !== 'approved') {
          const mktRef = `MKT-${purchaseId.slice(-6).toUpperCase()}`;
          const origEntry = await LedgerModel.findOne({
            messId,
            reference: mktRef,
            transactionType: 'market_purchase_paid',
            isReversal: false,
          })
            .sort({ timestamp: -1 })
            .session(session || null)
            .lean();

          await postLedgerReversal({
            messId,
            originalTransactionId: origEntry?.transactionId,
            originalReference: mktRef,
            memberId: String(purchase.purchasedBy),
            memberName: purchase.purchasedByName,
            month: purchase.month,
            date: purchase.purchaseDate,
            originalDebit: purchase.totalPrice,
            originalCredit: 0,
            amount: purchase.totalPrice,
            reason: `Market purchase ${purchase.itemName} marked ${status}`,
            createdBy: String(req.user!._id),
            createdByName: req.user!.name,
            idempotencyKey: `market:${purchaseId}:rev:${status}:${ts}`,
            session,
          });
        }
      });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Market',
        action: `Marked market purchase ${status}: ${purchase.itemName}`,
        recordId: purchaseId,
        previousValue: { status: prevStatus },
        newValue: { status },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update approval status.' });
    }
  }
);

router.delete(
  '/:purchaseId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { purchaseId } = req.params;
      if (!isValidObjectId(purchaseId)) {
        res.status(400).json({ error: 'Invalid purchase ID.' });
        return;
      }

      const purchase = await MarketPurchaseModel.findOne({ _id: purchaseId, messId });
      if (!purchase) {
        res.status(404).json({ error: 'Market purchase not found.' });
        return;
      }
      if (await isMonthFinalized(messId, purchase.month)) {
        res.status(423).json({ error: `Month ${purchase.month} is finalized.` });
        return;
      }
      if (
        purchase.status === 'approved' &&
        req.messRole !== 'owner' &&
        req.messRole !== 'super_admin'
      ) {
        res.status(403).json({
          error: 'Approved market purchases can only be deleted by the Mess Owner.',
        });
        return;
      }

      await withMongoTransaction(async (session) => {
        await MarketPurchaseModel.deleteOne({ _id: purchase._id }, session ? { session } : undefined);
        if (purchase.status === 'approved') {
          const mktRef = `MKT-${purchaseId.slice(-6).toUpperCase()}`;
          const origEntry = await LedgerModel.findOne({
            messId,
            reference: mktRef,
            transactionType: 'market_purchase_paid',
            isReversal: false,
          })
            .sort({ timestamp: -1 })
            .session(session || null)
            .lean();

          await postLedgerReversal({
            messId,
            originalTransactionId: origEntry?.transactionId,
            originalReference: mktRef,
            memberId: String(purchase.purchasedBy),
            memberName: purchase.purchasedByName,
            month: purchase.month,
            date: getTodayISO(),
            originalDebit: purchase.totalPrice,
            originalCredit: 0,
            amount: purchase.totalPrice,
            reason: `Deleted market purchase: ${purchase.itemName}`,
            createdBy: String(req.user!._id),
            createdByName: req.user!.name,
            idempotencyKey: `market:${purchaseId}:deleted:${Date.now().toString(36)}`,
            session,
          });
        }
      });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Market',
        action: `Deleted market purchase: ${purchase.itemName}`,
        recordId: purchaseId,
        previousValue: { totalPrice: purchase.totalPrice },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete market purchase.' });
    }
  }
);

export default router;
