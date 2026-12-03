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
import { MealModel, MemberModel } from '../models/index.ts';
import { recordActivityLog } from '../services/auditService.ts';
import { getTodayISO } from '../services/financialEngine.ts';

const router = Router({ mergeParams: true });

const upsertMealSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  memberId: z.string().trim(),
  breakfast: z.number().min(0).max(20),
  lunch: z.number().min(0).max(20),
  dinner: z.number().min(0).max(20),
  guest: z.number().min(0).max(20).optional().default(0),
  isLocked: z.boolean().optional(),
  notes: z.string().trim().max(240).optional(),
  reason: z.string().trim().max(240).optional(),
});

const toggleLockSchema = z.object({
  isLocked: z.boolean(),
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
        filter.date = req.query.date;
      }
      if (typeof req.query.memberId === 'string' && isValidObjectId(req.query.memberId)) {
        filter.memberId = req.query.memberId;
      }
      const meals = await MealModel.find(filter).sort({ date: -1 }).lean();
      res.json({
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
      });
    } catch {
      res.status(500).json({ error: 'Failed to load meal records.' });
    }
  }
);

router.get(
  '/daily',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const date =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : getTodayISO();

      const meals = await MealModel.find({ messId, date }).sort({ memberName: 1 }).lean();
      const totalMeals = Number(
        meals.reduce((acc, m) => acc + (Number(m.totalMeals) || 0), 0).toFixed(2)
      );
      res.json({
        date,
        totalMeals,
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
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load daily meal records.' });
    }
  }
);

router.get(
  '/monthly',
  requireDb,
  requireAuth,
  requireMessMembership(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const month =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : getTodayISO().slice(0, 7);

      const meals = await MealModel.find({ messId, month }).sort({ date: -1 }).lean();
      const totalMeals = Number(
        meals
          .filter((m) => m.status !== 'pending')
          .reduce((acc, m) => acc + (Number(m.totalMeals) || 0), 0)
          .toFixed(2)
      );
      res.json({
        month,
        totalMeals,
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
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load monthly meal records.' });
    }
  }
);

async function handleUpsertMeal(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const mess = req.mess!;
      const messId = String(mess._id);
      const body = req.body as z.infer<typeof upsertMealSchema>;
      const month = body.date.slice(0, 7);

      if (!isValidObjectId(body.memberId)) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }

      if (await isMonthFinalized(messId, month)) {
        res.status(423).json({
          error: `Month ${month} is finalized and locked. Reopen the month to modify meal records.`,
        });
        return;
      }

      const member = await MemberModel.findOne({ _id: body.memberId, messId });
      if (!member) {
        res.status(404).json({ error: 'Member not found in this Mess.' });
        return;
      }

      if (member.leavingDate && body.date > member.leavingDate) {
        res.status(400).json({
          error: `Cannot log meals after ${member.fullName}'s leaving date (${member.leavingDate}).`,
        });
        return;
      }

      const maxPerType = mess.settings?.mealSettings?.maxMealsPerTypePerDay || 20;
      const allowDecimal = mess.settings?.mealSettings?.allowDecimalMeals ?? true;
      const values = [body.breakfast, body.lunch, body.dinner, body.guest];
      for (const v of values) {
        if (v > maxPerType) {
          res.status(400).json({ error: `Meal count per session cannot exceed ${maxPerType}.` });
          return;
        }
        if (!allowDecimal && !Number.isInteger(v)) {
          res.status(400).json({ error: 'Decimal meal quantities are disabled in Mess settings.' });
          return;
        }
      }

      const totalMeals = Number(
        (body.breakfast + body.lunch + body.dinner + body.guest).toFixed(2)
      );

      const existing = await MealModel.findOne({
        messId,
        memberId: member._id,
        date: body.date,
      });

      if (existing) {
        if (existing.status === 'locked' && req.messRole !== 'owner' && req.messRole !== 'super_admin') {
          res.status(423).json({ error: 'This meal entry is locked. Only the Owner can modify it.' });
          return;
        }

        const prevTotal = existing.totalMeals;
        existing.breakfast = body.breakfast;
        existing.lunch = body.lunch;
        existing.dinner = body.dinner;
        existing.guestMeal = body.guest;
        existing.totalMeals = totalMeals;
        if (body.notes !== undefined) existing.notes = body.notes;
        if (body.isLocked !== undefined) {
          existing.status = body.isLocked ? 'locked' : 'approved';
        }
        existing.updatedBy = req.user!._id;
        existing.auditHistory.push({
          editedBy: req.user!._id,
          editedByName: req.user!.name,
          editedAt: new Date(),
          previousTotalMeals: prevTotal,
          newTotalMeals: totalMeals,
          reason: body.reason || body.notes,
        });
        await existing.save();

        await recordActivityLog({
          messId,
          userId: String(req.user!._id),
          actorName: req.user!.name,
          module: 'Meals',
          action: `Updated meal entry for ${member.fullName} (${body.date})`,
          recordId: String(existing._id),
          previousValue: { totalMeals: prevTotal },
          newValue: { totalMeals },
          ipAddress: getClientIp(req),
        });

        res.json({ id: String(existing._id), totalMeals });
        return;
      }

      const created = await MealModel.create({
        messId,
        memberId: member._id,
        memberName: member.fullName,
        date: body.date,
        month,
        breakfast: body.breakfast,
        lunch: body.lunch,
        dinner: body.dinner,
        guestMeal: body.guest,
        totalMeals,
        notes: body.notes,
        status: body.isLocked ? 'locked' : 'approved',
        createdBy: req.user!._id,
      });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Meals',
        action: `Logged meal entry for ${member.fullName} (${body.date})`,
        recordId: String(created._id),
        newValue: { totalMeals },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ id: String(created._id), totalMeals });
    } catch {
      res.status(500).json({ error: 'Failed to save meal entry.' });
    }
}

router.put(
  '/upsert',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(upsertMealSchema),
  handleUpsertMeal
);

router.post(
  '/',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(upsertMealSchema),
  handleUpsertMeal
);

router.patch(
  '/:mealId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(upsertMealSchema.partial()),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mess = req.mess!;
      const messId = String(mess._id);
      const { mealId } = req.params;
      if (!isValidObjectId(mealId)) {
        res.status(400).json({ error: 'Invalid meal ID.' });
        return;
      }

      const meal = await MealModel.findOne({ _id: mealId, messId });
      if (!meal) {
        res.status(404).json({ error: 'Meal entry not found.' });
        return;
      }
      if (await isMonthFinalized(messId, meal.month)) {
        res.status(423).json({ error: `Month ${meal.month} is finalized and locked.` });
        return;
      }
      if (meal.status === 'locked' && req.messRole !== 'owner' && req.messRole !== 'super_admin') {
        res.status(423).json({ error: 'This meal entry is locked. Only the Owner can modify it.' });
        return;
      }

      const body = req.body as Partial<z.infer<typeof upsertMealSchema>>;
      const maxPerType = mess.settings?.mealSettings?.maxMealsPerTypePerDay || 20;
      const allowDecimal = mess.settings?.mealSettings?.allowDecimalMeals ?? true;

      const nextB = body.breakfast ?? meal.breakfast;
      const nextL = body.lunch ?? meal.lunch;
      const nextD = body.dinner ?? meal.dinner;
      const nextG = body.guest ?? meal.guestMeal;

      for (const v of [nextB, nextL, nextD, nextG]) {
        if (v > maxPerType) {
          res.status(400).json({ error: `Meal count per session cannot exceed ${maxPerType}.` });
          return;
        }
        if (!allowDecimal && !Number.isInteger(v)) {
          res.status(400).json({ error: 'Decimal meal quantities are disabled in Mess settings.' });
          return;
        }
      }

      const prevTotal = meal.totalMeals;
      const totalMeals = Number((nextB + nextL + nextD + nextG).toFixed(2));
      meal.breakfast = nextB;
      meal.lunch = nextL;
      meal.dinner = nextD;
      meal.guestMeal = nextG;
      meal.totalMeals = totalMeals;
      if (body.notes !== undefined) meal.notes = body.notes;
      if (body.isLocked !== undefined) {
        meal.status = body.isLocked ? 'locked' : 'approved';
      }
      meal.updatedBy = req.user!._id;
      meal.auditHistory.push({
        editedBy: req.user!._id,
        editedByName: req.user!.name,
        editedAt: new Date(),
        previousTotalMeals: prevTotal,
        newTotalMeals: totalMeals,
        reason: body.reason || body.notes,
      });
      await meal.save();

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Meals',
        action: `Updated meal entry for ${meal.memberName} (${meal.date})`,
        recordId: mealId,
        previousValue: { totalMeals: prevTotal },
        newValue: { totalMeals },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, id: String(meal._id), totalMeals });
    } catch {
      res.status(500).json({ error: 'Failed to update meal entry.' });
    }
  }
);

router.patch(
  '/:mealId/lock',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  validateSchema(toggleLockSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { mealId } = req.params;
      if (!isValidObjectId(mealId)) {
        res.status(400).json({ error: 'Invalid meal ID.' });
        return;
      }

      const meal = await MealModel.findOne({ _id: mealId, messId });
      if (!meal) {
        res.status(404).json({ error: 'Meal entry not found.' });
        return;
      }
      if (await isMonthFinalized(messId, meal.month)) {
        res.status(423).json({ error: `Month ${meal.month} is finalized.` });
        return;
      }

      const { isLocked } = req.body as z.infer<typeof toggleLockSchema>;
      meal.status = isLocked ? 'locked' : 'approved';
      meal.updatedBy = req.user!._id;
      await meal.save();

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update meal lock.' });
    }
  }
);

router.delete(
  '/:mealId',
  requireDb,
  requireAuth,
  requireMessMembership(['owner']),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const messId = String(req.mess!._id);
      const { mealId } = req.params;
      if (!isValidObjectId(mealId)) {
        res.status(400).json({ error: 'Invalid meal ID.' });
        return;
      }

      const meal = await MealModel.findOne({ _id: mealId, messId });
      if (!meal) {
        res.status(404).json({ error: 'Meal entry not found.' });
        return;
      }
      if (await isMonthFinalized(messId, meal.month)) {
        res.status(423).json({ error: `Month ${meal.month} is finalized.` });
        return;
      }
      if (meal.status === 'locked' && req.messRole !== 'owner' && req.messRole !== 'super_admin') {
        res.status(423).json({ error: 'Locked meal entries can only be deleted by the Owner.' });
        return;
      }

      await MealModel.deleteOne({ _id: meal._id });

      await recordActivityLog({
        messId,
        userId: String(req.user!._id),
        actorName: req.user!.name,
        module: 'Meals',
        action: `Deleted meal entry for ${meal.memberName} (${meal.date})`,
        recordId: mealId,
        previousValue: { totalMeals: meal.totalMeals },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete meal entry.' });
    }
  }
);

export default router;
