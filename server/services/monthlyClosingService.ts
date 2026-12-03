import { Types } from 'mongoose';
import {
  MealModel,
  MemberModel,
  MonthlyAccountModel,
  type IMonthlyAccount,
} from '../models/index.ts';
import { createMessNotification, recordActivityLog } from './auditService.ts';
import { isEmailConfigured, sendEmailNotification } from './emailService.ts';
import {
  calculateMonthlyAccounts,
  type ComputedMonthlyFinancialSummary,
} from './financialEngine.ts';
import {
  recordMonthlyClosingLedger,
  recordMonthlyReopenReversals,
  withMongoTransaction,
} from './ledgerService.ts';

export class ClosingConflictError extends Error {
  code: string;
  statusCode: number;
  constructor(message: string, code = 'CLOSING_CONFLICT', statusCode = 409) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export async function previewMonthlyClosing(messId: string, month: string): Promise<{
  summary: ComputedMonthlyFinancialSummary;
  existingAccount: {
    id: string;
    status: 'open' | 'finalized';
    finalizedAt?: Date;
    reopenCount: number;
    notes?: string;
    snapshotAccounts: IMonthlyAccount['memberAccounts'];
  } | null;
  canFinalize: boolean;
  blockingReasons: string[];
}> {
  const [summary, existing] = await Promise.all([
    calculateMonthlyAccounts(messId, month),
    MonthlyAccountModel.findOne({ messId, monthKey: month }).lean(),
  ]);

  const blockingReasons: string[] = [];
  if (summary.requiresOwnerReview) {
    blockingReasons.push(
      'Total meals are 0 while approved market expenses exist; Owner review override is required.'
    );
  }
  if (summary.zeroEligibleMembersWarning) {
    blockingReasons.push(
      'Shared expenses exist but there are no eligible active members for equal allocation.'
    );
  }

  return {
    summary,
    existingAccount: existing
      ? {
          id: String(existing._id),
          status: existing.status,
          finalizedAt: existing.finalizedAt,
          reopenCount: existing.reopenCount || 0,
          notes: existing.notes,
          snapshotAccounts: existing.memberAccounts || [],
        }
      : null,
    canFinalize:
      existing?.status !== 'finalized' && !summary.zeroEligibleMembersWarning,
    blockingReasons,
  };
}

export async function finalizeMonthlyClosing(params: {
  messId: string;
  messName: string;
  month: string;
  actorUserId: string;
  actorName: string;
  notes?: string;
  zeroMealOverrideApproved?: boolean;
  ipAddress?: string;
}): Promise<{
  alreadyFinalized: boolean;
  account: IMonthlyAccount;
  summary: ComputedMonthlyFinancialSummary;
}> {
  const {
    messId,
    messName,
    month,
    actorUserId,
    actorName,
    notes,
    zeroMealOverrideApproved = false,
    ipAddress,
  } = params;

  // Idempotency guard: if already finalized, do not overwrite or duplicate ledger/logs/notifications
  const preExisting = await MonthlyAccountModel.findOne({ messId, monthKey: month });
  if (preExisting && preExisting.status === 'finalized') {
    const summary = await calculateMonthlyAccounts(messId, month);
    return {
      alreadyFinalized: true,
      account: preExisting,
      summary,
    };
  }

  const summary = await calculateMonthlyAccounts(messId, month);
  if (summary.requiresOwnerReview && !zeroMealOverrideApproved) {
    throw new ClosingConflictError(
      'Total meals for this month are zero while market expenses exist. Owner review & confirmation is required before finalizing.',
      'ZERO_MEAL_REVIEW_REQUIRED',
      409
    );
  }

  if (summary.zeroEligibleMembersWarning) {
    throw new ClosingConflictError(
      'Shared expenses exist but there are no eligible active members for equal allocation.',
      'ZERO_ELIGIBLE_MEMBERS',
      409
    );
  }

  const [yearStr, monthNumStr] = month.split('-');
  const snapshotAccounts = summary.memberSummaries.map((m) => ({
    memberId: new Types.ObjectId(m.memberId),
    memberCode: m.memberCode,
    fullName: m.fullName,
    totalMeals: m.totalMeals,
    mealCost: m.mealCost,
    allocatedSharedExpenses: m.allocatedSharedExpenses,
    fixedCharges: m.fixedCharges,
    individualExpenses: m.individualExpenses,
    otherIndividualCharges: m.otherIndividualCharges,
    totalBill: m.totalBill,
    totalDeposits: m.totalDeposits,
    previousBalance: m.previousBalance,
    closingBalance: m.closingBalance,
    dueAmount: m.dueAmount,
    creditBalance: m.creditBalance,
  }));

  const savedAccount = await withMongoTransaction(async (session) => {
    const existingInTx = await MonthlyAccountModel.findOne({
      messId,
      monthKey: month,
    }).session(session || null);

    if (existingInTx && existingInTx.status === 'finalized') {
      return existingInTx;
    }

    const cycleNumber = (existingInTx?.reopenCount || 0) + 1;
    const updated = await MonthlyAccountModel.findOneAndUpdate(
      { messId, monthKey: month },
      {
        $set: {
          messId: new Types.ObjectId(messId),
          year: Number(yearStr),
          month: Number(monthNumStr),
          monthKey: month,
          totalMeals: summary.totalMonthlyMeals,
          totalMarketCost: summary.totalMarketCost,
          totalSharedExpenses: summary.approvedSharedExpenses,
          totalIndividualExpenses: summary.approvedIndividualExpenses,
          totalDeposits: summary.totalDeposits,
          mealRate: summary.currentMealRate,
          memberAccounts: snapshotAccounts,
          totalDue: summary.totalDue,
          totalCredit: summary.totalCredit,
          openingCashBalance: summary.openingCashBalance,
          closingCashBalance: summary.closingCashBalance,
          status: 'finalized',
          zeroMealOverrideApproved,
          reopenCount: existingInTx?.reopenCount || 0,
          notes,
          finalizedBy: new Types.ObjectId(actorUserId),
          finalizedAt: new Date(),
        },
      },
      { upsert: true, new: true, session }
    );

    await MealModel.updateMany(
      { messId, month },
      { $set: { status: 'locked', updatedBy: new Types.ObjectId(actorUserId) } },
      session ? { session } : undefined
    );

    await recordMonthlyClosingLedger({
      messId,
      month,
      cycleNumber,
      summary,
      createdBy: actorUserId,
      createdByName: actorName,
      session,
    });

    return updated!;
  });

  await recordActivityLog({
    messId,
    userId: actorUserId,
    actorName,
    module: 'Monthly Closing',
    action: `Finalized and locked month ${month}`,
    recordId: String(savedAccount._id),
    details: notes,
    ipAddress,
  });

  await createMessNotification({
    messId,
    title: `Month ${month} Finalized`,
    message: `Monthly accounts for ${month} are finalized (Meal rate: ${summary.currentMealRate}).`,
    notificationType: 'system',
  });

  if (isEmailConfigured()) {
    const members = await MemberModel.find({
      messId,
      status: 'active',
      email: { $exists: true, $ne: '' },
    }).lean();
    for (const mem of members) {
      const snap = summary.memberSummaries.find((s) => s.memberId === String(mem._id));
      if (!mem.email || !snap) continue;
      void sendEmailNotification({
        to: mem.email,
        subject: `[${messName}] Monthly Account Finalized — ${month}`,
        text: `Hello ${mem.fullName},\n\nThe monthly accounts for ${month} have been finalized.\n\nTotal Meals: ${snap.totalMeals}\nMeal Rate: ${summary.currentMealRate}\nTotal Bill: ${snap.totalBill}\nDeposits: ${snap.totalDeposits}\nClosing Balance: ${snap.closingBalance} (${snap.balanceStatus.toUpperCase()})\n\nRegards,\n${messName}`,
      });
    }
  }

  return {
    alreadyFinalized: false,
    account: savedAccount,
    summary: { ...summary, isFinalized: true, zeroMealOverrideApproved },
  };
}

export async function reopenMonthlyClosing(params: {
  messId: string;
  month: string;
  actorUserId: string;
  actorName: string;
  notes?: string;
  ipAddress?: string;
}): Promise<{ alreadyOpen: boolean; account: IMonthlyAccount; reversedLedgerCount: number }> {
  const { messId, month, actorUserId, actorName, notes, ipAddress } = params;

  const account = await MonthlyAccountModel.findOne({ messId, monthKey: month });
  if (!account) {
    throw new ClosingConflictError('Monthly account record not found.', 'NOT_FOUND', 404);
  }
  if (account.status === 'open') {
    return { alreadyOpen: true, account, reversedLedgerCount: 0 };
  }

  const cycleNumber = (account.reopenCount || 0) + 1;
  let reversedLedgerCount = 0;

  await withMongoTransaction(async (session) => {
    reversedLedgerCount = await recordMonthlyReopenReversals({
      messId,
      month,
      cycleNumber,
      createdBy: actorUserId,
      createdByName: actorName,
      reason: notes ? `Reopened ${month}: ${notes}` : undefined,
      session,
    });

    account.status = 'open';
    account.reopenCount = cycleNumber;
    if (notes !== undefined) account.notes = notes;
    await account.save({ session });

    await MealModel.updateMany(
      { messId, month, status: 'locked' },
      { $set: { status: 'approved', updatedBy: new Types.ObjectId(actorUserId) } },
      session ? { session } : undefined
    );
  });

  await recordActivityLog({
    messId,
    userId: actorUserId,
    actorName,
    module: 'Monthly Closing',
    action: `Reopened month ${month}`,
    recordId: String(account._id),
    details: notes,
    ipAddress,
  });

  await createMessNotification({
    messId,
    title: `Month ${month} Reopened`,
    message: `Monthly accounts for ${month} were reopened by the Owner${notes ? `: ${notes}` : '.'}`,
    notificationType: 'system',
  });

  return { alreadyOpen: false, account, reversedLedgerCount };
}
