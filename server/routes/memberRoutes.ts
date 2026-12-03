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
  DepositModel,
  ExpenseModel,
  MarketPurchaseModel,
  MealModel,
  MemberModel,
} from '../models/index.ts';
import { recordActivityLog } from '../services/auditService.ts';
import { calculateMonthlyAccounts, getTodayISO } from '../services/financialEngine.ts';

const router = Router({ mergeParams: true });

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const createMemberSchema = z.object({
  memberCode: z.string().trim().min(2).max(24),
  fullName: z.string().trim().min(2).max(80),
  status: z.enum(['active', 'inactive']).optional().default('active'),
  role: z.enum(['owner', 'manager', 'member']).optional().default('member'),
  joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  leavingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  monthlyFixedCharge: z.number().min(0).max(500000).optional().default(0),
  previousBalance: z.number().min(-10000000).max(10000000).optional().default(0),
  otherIndividualCharges: z.number().min(0).max(1000000).optional().default(0),
  photoUrl: z
    .string()
    .trim()
    .max(24000)
    .refine(
      (v) =>
        v === '' ||
        /^https?:\/\//i.test(v) ||
        v.startsWith('/') ||
        /^data:image\/(png|jpe?g|webp);base64,/i.test(v),
      'Photo URL must be a valid image URL or base64 image.'
    )
    .optional(),
  phone: z.string().trim().min(3).max(32),
  email: z.string().trim().email().max(160).optional().or(z.literal('')),
  address: z.string().trim().max(240).optional(),
  emergencyContact: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(300).optional(),
});

const updateMemberSchema = createMemberSchema.partial();

const deactivateSchema = z.object({
  leavingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().trim().max(300).optional(),
});

router.get(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const role = req.messRole!;
      const isPrivilege = role === 'owner' || role === 'manager' || role === 'super_admin';

      const filter: Record<string, unknown> = { messId };
      if (req.query.status === 'active' || req.query.status === 'inactive') {
        filter.status = req.query.status;
      }
      if (typeof req.query.search === 'string' && req.query.search.trim()) {
        const pattern = new RegExp(escapeRegex(req.query.search.trim().slice(0, 60)), 'i');
        filter.$or = isPrivilege
          ? [
              { fullName: pattern },
              { memberCode: pattern },
              { phone: pattern },
              { email: pattern },
            ]
          : [{ fullName: pattern }, { memberCode: pattern }];
      }

      const members = await MemberModel.find(filter).sort({ memberCode: 1 }).lean();

      const items = members.map((m) => {
        const isSelf = req.memberId && String(m._id) === req.memberId;
        if (isPrivilege || isSelf) {
          return {
            id: String(m._id),
            messId,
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
          messId,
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

      res.json({ members: items });
    } catch {
      res.status(500).json({ error: 'Failed to load members.' });
    }
  }
);

router.get(
  '/:memberId',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { memberId } = req.params;
      if (!isValidObjectId(memberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }

      const member = await MemberModel.findOne({ _id: memberId, messId }).lean();
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      const role = req.messRole!;
      const isPrivilege = role === 'owner' || role === 'manager' || role === 'super_admin';
      const isSelf = req.memberId && String(member._id) === req.memberId;

      if (!isPrivilege && !isSelf) {
        res.json({
          member: {
            id: String(member._id),
            messId,
            memberCode: member.memberCode,
            fullName: member.fullName,
            status: member.status,
            role: member.role,
            joiningDate: member.joiningDate,
            leavingDate: member.leavingDate,
            monthlyFixedCharge: member.monthlyFixedCharge,
            previousBalance: member.openingBalance,
            otherIndividualCharges: member.otherIndividualCharges,
            photoUrl: member.photoUrl,
          },
        });
        return;
      }

      res.json({
        member: {
          id: String(member._id),
          messId,
          userId: member.userId ? String(member.userId) : undefined,
          memberCode: member.memberCode,
          fullName: member.fullName,
          status: member.status,
          role: member.role,
          joiningDate: member.joiningDate,
          leavingDate: member.leavingDate,
          monthlyFixedCharge: member.monthlyFixedCharge,
          previousBalance: member.openingBalance,
          otherIndividualCharges: member.otherIndividualCharges,
          photoUrl: member.photoUrl,
          phone: member.phone,
          email: member.email,
          address: member.address,
          emergencyContact: member.emergencyContact,
          notes: member.notes,
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to load member details.' });
    }
  }
);

router.get(
  '/:memberId/history',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { memberId } = req.params;
      if (!isValidObjectId(memberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }

      const role = req.messRole!;
      const isPrivilege = role === 'owner' || role === 'manager' || role === 'super_admin';
      if (!isPrivilege && req.memberId !== memberId) {
        res.status(403).json({
          error: 'Members can only view their own financial and meal history.',
        });
        return;
      }

      const member = await MemberModel.findOne({ _id: memberId, messId }).lean();
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      const month =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : getTodayISO().slice(0, 7);

      const [meals, deposits, marketPurchases, expenses, summary] = await Promise.all([
        MealModel.find({ messId, memberId, month }).sort({ date: -1 }).lean(),
        DepositModel.find({ messId, memberId, month }).sort({ depositDate: -1 }).lean(),
        MarketPurchaseModel.find({ messId, purchasedBy: memberId, month })
          .sort({ purchaseDate: -1 })
          .lean(),
        ExpenseModel.find({
          messId,
          month,
          $or: [{ paidBy: memberId }, { targetMemberId: memberId }],
        })
          .sort({ expenseDate: -1 })
          .lean(),
        calculateMonthlyAccounts(messId, month),
      ]);

      const memberAccount =
        summary.memberSummaries.find((s) => s.memberId === memberId) || null;

      res.json({
        month,
        member: {
          id: String(member._id),
          memberCode: member.memberCode,
          fullName: member.fullName,
          status: member.status,
          role: member.role,
          joiningDate: member.joiningDate,
          leavingDate: member.leavingDate,
          previousBalance: member.openingBalance,
        },
        account: memberAccount,
        meals: meals.map((m) => ({
          id: String(m._id),
          date: m.date,
          breakfast: m.breakfast,
          lunch: m.lunch,
          dinner: m.dinner,
          guest: m.guestMeal,
          totalMeals: m.totalMeals,
          status: m.status,
          isLocked: m.status === 'locked',
          notes: m.notes,
        })),
        deposits: deposits.map((d) => ({
          id: String(d._id),
          date: d.depositDate,
          amount: d.amount,
          paymentMethod: d.paymentMethod,
          receiptNumber: d.receiptNumber,
          status: d.status,
          notes: d.notes,
        })),
        marketPurchases: marketPurchases.map((p) => ({
          id: String(p._id),
          date: p.purchaseDate,
          productName: p.itemName,
          category: p.category,
          totalPrice: p.totalPrice,
          status: p.status,
        })),
        expenses: expenses.map((e) => ({
          id: String(e._id),
          date: e.expenseDate,
          category: e.category,
          description: e.description,
          amount: e.amount,
          allocationType: e.allocationType,
          approvalStatus: e.status,
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load member account history.' });
    }
  }
);

router.get(
  '/:memberId/account',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { memberId } = req.params;
      if (!isValidObjectId(memberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }

      const role = req.messRole!;
      const isPrivilege = role === 'owner' || role === 'manager' || role === 'super_admin';
      if (!isPrivilege && req.memberId !== memberId) {
        res.status(403).json({
          error: 'Members can only view their own account statement.',
        });
        return;
      }

      const member = await MemberModel.findOne({ _id: memberId, messId }).lean();
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      const month =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : getTodayISO().slice(0, 7);

      const summary = await calculateMonthlyAccounts(messId, month);
      const memberAccount =
        summary.memberSummaries.find((s) => s.memberId === memberId) || null;

      res.json({
        month,
        mealRate: summary.currentMealRate,
        isFinalized: summary.isFinalized,
        member: {
          id: String(member._id),
          memberCode: member.memberCode,
          fullName: member.fullName,
          status: member.status,
          role: member.role,
          joiningDate: member.joiningDate,
          leavingDate: member.leavingDate,
        },
        account: memberAccount,
      });
    } catch {
      res.status(500).json({ error: 'Failed to load member account summary.' });
    }
  }
);

router.post(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(createMemberSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const body = req.body as z.infer<typeof createMemberSchema>;

      const duplicate = await MemberModel.findOne({
        messId,
        memberCode: body.memberCode,
      }).lean();
      if (duplicate) {
        res.status(409).json({ error: `Member code ${body.memberCode} already exists in this Mess.` });
        return;
      }

      const assignedRole =
        req.messRole === 'owner' || req.messRole === 'super_admin' ? body.role : 'member';

      const created = await MemberModel.create({
        messId,
        memberCode: body.memberCode,
        fullName: body.fullName,
        status: body.status,
        role: assignedRole,
        joiningDate: body.joiningDate,
        leavingDate: body.leavingDate,
        monthlyFixedCharge: body.monthlyFixedCharge,
        openingBalance: body.previousBalance,
        otherIndividualCharges: body.otherIndividualCharges,
        photoUrl: body.photoUrl || undefined,
        phone: body.phone,
        email: body.email || undefined,
        address: body.address || undefined,
        emergencyContact: body.emergencyContact || undefined,
        notes: body.notes || undefined,
        createdBy: req.user!._id,
      });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Members',
        action: `Added member ${created.fullName}`,
        recordId: String(created._id),
        details: created.memberCode,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        member: {
          id: String(created._id),
          messId,
          memberCode: created.memberCode,
          fullName: created.fullName,
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to create member.' });
    }
  }
);

router.patch(
  '/:memberId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(updateMemberSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { memberId } = req.params;
      if (!isValidObjectId(memberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }

      const member = await MemberModel.findOne({ _id: memberId, messId });
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      const body = req.body as z.infer<typeof updateMemberSchema>;
      const prevSnapshot = {
        fullName: member.fullName,
        status: member.status,
        role: member.role,
        openingBalance: member.openingBalance,
      };

      if (body.fullName !== undefined) member.fullName = body.fullName;
      if (body.status !== undefined) member.status = body.status;
      if (
        body.role !== undefined &&
        (req.messRole === 'owner' || req.messRole === 'super_admin')
      ) {
        member.role = body.role;
      }
      if (body.joiningDate !== undefined) member.joiningDate = body.joiningDate;
      if (body.leavingDate !== undefined) member.leavingDate = body.leavingDate;
      if (body.monthlyFixedCharge !== undefined) {
        member.monthlyFixedCharge = body.monthlyFixedCharge;
      }
      if (body.previousBalance !== undefined) member.openingBalance = body.previousBalance;
      if (body.otherIndividualCharges !== undefined) {
        member.otherIndividualCharges = body.otherIndividualCharges;
      }
      if (body.photoUrl !== undefined && body.photoUrl.trim()) member.photoUrl = body.photoUrl;
      if (body.phone !== undefined) member.phone = body.phone;
      if (body.email !== undefined) member.email = body.email || undefined;
      if (body.address !== undefined) member.address = body.address;
      if (body.emergencyContact !== undefined) member.emergencyContact = body.emergencyContact;
      if (body.notes !== undefined) member.notes = body.notes;

      await member.save();

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Members',
        action: `Updated member ${member.fullName}`,
        recordId: String(member._id),
        previousValue: prevSnapshot,
        newValue: {
          fullName: member.fullName,
          status: member.status,
          role: member.role,
          openingBalance: member.openingBalance,
        },
        details: body.status ? `Status: ${body.status}` : undefined,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update member.' });
    }
  }
);

router.post(
  '/:memberId/deactivate',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(deactivateSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { memberId } = req.params;
      if (!isValidObjectId(memberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }

      const member = await MemberModel.findOne({ _id: memberId, messId });
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      const body = req.body as z.infer<typeof deactivateSchema>;
      const leavingDate = body.leavingDate || getTodayISO();
      member.status = 'inactive';
      member.leavingDate = leavingDate;
      if (body.notes) member.notes = body.notes;
      await member.save();

      const summary = await calculateMonthlyAccounts(messId, leavingDate.slice(0, 7));
      const memberAccount = summary.memberSummaries.find((s) => s.memberId === memberId);

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Members',
        action: `Deactivated member ${member.fullName}`,
        recordId: memberId,
        details: `Leaving date: ${leavingDate}`,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, leavingDate, finalBalanceSummary: memberAccount || null });
    } catch {
      res.status(500).json({ error: 'Failed to deactivate member.' });
    }
  }
);

router.post(
  '/:memberId/restore',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { memberId } = req.params;
      if (!isValidObjectId(memberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }

      const member = await MemberModel.findOne({ _id: memberId, messId });
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      member.status = 'active';
      member.leavingDate = undefined;
      await member.save();

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Members',
        action: `Reactivated member ${member.fullName}`,
        recordId: memberId,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to reactivate member.' });
    }
  }
);

router.patch(
  '/:memberId/status',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { memberId } = req.params;
      if (!isValidObjectId(memberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }
      const nextStatus = req.body?.status;
      if (nextStatus !== 'active' && nextStatus !== 'inactive') {
        res.status(400).json({ error: 'Status must be "active" or "inactive".' });
        return;
      }

      const member = await MemberModel.findOne({ _id: memberId, messId });
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      const prevStatus = member.status;
      member.status = nextStatus;
      if (nextStatus === 'inactive') {
        const leavingDate =
          typeof req.body?.leavingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.leavingDate)
            ? req.body.leavingDate
            : getTodayISO();
        member.leavingDate = leavingDate;
      } else {
        member.leavingDate = undefined;
      }
      if (typeof req.body?.notes === 'string') {
        member.notes = req.body.notes.trim().slice(0, 300);
      }
      await member.save();

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Members',
        action: `Changed member ${member.fullName} status to ${nextStatus}`,
        recordId: memberId,
        previousValue: { status: prevStatus },
        newValue: { status: nextStatus, leavingDate: member.leavingDate },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, status: member.status, leavingDate: member.leavingDate });
    } catch {
      res.status(500).json({ error: 'Failed to update member status.' });
    }
  }
);

router.delete(
  '/:memberId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { memberId } = req.params;
      if (!isValidObjectId(memberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }

      const [mealCount, depositCount] = await Promise.all([
        MealModel.countDocuments({ messId, memberId }),
        DepositModel.countDocuments({ messId, memberId }),
      ]);

      if (mealCount > 0 || depositCount > 0) {
        res.status(409).json({
          error:
            'Cannot permanently delete a member with recorded meals or financial history. Deactivate the member instead to preserve audit integrity.',
        });
        return;
      }

      const deleted = await MemberModel.findOneAndDelete({ _id: memberId, messId });
      if (!deleted) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Members',
        action: `Deleted member ${deleted.fullName}`,
        recordId: memberId,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete member.' });
    }
  }
);

export default router;
