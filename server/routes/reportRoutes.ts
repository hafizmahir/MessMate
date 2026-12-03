import { Router, type Response } from 'express';
import {
  requireAuth,
  requireDb,
  requireMessMembership,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import {
  DepositModel,
  ExpenseModel,
  MarketDutyModel,
  MarketPurchaseModel,
  MealModel,
  NoticeModel,
} from '../models/index.ts';
import { calculateMonthlyAccounts, round2 } from '../services/financialEngine.ts';

const router = Router({ mergeParams: true });

function resolveMonthParam(raw: unknown): string {
  return typeof raw === 'string' && /^\d{4}-\d{2}$/.test(raw)
    ? raw
    : new Date().toISOString().slice(0, 7);
}

router.get(
  '/dashboard',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const month = resolveMonthParam(req.query.month);
      const isPrivilege =
        req.messRole === 'owner' ||
        req.messRole === 'manager' ||
        req.messRole === 'super_admin';

      const [
        summary,
        pendingMarket,
        pendingDeposits,
        pendingExpenses,
        activeNoticesCount,
        pendingDutiesCount,
      ] = await Promise.all([
        calculateMonthlyAccounts(messId, month),
        MarketPurchaseModel.countDocuments({ messId, month, status: 'pending' }),
        DepositModel.countDocuments({ messId, month, status: 'pending' }),
        ExpenseModel.countDocuments({ messId, month, status: 'pending' }),
        NoticeModel.countDocuments({ messId, status: 'active' }),
        MarketDutyModel.countDocuments({ messId, month, status: 'pending' }),
      ]);

      const scopedSummary = isPrivilege
        ? summary
        : {
            ...summary,
            memberSummaries: req.memberId
              ? summary.memberSummaries.filter((m) => m.memberId === req.memberId)
              : [],
          };

      res.json({
        summary: scopedSummary,
        pendingApprovals: {
          market: pendingMarket,
          deposits: pendingDeposits,
          expenses: pendingExpenses,
        },
        activeNoticesCount,
        pendingDutiesCount,
      });
    } catch {
      res.status(500).json({ error: 'Failed to generate dashboard report.' });
    }
  }
);

router.get(
  '/financial',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const month = resolveMonthParam(req.query.month);
      const isPrivilege =
        req.messRole === 'owner' ||
        req.messRole === 'manager' ||
        req.messRole === 'super_admin';

      const summary = await calculateMonthlyAccounts(messId, month);
      const scopedSummary = isPrivilege
        ? summary
        : {
            ...summary,
            memberSummaries: req.memberId
              ? summary.memberSummaries.filter((m) => m.memberId === req.memberId)
              : [],
          };

      res.json({
        summary: scopedSummary,
        cashflow: {
          openingCashBalance: summary.openingCashBalance,
          totalDepositsReceived: summary.totalDeposits,
          totalMarketCost: summary.totalMarketCost,
          totalSharedExpenses: summary.approvedSharedExpenses,
          totalIndividualExpenses: summary.approvedIndividualExpenses,
          totalPaidOut: summary.totalApprovedExpensesAll,
          closingCashBalance: summary.closingCashBalance,
          isFinalized: summary.isFinalized,
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to generate financial report.' });
    }
  }
);

router.get(
  '/meals',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const dateParam =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : undefined;
      const month = dateParam ? dateParam.slice(0, 7) : resolveMonthParam(req.query.month);
      const isPrivilege =
        req.messRole === 'owner' ||
        req.messRole === 'manager' ||
        req.messRole === 'super_admin';

      const filter: Record<string, unknown> = { messId, month };
      if (dateParam) filter.date = dateParam;
      if (!isPrivilege) {
        if (!req.memberId) {
          res.json({ month, date: dateParam, totalMeals: 0, entries: [], memberBreakdown: [] });
          return;
        }
        filter.memberId = req.memberId;
      }

      const entries = await MealModel.find(filter).sort({ date: -1, memberName: 1 }).lean();
      const countable = entries.filter((e) => e.status !== 'pending');
      const totalMeals = round2(countable.reduce((acc, e) => acc + (Number(e.totalMeals) || 0), 0));

      const byMember = new Map<
        string,
        {
          memberId: string;
          memberName: string;
          breakfast: number;
          lunch: number;
          dinner: number;
          guestMeal: number;
          totalMeals: number;
        }
      >();
      for (const e of countable) {
        const key = String(e.memberId);
        const cur = byMember.get(key) || {
          memberId: key,
          memberName: e.memberName,
          breakfast: 0,
          lunch: 0,
          dinner: 0,
          guestMeal: 0,
          totalMeals: 0,
        };
        cur.breakfast = round2(cur.breakfast + (Number(e.breakfast) || 0));
        cur.lunch = round2(cur.lunch + (Number(e.lunch) || 0));
        cur.dinner = round2(cur.dinner + (Number(e.dinner) || 0));
        cur.guestMeal = round2(cur.guestMeal + (Number(e.guestMeal) || 0));
        cur.totalMeals = round2(cur.totalMeals + (Number(e.totalMeals) || 0));
        byMember.set(key, cur);
      }

      res.json({
        month,
        date: dateParam,
        totalMeals,
        entries: entries.map((e) => ({
          id: String(e._id),
          date: e.date,
          month: e.month,
          memberId: String(e.memberId),
          memberName: e.memberName,
          breakfast: e.breakfast,
          lunch: e.lunch,
          dinner: e.dinner,
          guest: e.guestMeal,
          totalMeals: e.totalMeals,
          status: e.status,
          isLocked: e.status === 'locked',
        })),
        memberBreakdown: Array.from(byMember.values()),
      });
    } catch {
      res.status(500).json({ error: 'Failed to generate meal report.' });
    }
  }
);

router.get(
  '/market',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const month = resolveMonthParam(req.query.month);
      const filter: Record<string, unknown> = { messId, month };

      if (typeof req.query.category === 'string' && req.query.category.trim()) {
        filter.category = req.query.category.trim();
      }
      if (
        typeof req.query.dateFrom === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(req.query.dateFrom)
      ) {
        filter.purchaseDate = {
          ...(typeof filter.purchaseDate === 'object' ? (filter.purchaseDate as object) : {}),
          $gte: req.query.dateFrom,
        };
      }
      if (typeof req.query.dateTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.dateTo)) {
        filter.purchaseDate = {
          ...(typeof filter.purchaseDate === 'object' ? (filter.purchaseDate as object) : {}),
          $lte: req.query.dateTo,
        };
      }

      const purchases = await MarketPurchaseModel.find(filter)
        .sort({ purchaseDate: -1, createdAt: -1 })
        .lean();

      const approved = purchases.filter((p) => p.status === 'approved');
      const pending = purchases.filter((p) => p.status === 'pending');

      const byCategoryMap = new Map<string, number>();
      const byBuyerMap = new Map<string, { memberId: string; memberName: string; total: number }>();

      for (const p of approved) {
        byCategoryMap.set(
          p.category,
          round2((byCategoryMap.get(p.category) || 0) + (Number(p.totalPrice) || 0))
        );
        const buyerKey = String(p.purchasedBy);
        const cur = byBuyerMap.get(buyerKey) || {
          memberId: buyerKey,
          memberName: p.purchasedByName,
          total: 0,
        };
        cur.total = round2(cur.total + (Number(p.totalPrice) || 0));
        byBuyerMap.set(buyerKey, cur);
      }

      res.json({
        month,
        approvedAmount: round2(approved.reduce((a, b) => a + (Number(b.totalPrice) || 0), 0)),
        pendingAmount: round2(pending.reduce((a, b) => a + (Number(b.totalPrice) || 0), 0)),
        byCategory: Array.from(byCategoryMap.entries()).map(([category, total]) => ({
          category,
          total,
        })),
        byBuyer: Array.from(byBuyerMap.values()),
        purchases: purchases.map((p) => ({
          id: String(p._id),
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
          status: p.status,
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to generate market report.' });
    }
  }
);

router.get(
  '/deposits',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const month = resolveMonthParam(req.query.month);
      const isPrivilege =
        req.messRole === 'owner' ||
        req.messRole === 'manager' ||
        req.messRole === 'super_admin';

      const filter: Record<string, unknown> = { messId, month };
      if (!isPrivilege) {
        if (!req.memberId) {
          res.json({ month, totalApproved: 0, totalPending: 0, byMethod: [], deposits: [] });
          return;
        }
        filter.memberId = req.memberId;
      }

      const deposits = await DepositModel.find(filter)
        .sort({ depositDate: -1, createdAt: -1 })
        .lean();

      const approved = deposits.filter((d) => d.status === 'approved');
      const pending = deposits.filter((d) => d.status === 'pending');

      const byMethodMap = new Map<string, number>();
      for (const d of approved) {
        byMethodMap.set(
          d.paymentMethod,
          round2((byMethodMap.get(d.paymentMethod) || 0) + (Number(d.amount) || 0))
        );
      }

      res.json({
        month,
        totalApproved: round2(approved.reduce((a, b) => a + (Number(b.amount) || 0), 0)),
        totalPending: round2(pending.reduce((a, b) => a + (Number(b.amount) || 0), 0)),
        byMethod: Array.from(byMethodMap.entries()).map(([method, total]) => ({
          method,
          total,
        })),
        deposits: deposits.map((d) => ({
          id: String(d._id),
          date: d.depositDate,
          month: d.month,
          memberId: String(d.memberId),
          memberName: d.memberName,
          amount: d.amount,
          paymentMethod: d.paymentMethod,
          receiptNumber: d.receiptNumber,
          transactionRef: d.transactionReference,
          receivedBy: d.receivedBy,
          status: d.status,
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to generate deposits report.' });
    }
  }
);

router.get(
  '/expenses',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const month = resolveMonthParam(req.query.month);
      const isPrivilege =
        req.messRole === 'owner' ||
        req.messRole === 'manager' ||
        req.messRole === 'super_admin';

      const filter: Record<string, unknown> = { messId, month };
      if (typeof req.query.category === 'string' && req.query.category.trim()) {
        filter.category = req.query.category.trim();
      }
      if (!isPrivilege) {
        filter.$or = [
          { allocationType: { $ne: 'individual' } },
          ...(req.memberId ? [{ targetMemberId: req.memberId }] : []),
        ];
      }

      const expenses = await ExpenseModel.find(filter)
        .sort({ expenseDate: -1, createdAt: -1 })
        .lean();

      const approved = expenses.filter((e) => e.status === 'approved');
      const pending = expenses.filter((e) => e.status === 'pending');

      const byCategoryMap = new Map<string, number>();
      for (const e of approved) {
        byCategoryMap.set(
          e.category,
          round2((byCategoryMap.get(e.category) || 0) + (Number(e.amount) || 0))
        );
      }

      res.json({
        month,
        totalApprovedShared: round2(
          approved
            .filter((e) => (e.allocationType || 'shared') === 'shared')
            .reduce((a, b) => a + (Number(b.amount) || 0), 0)
        ),
        totalApprovedIndividual: round2(
          approved
            .filter((e) => e.allocationType === 'individual')
            .reduce((a, b) => a + (Number(b.amount) || 0), 0)
        ),
        totalPending: round2(pending.reduce((a, b) => a + (Number(b.amount) || 0), 0)),
        byCategory: Array.from(byCategoryMap.entries()).map(([category, total]) => ({
          category,
          total,
        })),
        expenses: expenses.map((e) => ({
          id: String(e._id),
          date: e.expenseDate,
          month: e.month,
          category: e.category,
          amount: e.amount,
          paidByMemberId: String(e.paidBy),
          paidByName: e.paidByName,
          description: e.description,
          allocationType: e.allocationType,
          sharedRuleOverride: e.sharedRuleOverride,
          targetMemberId: e.targetMemberId ? String(e.targetMemberId) : undefined,
          approvalStatus: e.status,
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to generate expenses report.' });
    }
  }
);

router.get(
  '/members',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const month = resolveMonthParam(req.query.month);
      const isPrivilege =
        req.messRole === 'owner' ||
        req.messRole === 'manager' ||
        req.messRole === 'super_admin';

      const summary = await calculateMonthlyAccounts(messId, month);
      const scopedMembers = isPrivilege
        ? summary.memberSummaries
        : req.memberId
        ? summary.memberSummaries.filter((m) => m.memberId === req.memberId)
        : [];

      res.json({
        month,
        mealRate: summary.currentMealRate,
        totalBilledAmount: isPrivilege
          ? summary.totalBilledAmount
          : scopedMembers[0]?.totalBill || 0,
        totalDeposits: isPrivilege ? summary.totalDeposits : scopedMembers[0]?.totalDeposits || 0,
        totalDue: isPrivilege ? summary.totalDue : scopedMembers[0]?.dueAmount || 0,
        totalCredit: isPrivilege ? summary.totalCredit : scopedMembers[0]?.creditBalance || 0,
        members: scopedMembers,
      });
    } catch {
      res.status(500).json({ error: 'Failed to generate member accounts report.' });
    }
  }
);

export default router;
