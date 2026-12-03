import {
  DepositModel,
  ExpenseModel,
  MarketPurchaseModel,
  MealModel,
  MemberModel,
  MessModel,
  MonthlyAccountModel,
  type IExpense,
  type IMember,
} from '../models/index.ts';

export function toPaisa(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export function fromPaisa(paisa: number): number {
  return Number((paisa / 100).toFixed(2));
}

export function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Number(val.toFixed(2));
}

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface ComputedMemberAccount {
  memberId: string;
  memberCode: string;
  fullName: string;
  status: 'active' | 'inactive';
  role: 'owner' | 'manager' | 'member';
  photoUrl?: string;
  joiningDate: string;
  leavingDate?: string;
  totalMeals: number;
  breakfastTotal: number;
  lunchTotal: number;
  dinnerTotal: number;
  guestTotal: number;
  mealCost: number;
  allocatedSharedExpenses: number;
  fixedCharges: number;
  individualExpenses: number;
  otherIndividualCharges: number;
  totalBill: number;
  totalDeposits: number;
  previousBalance: number;
  closingBalance: number;
  balanceStatus: 'due' | 'credit' | 'settled';
  dueAmount: number;
  creditBalance: number;
  marketSpentByMember: number;
}

export interface ComputedMonthlyFinancialSummary {
  messId: string;
  month: string;
  totalMembers: number;
  activeMembers: number;
  totalMonthlyMeals: number;
  todayMeals: number;
  totalMarketCost: number;
  pendingMarketCost: number;
  approvedSharedExpenses: number;
  approvedIndividualExpenses: number;
  pendingSharedExpenses: number;
  totalExpenses: number;
  totalApprovedExpensesAll: number;
  totalDeposits: number;
  pendingDeposits: number;
  currentMealRate: number;
  totalBilledAmount: number;
  totalDue: number;
  totalCredit: number;
  openingCashBalance: number;
  closingCashBalance: number;
  requiresOwnerReview: boolean;
  zeroEligibleMembersWarning: boolean;
  isFinalized: boolean;
  zeroMealOverrideApproved: boolean;
  memberSummaries: ComputedMemberAccount[];
}

function getPreviousMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

function distributePaisaEqually(totalPaisa: number, memberIds: string[]): Map<string, number> {
  const allocation = new Map<string, number>();
  if (memberIds.length === 0 || totalPaisa === 0) return allocation;
  const base = Math.floor(totalPaisa / memberIds.length);
  const remainder = totalPaisa - base * memberIds.length;
  memberIds.forEach((id, idx) => {
    allocation.set(id, base + (idx < remainder ? 1 : 0));
  });
  return allocation;
}

function distributePaisaByMealCount(
  totalPaisa: number,
  memberMealsMap: Map<string, number>,
  totalMeals: number,
  fallbackMemberIds: string[]
): Map<string, number> {
  if (totalMeals <= 0) {
    return distributePaisaEqually(totalPaisa, fallbackMemberIds);
  }
  const allocation = new Map<string, number>();
  const entries = Array.from(memberMealsMap.entries()).filter(([, meals]) => meals > 0);
  if (entries.length === 0) {
    return distributePaisaEqually(totalPaisa, fallbackMemberIds);
  }

  let allocatedSum = 0;
  for (let i = 0; i < entries.length; i++) {
    const [memberId, meals] = entries[i];
    if (i === entries.length - 1) {
      allocation.set(memberId, totalPaisa - allocatedSum);
    } else {
      const share = Math.round((totalPaisa * meals) / totalMeals);
      allocation.set(memberId, share);
      allocatedSum += share;
    }
  }
  return allocation;
}

export async function calculateMonthlyAccounts(
  messId: string,
  monthKey: string,
  todayDate: string = getTodayISO()
): Promise<ComputedMonthlyFinancialSummary> {
  const [mess, members, meals, marketPurchases, deposits, expenses, existingAccount, prevAccount] =
    await Promise.all([
      MessModel.findById(messId).lean(),
      MemberModel.find({ messId }).sort({ memberCode: 1 }).lean(),
      MealModel.find({ messId, month: monthKey }).lean(),
      MarketPurchaseModel.find({ messId, month: monthKey }).lean(),
      DepositModel.find({ messId, month: monthKey }).lean(),
      ExpenseModel.find({ messId, month: monthKey }).lean(),
      MonthlyAccountModel.findOne({ messId, monthKey }).lean(),
      MonthlyAccountModel.findOne({ messId, monthKey: getPreviousMonthKey(monthKey) }).lean(),
    ]);

  if (!mess) {
    throw new Error('Mess workspace not found');
  }

  const defaultRule = mess.settings?.financialSettings?.sharedExpenseAllocationRule || 'equal';
  const configuredOpeningCash = mess.settings?.financialSettings?.openingCashBalance || 0;
  const openingCashPaisa =
    prevAccount && prevAccount.status === 'finalized'
      ? toPaisa(prevAccount.closingCashBalance)
      : toPaisa(configuredOpeningCash);

  // Only approved/locked meals count toward monthly calculation
  const countableMeals = meals.filter((m) => m.status !== 'pending');
  const totalMonthlyMeals = Number(
    countableMeals.reduce((acc, m) => acc + (Number(m.totalMeals) || 0), 0).toFixed(2)
  );
  const todayMeals = Number(
    countableMeals
      .filter((m) => m.date === todayDate)
      .reduce((acc, m) => acc + (Number(m.totalMeals) || 0), 0)
      .toFixed(2)
  );

  // Only approved market purchases count in totalMarketCost (never double-counted in expenses)
  const approvedMarket = marketPurchases.filter((p) => p.status === 'approved');
  const pendingMarket = marketPurchases.filter((p) => p.status === 'pending');
  const totalMarketCostPaisa = approvedMarket.reduce(
    (acc, p) => acc + toPaisa(Number(p.totalPrice) || 0),
    0
  );
  const pendingMarketCostPaisa = pendingMarket.reduce(
    (acc, p) => acc + toPaisa(Number(p.totalPrice) || 0),
    0
  );

  // Only approved deposits count toward member balances and closing cash
  const approvedDeposits = deposits.filter((d) => d.status === 'approved');
  const pendingDeposits = deposits.filter((d) => d.status === 'pending');
  const totalDepositsPaisa = approvedDeposits.reduce(
    (acc, d) => acc + toPaisa(Number(d.amount) || 0),
    0
  );
  const pendingDepositsPaisa = pendingDeposits.reduce(
    (acc, d) => acc + toPaisa(Number(d.amount) || 0),
    0
  );

  // Only approved expenses count toward member bills & actual cash outflow
  const approvedExpenses = expenses.filter((e) => e.status === 'approved');
  const pendingExpenses = expenses.filter((e) => e.status === 'pending');

  const approvedSharedExpensesList = approvedExpenses.filter(
    (e) => (e.allocationType || 'shared') === 'shared'
  );
  const approvedIndividualExpensesList = approvedExpenses.filter(
    (e) => e.allocationType === 'individual'
  );

  const approvedSharedPaisa = approvedSharedExpensesList.reduce(
    (acc, e) => acc + toPaisa(Number(e.amount) || 0),
    0
  );
  const approvedIndividualPaisa = approvedIndividualExpensesList.reduce(
    (acc, e) => acc + toPaisa(Number(e.amount) || 0),
    0
  );
  const pendingSharedPaisa = pendingExpenses.reduce(
    (acc, e) => acc + toPaisa(Number(e.amount) || 0),
    0
  );

  // Guard: If totalMeals === 0, mealRate = 0 and require Owner review
  const currentMealRate =
    totalMonthlyMeals > 0 ? round2(fromPaisa(totalMarketCostPaisa) / totalMonthlyMeals) : 0;
  const requiresOwnerReview = totalMonthlyMeals === 0 && totalMarketCostPaisa > 0;

  // Map member meals for month
  const memberMealsMap = new Map<string, number>();
  for (const m of members) {
    const mId = String(m._id);
    const sumMeals = countableMeals
      .filter((entry) => String(entry.memberId) === mId)
      .reduce((acc, entry) => acc + (Number(entry.totalMeals) || 0), 0);
    memberMealsMap.set(mId, Number(sumMeals.toFixed(2)));
  }

  // Eligible members for shared expenses: active during month (joiningDate <= end of month, not left before month start) or took meals this month
  const eligibleMembers = (members as IMember[]).filter((m) => {
    const mId = String(m._id);
    const hasMeals = (memberMealsMap.get(mId) || 0) > 0;
    const leftBeforeMonth = Boolean(m.leavingDate && m.leavingDate.slice(0, 7) < monthKey);
    const joinedAfterMonth = Boolean(m.joiningDate && m.joiningDate.slice(0, 7) > monthKey);
    if (hasMeals) return true;
    return m.status === 'active' && !leftBeforeMonth && !joinedAfterMonth;
  });

  const eligibleMemberIds = eligibleMembers.map((m) => String(m._id));
  const zeroEligibleMembersWarning =
    approvedSharedPaisa > 0 && eligibleMemberIds.length === 0;

  // Allocate each approved shared expense according to its rule override or Mess default
  const sharedByMemberPaisa = new Map<string, number>();
  for (const expense of approvedSharedExpensesList as IExpense[]) {
    const expPaisa = toPaisa(Number(expense.amount) || 0);
    const rule = expense.sharedRuleOverride || defaultRule;

    let dist: Map<string, number>;
    if (rule === 'custom' && expense.customAllocations && expense.customAllocations.length > 0) {
      dist = new Map<string, number>();
      for (const item of expense.customAllocations) {
        const key = String(item.memberId);
        dist.set(key, (dist.get(key) || 0) + toPaisa(Number(item.amount) || 0));
      }
    } else if (rule === 'by_meal_count') {
      dist = distributePaisaByMealCount(
        expPaisa,
        memberMealsMap,
        totalMonthlyMeals,
        eligibleMemberIds
      );
    } else {
      dist = distributePaisaEqually(expPaisa, eligibleMemberIds);
    }

    for (const [mId, amtPaisa] of dist.entries()) {
      sharedByMemberPaisa.set(mId, (sharedByMemberPaisa.get(mId) || 0) + amtPaisa);
    }
  }

  // Individual expenses assigned strictly to targetMemberId
  const individualByMemberPaisa = new Map<string, number>();
  for (const expense of approvedIndividualExpensesList as IExpense[]) {
    if (!expense.targetMemberId) continue;
    const key = String(expense.targetMemberId);
    individualByMemberPaisa.set(
      key,
      (individualByMemberPaisa.get(key) || 0) + toPaisa(Number(expense.amount) || 0)
    );
  }

  // Previous finalized month member closing balances (carry-forward when available)
  const prevMemberClosingMap = new Map<string, number>();
  if (prevAccount && prevAccount.status === 'finalized' && Array.isArray(prevAccount.memberAccounts)) {
    for (const snap of prevAccount.memberAccounts) {
      prevMemberClosingMap.set(String(snap.memberId), toPaisa(Number(snap.closingBalance) || 0));
    }
  }

  // Compute each member's account in integer paisa
  const memberSummaries: ComputedMemberAccount[] = (members as IMember[]).map((member) => {
    const mId = String(member._id);
    const mMeals = countableMeals.filter((m) => String(m.memberId) === mId);
    const totalMeals = Number(
      mMeals.reduce((acc, m) => acc + (Number(m.totalMeals) || 0), 0).toFixed(2)
    );
    const breakfastTotal = Number(
      mMeals.reduce((acc, m) => acc + (Number(m.breakfast) || 0), 0).toFixed(2)
    );
    const lunchTotal = Number(
      mMeals.reduce((acc, m) => acc + (Number(m.lunch) || 0), 0).toFixed(2)
    );
    const dinnerTotal = Number(
      mMeals.reduce((acc, m) => acc + (Number(m.dinner) || 0), 0).toFixed(2)
    );
    const guestTotal = Number(
      mMeals.reduce((acc, m) => acc + (Number(m.guestMeal) || 0), 0).toFixed(2)
    );

    const mealCostPaisa =
      totalMonthlyMeals > 0 ? Math.round((totalMeals * totalMarketCostPaisa) / totalMonthlyMeals) : 0;

    const allocatedSharedPaisa = sharedByMemberPaisa.get(mId) || 0;
    const isMemberActiveInMonth =
      member.status === 'active' &&
      (!member.joiningDate || member.joiningDate.slice(0, 7) <= monthKey) &&
      (!member.leavingDate || member.leavingDate.slice(0, 7) >= monthKey);
    const fixedChargesPaisa = isMemberActiveInMonth
      ? toPaisa(Number(member.monthlyFixedCharge) || 0)
      : 0;
    const individualExpPaisa = individualByMemberPaisa.get(mId) || 0;
    const otherIndividualPaisa = toPaisa(Number(member.otherIndividualCharges) || 0);

    const totalBillPaisa =
      mealCostPaisa +
      allocatedSharedPaisa +
      fixedChargesPaisa +
      individualExpPaisa +
      otherIndividualPaisa;

    const memberDepositsPaisa = approvedDeposits
      .filter((d) => String(d.memberId) === mId)
      .reduce((acc, d) => acc + toPaisa(Number(d.amount) || 0), 0);

    const previousBalancePaisa = prevMemberClosingMap.has(mId)
      ? (prevMemberClosingMap.get(mId) as number)
      : toPaisa(Number(member.openingBalance) || 0);

    // Part 2 Section 11.F:
    // Closing Balance = Previous Balance + Monthly Bill - Approved Deposits
    // Positive = Member Due | Negative = Member Credit | Zero = Fully Settled
    const closingBalancePaisa = previousBalancePaisa + totalBillPaisa - memberDepositsPaisa;
    const duePaisa = closingBalancePaisa > 0 ? closingBalancePaisa : 0;
    const creditPaisa = closingBalancePaisa < 0 ? Math.abs(closingBalancePaisa) : 0;
    const balanceStatus: 'due' | 'credit' | 'settled' =
      closingBalancePaisa > 0 ? 'due' : closingBalancePaisa < 0 ? 'credit' : 'settled';

    const marketSpentPaisa = approvedMarket
      .filter((p) => String(p.purchasedBy) === mId)
      .reduce((acc, p) => acc + toPaisa(Number(p.totalPrice) || 0), 0);

    return {
      memberId: mId,
      memberCode: member.memberCode,
      fullName: member.fullName,
      status: member.status,
      role: member.role,
      photoUrl: member.photoUrl,
      joiningDate: member.joiningDate,
      leavingDate: member.leavingDate,
      totalMeals,
      breakfastTotal,
      lunchTotal,
      dinnerTotal,
      guestTotal,
      mealCost: fromPaisa(mealCostPaisa),
      allocatedSharedExpenses: fromPaisa(allocatedSharedPaisa),
      fixedCharges: fromPaisa(fixedChargesPaisa),
      individualExpenses: fromPaisa(individualExpPaisa),
      otherIndividualCharges: fromPaisa(otherIndividualPaisa),
      totalBill: fromPaisa(totalBillPaisa),
      totalDeposits: fromPaisa(memberDepositsPaisa),
      previousBalance: fromPaisa(previousBalancePaisa),
      closingBalance: fromPaisa(closingBalancePaisa),
      balanceStatus,
      dueAmount: fromPaisa(duePaisa),
      creditBalance: fromPaisa(creditPaisa),
      marketSpentByMember: fromPaisa(marketSpentPaisa),
    };
  });

  const totalBilledPaisa = memberSummaries.reduce((acc, m) => acc + toPaisa(m.totalBill), 0);
  const totalDuePaisa = memberSummaries.reduce((acc, m) => acc + toPaisa(m.dueAmount), 0);
  const totalCreditPaisa = memberSummaries.reduce((acc, m) => acc + toPaisa(m.creditBalance), 0);

  // Total Approved Expenses = Approved Market Purchases + Approved Shared + Approved Individual Expenses
  const totalApprovedExpensesAllPaisa =
    totalMarketCostPaisa + approvedSharedPaisa + approvedIndividualPaisa;

  // Part 2 Section 11.G:
  // Closing Cash = Opening Cash + Actual Received Deposits - Actual Paid Expenses
  const closingCashPaisa =
    openingCashPaisa + totalDepositsPaisa - totalApprovedExpensesAllPaisa;

  return {
    messId,
    month: monthKey,
    totalMembers: members.length,
    activeMembers: (members as IMember[]).filter((m) => m.status === 'active').length,
    totalMonthlyMeals,
    todayMeals,
    totalMarketCost: fromPaisa(totalMarketCostPaisa),
    pendingMarketCost: fromPaisa(pendingMarketCostPaisa),
    approvedSharedExpenses: fromPaisa(approvedSharedPaisa),
    approvedIndividualExpenses: fromPaisa(approvedIndividualPaisa),
    pendingSharedExpenses: fromPaisa(pendingSharedPaisa),
    totalExpenses: fromPaisa(totalMarketCostPaisa + approvedSharedPaisa),
    totalApprovedExpensesAll: fromPaisa(totalApprovedExpensesAllPaisa),
    totalDeposits: fromPaisa(totalDepositsPaisa),
    pendingDeposits: fromPaisa(pendingDepositsPaisa),
    currentMealRate,
    totalBilledAmount: fromPaisa(totalBilledPaisa),
    totalDue: fromPaisa(totalDuePaisa),
    totalCredit: fromPaisa(totalCreditPaisa),
    openingCashBalance: fromPaisa(openingCashPaisa),
    closingCashBalance: fromPaisa(closingCashPaisa),
    requiresOwnerReview,
    zeroEligibleMembersWarning,
    isFinalized: existingAccount?.status === 'finalized',
    zeroMealOverrideApproved: Boolean(existingAccount?.zeroMealOverrideApproved),
    memberSummaries,
  };
}
