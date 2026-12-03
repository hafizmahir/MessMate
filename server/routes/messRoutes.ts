import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Router, type Response } from 'express';
import { Types } from 'mongoose';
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
  ActivityLogModel,
  DepositModel,
  ExpenseModel,
  LedgerModel,
  MarketDutyModel,
  MarketPurchaseModel,
  MealModel,
  MemberModel,
  MessModel,
  MonthlyAccountModel,
  NoticeModel,
  NotificationModel,
  UserModel,
} from '../models/index.ts';
import { recordActivityLog } from '../services/auditService.ts';
import { calculateMonthlyAccounts, getTodayISO } from '../services/financialEngine.ts';

const router = Router();

const createMessSchema = z.object({
  name: z.string().trim().min(2).max(100),
  address: z.string().trim().max(240).optional().default(''),
  contact: z.string().trim().max(60).optional().default(''),
  currency: z.enum(['BDT', 'USD', 'INR']).optional().default('BDT'),
  sharedExpenseAllocationRule: z
    .enum(['equal', 'by_meal_count', 'custom'])
    .optional()
    .default('equal'),
  defaultFixedCharge: z.number().min(0).max(500000).optional().default(0),
  openingCashBalance: z.number().min(-10000000).max(10000000).optional().default(0),
  phone: z.string().trim().max(32).optional().default(''),
  displayName: z.string().trim().min(2).max(80).optional(),
});

const joinMessSchema = z.object({
  codeOrId: z.string().trim().min(4).max(100),
  displayName: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().max(32).optional().default(''),
});

const updateSettingsSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  address: z.string().trim().max(240).optional(),
  contact: z.string().trim().max(60).optional(),
  currency: z.enum(['BDT', 'USD', 'INR']).optional(),
  sharedExpenseAllocationRule: z.enum(['equal', 'by_meal_count', 'custom']).optional(),
  defaultFixedCharge: z.number().min(0).max(500000).optional(),
  openingCashBalance: z.number().min(-10000000).max(10000000).optional(),
  allowDecimalMeals: z.boolean().optional(),
  maxMealsPerTypePerDay: z.number().min(1).max(50).optional(),
});

const changeRoleSchema = z.object({
  role: z.enum(['manager', 'member']),
});

const linkMemberSchema = z.object({
  memberId: z.string().trim(),
});

const createWorkspaceUserSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  phone: z.string().trim().max(32).optional().default(''),
  role: z.enum(['manager', 'member']).optional().default('member'),
  createMemberRecord: z.boolean().optional().default(true),
});

function generateMessCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `MM-${suffix}`;
}

router.get('/', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const messIds = user.messMemberships.map((m) => m.messId);
    const messes = await MessModel.find({
      $or: [{ _id: { $in: messIds } }, { ownerId: user._id }],
    }).lean();

    const list = messes.map((mess) => {
      const membership = user.messMemberships.find((m) => String(m.messId) === String(mess._id));
      const isOwner = String(mess.ownerId) === String(user._id);
      return {
        id: String(mess._id),
        name: mess.name,
        address: mess.address || '',
        contact: mess.contact || '',
        messCode: mess.messCode,
        ownerId: String(mess.ownerId),
        currency: mess.settings?.financialSettings?.currency || 'BDT',
        expenseAllocationRule:
          mess.settings?.financialSettings?.sharedExpenseAllocationRule || 'equal',
        defaultFixedCharge: mess.settings?.financialSettings?.defaultFixedCharge || 0,
        openingCashBalance: mess.settings?.financialSettings?.openingCashBalance || 0,
        role: isOwner ? 'owner' : membership?.role || 'member',
        memberId: membership?.memberId ? String(membership.memberId) : undefined,
      };
    });

    res.json({ messes: list });
  } catch {
    res.status(500).json({ error: 'Failed to load Mess workspaces.' });
  }
});

router.get('/current', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const targetMessId =
      (typeof req.query.messId === 'string' && isValidObjectId(req.query.messId)
        ? req.query.messId
        : undefined) ||
      (user.activeMessId ? String(user.activeMessId) : undefined) ||
      (user.messMemberships[0]?.messId ? String(user.messMemberships[0].messId) : undefined);

    if (!targetMessId) {
      res.status(404).json({ error: 'No active Mess workspace found for this user.' });
      return;
    }

    const mess = await MessModel.findById(targetMessId).lean();
    if (!mess) {
      res.status(404).json({ error: 'Mess workspace not found.' });
      return;
    }

    const membership = user.messMemberships.find(
      (m) => String(m.messId) === String(mess._id)
    );
    const isOwner = String(mess.ownerId) === String(user._id);
    if (!isOwner && !membership && user.role !== 'super_admin') {
      res.status(403).json({ error: 'Access denied for this Mess workspace.' });
      return;
    }

    res.json({
      mess: {
        id: String(mess._id),
        name: mess.name,
        address: mess.address || '',
        contact: mess.contact || '',
        messCode: mess.messCode,
        ownerId: String(mess.ownerId),
        status: mess.status,
        currency: mess.settings?.financialSettings?.currency || 'BDT',
        expenseAllocationRule:
          mess.settings?.financialSettings?.sharedExpenseAllocationRule || 'equal',
        defaultFixedCharge: mess.settings?.financialSettings?.defaultFixedCharge || 0,
        openingCashBalance: mess.settings?.financialSettings?.openingCashBalance || 0,
        mealSettings: mess.settings?.mealSettings || {
          allowDecimalMeals: true,
          maxMealsPerTypePerDay: 20,
        },
        role: user.role === 'super_admin' ? 'super_admin' : isOwner ? 'owner' : membership?.role || 'member',
        memberId: membership?.memberId ? String(membership.memberId) : undefined,
      },
    });
  } catch {
    res.status(500).json({ error: 'Failed to load current Mess workspace.' });
  }
});

router.post(
  '/',
  requireDb,
  requireAuth,
  validateSchema(createMessSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const user = req.user!;
      const body = req.body as z.infer<typeof createMessSchema>;
      const ownerName = body.displayName || user.name || 'Mess Owner';

      let messCode = generateMessCode();
      for (let attempt = 0; attempt < 5; attempt++) {
        const exists = await MessModel.findOne({ messCode }).lean();
        if (!exists) break;
        messCode = generateMessCode();
      }

      const mess = await MessModel.create({
        name: body.name,
        address: body.address,
        contact: body.contact || body.phone,
        ownerId: user._id,
        messCode,
        settings: {
          financialSettings: {
            currency: body.currency,
            sharedExpenseAllocationRule: body.sharedExpenseAllocationRule,
            defaultFixedCharge: body.defaultFixedCharge,
            openingCashBalance: body.openingCashBalance,
          },
          mealSettings: {
            allowDecimalMeals: true,
            maxMealsPerTypePerDay: 20,
          },
        },
        status: 'active',
      });

      const ownerMember = await MemberModel.create({
        messId: mess._id,
        userId: user._id,
        fullName: ownerName,
        memberCode: 'MM-1001',
        phone: body.phone || user.phone || '+880 1700-000000',
        email: user.email,
        address: body.address,
        joiningDate: getTodayISO(),
        status: 'active',
        role: 'owner',
        openingBalance: 0,
        monthlyFixedCharge: body.defaultFixedCharge,
        otherIndividualCharges: 0,
        photoUrl: user.profileImage || '/src/assets/images/avatar_member_one_1796098528427.jpg',
        createdBy: user._id,
      });

      user.messMemberships.push({
        messId: mess._id,
        memberId: ownerMember._id,
        role: 'owner',
        joinedAt: new Date(),
      });
      user.activeMessId = mess._id;
      if (user.role === 'member') {
        user.role = 'owner';
      }
      if (body.phone && !user.phone) {
        user.phone = body.phone;
      }
      await user.save();

      await recordActivityLog({
        messId: String(mess._id),
        userId: String(user._id),
        actorName: ownerName,
        module: 'Settings',
        action: 'Created mess workspace',
        recordId: String(mess._id),
        details: `${mess.name} (${mess.messCode})`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        messId: String(mess._id),
        messCode: mess.messCode,
        memberId: String(ownerMember._id),
      });
    } catch {
      res.status(500).json({ error: 'Failed to create Mess workspace.' });
    }
  }
);

router.post(
  '/join',
  requireDb,
  requireAuth,
  validateSchema(joinMessSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const user = req.user!;
      const body = req.body as z.infer<typeof joinMessSchema>;
      const raw = body.codeOrId.trim();

      const upperCode = raw.toUpperCase();
      const mess = isValidObjectId(raw)
        ? await MessModel.findById(raw)
        : await MessModel.findOne({ messCode: upperCode });

      if (!mess) {
        res.status(404).json({
          error: 'Mess not found. Please verify the Mess Code or Mess ID shared by your manager.',
        });
        return;
      }

      const existingMembership = user.messMemberships.find(
        (m) => String(m.messId) === String(mess._id)
      );
      if (existingMembership) {
        user.activeMessId = mess._id;
        await user.save();
        res.json({
          messId: String(mess._id),
          memberId: existingMembership.memberId ? String(existingMembership.memberId) : undefined,
        });
        return;
      }

      const displayName = body.displayName || user.name || 'Mess Member';
      const memberCount = await MemberModel.countDocuments({ messId: mess._id });
      const memberCode = `MM-${1001 + memberCount + Math.floor(Math.random() * 90)}`;

      const member = await MemberModel.create({
        messId: mess._id,
        userId: user._id,
        fullName: displayName,
        memberCode,
        phone: body.phone || user.phone || 'Not provided',
        email: user.email,
        joiningDate: getTodayISO(),
        status: 'active',
        role: 'member',
        openingBalance: 0,
        monthlyFixedCharge: mess.settings?.financialSettings?.defaultFixedCharge || 0,
        otherIndividualCharges: 0,
        photoUrl: user.profileImage || '/src/assets/images/avatar_member_two_1796098529206.jpg',
        createdBy: user._id,
      });

      user.messMemberships.push({
        messId: mess._id,
        memberId: member._id,
        role: 'member',
        joinedAt: new Date(),
      });
      user.activeMessId = mess._id;
      if (body.phone && !user.phone) {
        user.phone = body.phone;
      }
      await user.save();

      await recordActivityLog({
        messId: String(mess._id),
        userId: String(user._id),
        actorName: displayName,
        module: 'Members',
        action: 'Joined mess workspace',
        recordId: String(member._id),
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        messId: String(mess._id),
        memberId: String(member._id),
      });
    } catch {
      res.status(500).json({ error: 'Unable to join Mess workspace.' });
    }
  }
);

router.get(
  '/:messId/workspace',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mess = req.mess!;
      const messId = String(mess._id);
      const role = req.messRole!;
      const isPrivilege = role === 'owner' || role === 'super_admin';
      const monthParam =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : getTodayISO().slice(0, 7);

      const [
        members,
        meals,
        marketPurchases,
        deposits,
        expenses,
        notices,
        marketDuties,
        monthlyAccounts,
        activityLogs,
        notifications,
        usersInMess,
        financialSummary,
      ] = await Promise.all([
        MemberModel.find({ messId }).sort({ memberCode: 1 }).lean(),
        MealModel.find({ messId }).sort({ date: -1 }).lean(),
        MarketPurchaseModel.find({ messId }).sort({ purchaseDate: -1 }).lean(),
        isPrivilege
          ? DepositModel.find({ messId }).sort({ depositDate: -1 }).lean()
          : DepositModel.find({ messId, memberId: req.memberId }).sort({ depositDate: -1 }).lean(),
        ExpenseModel.find({ messId }).sort({ expenseDate: -1 }).lean(),
        NoticeModel.find({ messId }).sort({ createdAt: -1 }).lean(),
        MarketDutyModel.find({ messId }).sort({ dutyDate: 1 }).lean(),
        MonthlyAccountModel.find({ messId }).sort({ monthKey: -1 }).lean(),
        isPrivilege
          ? ActivityLogModel.find({ messId }).sort({ timestamp: -1 }).limit(150).lean()
          : Promise.resolve([]),
        NotificationModel.find({ messId, userId: req.user!._id })
          .sort({ createdAt: -1 })
          .limit(30)
          .lean(),
        isPrivilege
          ? UserModel.find({ 'messMemberships.messId': new Types.ObjectId(messId) })
              .select('name email phone profileImage accountStatus messMemberships')
              .lean()
          : Promise.resolve([]),
        calculateMonthlyAccounts(messId, monthParam),
      ]);

      // Redact other members' private PII when a regular member views workspace
      const safeMembers = members.map((m) => {
        const isSelf = req.memberId && String(m._id) === req.memberId;
        if (isPrivilege || isSelf) {
          return {
            id: String(m._id),
            messId: String(m.messId),
            userId: m.userId ? String(m.userId) : undefined,
            memberCode: m.memberCode,
            fullName: m.fullName,
            status: m.status,
            role: m.role,
            joiningDate: m.joiningDate,
            leavingDate: m.leavingDate,
            monthlyFixedCharge: m.monthlyFixedCharge,
            previousBalance: m.openingBalance,
            otherIndividualCharges: m.otherIndividualCharges,
            photoUrl: m.photoUrl,
            phone: m.phone,
            email: m.email,
            address: m.address,
            emergencyContact: m.emergencyContact,
            notes: m.notes,
          };
        }
        return {
          id: String(m._id),
          messId: String(m.messId),
          userId: m.userId ? String(m.userId) : undefined,
          memberCode: m.memberCode,
          fullName: m.fullName,
          status: m.status,
          role: m.role,
          joiningDate: m.joiningDate,
          leavingDate: m.leavingDate,
          monthlyFixedCharge: m.monthlyFixedCharge,
          previousBalance: m.openingBalance,
          otherIndividualCharges: m.otherIndividualCharges,
          photoUrl: m.photoUrl,
        };
      });

      // Redact other members' individual expenses for regular members
      const safeExpenses = expenses.filter((e) => {
        if (isPrivilege) return true;
        if ((e.allocationType || 'shared') === 'shared') return true;
        return req.memberId && String(e.targetMemberId) === req.memberId;
      });

      const accessList = usersInMess.map((u) => {
        const mem = u.messMemberships.find(
          (x: { messId: unknown; memberId?: unknown; role: string }) => String(x.messId) === messId
        );
        const isOwner = String(mess.ownerId) === String(u._id);
        return {
          userId: String(u._id),
          messId,
          role: isOwner ? 'owner' : mem?.role || 'member',
          memberId: mem?.memberId ? String(mem.memberId) : undefined,
          displayName: u.name,
          email: u.email,
          phone: u.phone,
          accountStatus: u.accountStatus,
        };
      });

      res.json({
        role,
        memberId: req.memberId,
        workspace: {
          id: messId,
          name: mess.name,
          address: mess.address || '',
          contact: mess.contact || '',
          messCode: mess.messCode,
          ownerId: String(mess.ownerId),
          currency: mess.settings?.financialSettings?.currency || 'BDT',
          expenseAllocationRule:
            mess.settings?.financialSettings?.sharedExpenseAllocationRule || 'equal',
          defaultFixedCharge: mess.settings?.financialSettings?.defaultFixedCharge || 0,
          openingCashBalance: mess.settings?.financialSettings?.openingCashBalance || 0,
          mealSettings: mess.settings?.mealSettings || {
            allowDecimalMeals: true,
            maxMealsPerTypePerDay: 20,
          },
        },
        members: safeMembers,
        meals: meals.map((m) => ({
          id: String(m._id),
          messId,
          date: m.date,
          month: m.month,
          memberId: String(m.memberId),
          memberName: m.memberName,
          breakfast: m.breakfast,
          lunch: m.lunch,
          dinner: m.dinner,
          guest: m.guestMeal,
          totalMeals: m.totalMeals,
          status: m.status,
          isLocked: m.status === 'locked',
          notes: m.notes,
          auditHistory: m.auditHistory || [],
        })),
        marketPurchases: marketPurchases.map((p) => ({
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
        deposits: deposits.map((d) => ({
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
        expenses: safeExpenses.map((e) => ({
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
        marketDuties: marketDuties.map((d) => ({
          id: String(d._id),
          messId,
          date: d.dutyDate,
          month: d.month,
          assignedMemberId: String(d.memberId),
          assignedMemberName: d.memberName,
          status: d.status,
          notes: d.dutyDescription,
          notified: d.notified,
          completedAt: d.completedAt,
        })),
        monthClosures: monthlyAccounts.map((a) => ({
          id: String(a._id),
          messId,
          month: a.monthKey,
          isLocked: a.status === 'finalized',
          lockedByUid: a.finalizedBy ? String(a.finalizedBy) : '',
          notes: a.notes,
          totalMeals: a.totalMeals,
          marketExpenses: a.totalMarketCost,
          otherExpenses: a.totalSharedExpenses + a.totalIndividualExpenses,
          mealRate: a.mealRate,
          totalDeposits: a.totalDeposits,
          totalDue: a.totalDue,
          totalCredit: a.totalCredit,
          openingCashBalance: a.openingCashBalance,
          closingCashBalance: a.closingCashBalance,
          zeroMealOverrideApproved: a.zeroMealOverrideApproved,
          finalizedAt: a.finalizedAt,
        })),
        activityLogs: activityLogs.map((l) => ({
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
        notifications: notifications.map((n) => ({
          id: String(n._id),
          title: n.title,
          message: n.message,
          notificationType: n.notificationType,
          isRead: n.isRead,
          createdAt: n.createdAt,
        })),
        accessList,
        financialSummary,
      });
    } catch {
      res.status(500).json({ error: 'Failed to load Mess workspace data.' });
    }
  }
);

router.get(
  '/:messId/settings',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mess = req.mess!;
      res.json({
        settings: {
          id: String(mess._id),
          name: mess.name,
          address: mess.address || '',
          contact: mess.contact || '',
          messCode: mess.messCode,
          currency: mess.settings?.financialSettings?.currency || 'BDT',
          sharedExpenseAllocationRule:
            mess.settings?.financialSettings?.sharedExpenseAllocationRule || 'equal',
          defaultFixedCharge: mess.settings?.financialSettings?.defaultFixedCharge || 0,
          openingCashBalance: mess.settings?.financialSettings?.openingCashBalance || 0,
          mealSettings: mess.settings?.mealSettings || {
            allowDecimalMeals: true,
            maxMealsPerTypePerDay: 20,
          },
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to load Mess settings.' });
    }
  }
);

async function handleUpdateMessSettings(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const mess = req.mess!;
    const body = req.body as z.infer<typeof updateSettingsSchema>;

    if (body.name !== undefined) mess.name = body.name;
    if (body.address !== undefined) mess.address = body.address;
    if (body.contact !== undefined) mess.contact = body.contact;
    if (body.currency !== undefined) mess.settings.financialSettings.currency = body.currency;
    if (body.sharedExpenseAllocationRule !== undefined) {
      mess.settings.financialSettings.sharedExpenseAllocationRule =
        body.sharedExpenseAllocationRule;
    }
    if (body.defaultFixedCharge !== undefined) {
      mess.settings.financialSettings.defaultFixedCharge = body.defaultFixedCharge;
    }
    if (body.openingCashBalance !== undefined) {
      mess.settings.financialSettings.openingCashBalance = body.openingCashBalance;
    }
    if (body.allowDecimalMeals !== undefined) {
      mess.settings.mealSettings.allowDecimalMeals = body.allowDecimalMeals;
    }
    if (body.maxMealsPerTypePerDay !== undefined) {
      mess.settings.mealSettings.maxMealsPerTypePerDay = body.maxMealsPerTypePerDay;
    }

    await mess.save();

    await recordActivityLog({
      messId: String(mess._id),
      userId: String(req.user!._id),
      actorName: req.user!.name,
      module: 'Settings',
      action: 'Updated workspace configuration',
      recordId: String(mess._id),
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, messCode: mess.messCode });
  } catch {
    res.status(500).json({ error: 'Failed to update settings.' });
  }
}

router.patch(
  '/:messId/settings',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(updateSettingsSchema),
  handleUpdateMessSettings
);

router.patch(
  '/:messId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(updateSettingsSchema),
  handleUpdateMessSettings
);

router.get(
  '/:messId/backup',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mess = req.mess!;
      const messId = String(mess._id);

      const [
        members,
        meals,
        marketPurchases,
        deposits,
        expenses,
        monthlyAccounts,
        ledgerEntries,
        notices,
        marketDuties,
        activityLogs,
      ] = await Promise.all([
        MemberModel.find({ messId }).lean(),
        MealModel.find({ messId }).lean(),
        MarketPurchaseModel.find({ messId }).lean(),
        DepositModel.find({ messId }).lean(),
        ExpenseModel.find({ messId }).lean(),
        MonthlyAccountModel.find({ messId }).lean(),
        LedgerModel.find({ messId }).sort({ timestamp: 1 }).lean(),
        NoticeModel.find({ messId }).lean(),
        MarketDutyModel.find({ messId }).lean(),
        ActivityLogModel.find({ messId }).sort({ timestamp: -1 }).limit(1000).lean(),
      ]);

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Settings',
        action: 'Exported full Mess JSON backup',
        recordId: messId,
        ipAddress: getClientIp(req),
      });

      const dateTag = getTodayISO();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="messmate-backup-${mess.messCode}-${dateTag}.json"`
      );
      res.json({
        exportedAt: new Date().toISOString(),
        schemaVersion: 'messmate-v2',
        mess: {
          id: messId,
          name: mess.name,
          messCode: mess.messCode,
          address: mess.address,
          contact: mess.contact,
          settings: mess.settings,
          status: mess.status,
        },
        counts: {
          members: members.length,
          meals: meals.length,
          marketPurchases: marketPurchases.length,
          deposits: deposits.length,
          expenses: expenses.length,
          monthlyAccounts: monthlyAccounts.length,
          ledgerEntries: ledgerEntries.length,
          notices: notices.length,
          marketDuties: marketDuties.length,
        },
        data: {
          members,
          meals,
          marketPurchases,
          deposits,
          expenses,
          monthlyAccounts,
          ledgerEntries,
          notices,
          marketDuties,
          activityLogs,
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to export Mess data backup.' });
    }
  }
);

router.post(
  '/:messId/users',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(createWorkspaceUserSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mess = req.mess!;
      const messId = String(mess._id);
      const body = req.body as z.infer<typeof createWorkspaceUserSchema>;
      const normalizedEmail = body.email.trim().toLowerCase();

      const existing = await UserModel.findOne({ email: normalizedEmail }).lean();
      if (existing) {
        res.status(409).json({
          error:
            'An account with this email already exists. Ask them to join via the Mess Invite Code, or use a different email.',
        });
        return;
      }

      let memberId: Types.ObjectId | undefined;
      if (body.createMemberRecord !== false) {
        const existingCount = await MemberModel.countDocuments({ messId });
        let codeNum = 1001 + existingCount;
        let memberCode = `MM-${codeNum}`;
        for (let attempt = 0; attempt < 20; attempt++) {
          const dup = await MemberModel.findOne({ messId, memberCode }).lean();
          if (!dup) break;
          codeNum += 1;
          memberCode = `MM-${codeNum}`;
        }

        const createdMember = await MemberModel.create({
          messId: mess._id,
          fullName: body.name,
          memberCode,
          phone: body.phone || 'Not provided',
          email: normalizedEmail,
          joiningDate: getTodayISO(),
          status: 'active',
          role: body.role,
          openingBalance: 0,
          monthlyFixedCharge: mess.settings?.financialSettings?.defaultFixedCharge || 0,
          otherIndividualCharges: 0,
          createdBy: req.user!._id,
        });
        memberId = createdMember._id;
      }

      const passwordHash = await bcrypt.hash(body.password, 12);
      const newUser = await UserModel.create({
        name: body.name,
        email: normalizedEmail,
        phone: body.phone || '',
        passwordHash,
        authProvider: 'local',
        role: body.role === 'manager' ? 'manager' : 'member',
        accountStatus: 'active',
        emailVerified: true,
        activeMessId: mess._id,
        messMemberships: [
          {
            messId: mess._id,
            ...(memberId ? { memberId } : {}),
            role: body.role,
            joinedAt: new Date(),
          },
        ],
      });

      if (memberId) {
        await MemberModel.findByIdAndUpdate(memberId, { userId: newUser._id });
      }

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'User Management',
        action: `Created ${body.role} account for ${body.name}`,
        recordId: String(newUser._id),
        details: normalizedEmail,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        ok: true,
        user: {
          id: String(newUser._id),
          name: newUser.name,
          email: newUser.email,
          role: body.role,
          memberId: memberId ? String(memberId) : undefined,
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to create user account.' });
    }
  }
);

router.patch(
  '/:messId/users/:targetUserId/role',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(changeRoleSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mess = req.mess!;
      const messId = String(mess._id);
      const { targetUserId } = req.params;
      if (!isValidObjectId(targetUserId)) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const { role } = req.body as z.infer<typeof changeRoleSchema>;
      if (String(mess.ownerId) === targetUserId) {
        res.status(400).json({ error: 'Primary mess owner role cannot be downgraded.' });
        return;
      }

      const targetUser = await UserModel.findById(targetUserId);
      if (!targetUser) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const membership = targetUser.messMemberships.find(
        (m: { messId: unknown }) => String(m.messId) === messId
      );
      if (!membership) {
        res.status(404).json({ error: 'User is not a member of this Mess.' });
        return;
      }

      const prevRole = membership.role;
      membership.role = role;
      await targetUser.save();

      if (membership.memberId) {
        await MemberModel.findByIdAndUpdate(membership.memberId, { role });
      }

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'User Management',
        action: `Changed user role to ${role}`,
        recordId: targetUserId,
        previousValue: { role: prevRole },
        newValue: { role },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update user role.' });
    }
  }
);

router.patch(
  '/:messId/users/:targetUserId/link-member',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(linkMemberSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { targetUserId } = req.params;
      const { memberId } = req.body as z.infer<typeof linkMemberSchema>;

      if (!isValidObjectId(targetUserId) || !isValidObjectId(memberId)) {
        res.status(400).json({ error: 'Invalid user or member ID.' });
        return;
      }

      const [targetUser, member] = await Promise.all([
        UserModel.findById(targetUserId),
        MemberModel.findOne({ _id: memberId, messId }),
      ]);
      if (!targetUser || !member) {
        res.status(404).json({ error: 'User or member record not found.' });
        return;
      }

      const membership = targetUser.messMemberships.find(
        (m: { messId: unknown }) => String(m.messId) === messId
      );
      if (!membership) {
        res.status(404).json({ error: 'User does not belong to this Mess.' });
        return;
      }

      membership.memberId = member._id;
      member.userId = targetUser._id;
      await Promise.all([targetUser.save(), member.save()]);

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to link member profile.' });
    }
  }
);

router.delete(
  '/:messId/users/:targetUserId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mess = req.mess!;
      const messId = String(mess._id);
      const { targetUserId } = req.params;

      if (!isValidObjectId(targetUserId)) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      if (String(mess.ownerId) === targetUserId) {
        res.status(400).json({ error: 'Cannot revoke access for the primary mess owner.' });
        return;
      }

      const targetUser = await UserModel.findById(targetUserId);
      if (!targetUser) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      targetUser.messMemberships = targetUser.messMemberships.filter(
        (m: { messId: unknown }) => String(m.messId) !== messId
      );
      if (String(targetUser.activeMessId) === messId) {
        targetUser.activeMessId = targetUser.messMemberships[0]?.messId;
      }
      await targetUser.save();

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'User Management',
        action: 'Revoked user workspace access',
        recordId: targetUserId,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to revoke user access.' });
    }
  }
);

export default router;
