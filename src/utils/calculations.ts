import type {
  CurrencyCode,
  DepositRecord,
  ExpenseAllocationRule,
  MarketPurchase,
  MealEntry,
  MemberAccountSummary,
  MessMember,
  MonthlyFinancialSummary,
  ServerComputedMonthlyFinancialSummary,
  SharedExpense,
} from '../types/messmate';

function toPaisa(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

function fromPaisa(paisa: number): number {
  return Number((paisa / 100).toFixed(2));
}

function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Number(val.toFixed(2));
}

export function getCurrencySymbol(currency: CurrencyCode = 'BDT'): string {
  switch (currency) {
    case 'USD':
      return '$';
    case 'INR':
      return '₹';
    case 'BDT':
    default:
      return '৳';
  }
}

export function formatCurrency(amount: number, currency: CurrencyCode = 'BDT'): string {
  const symbol = getCurrencySymbol(currency);
  const absVal = Math.abs(amount);
  const formatted = absVal.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amount < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

export function formatMeals(count: number): string {
  return Number.isInteger(count) ? count.toString() : count.toFixed(1);
}

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentMonthISO(): string {
  return getTodayISO().slice(0, 7);
}

export function formatMonthLabel(monthStr: string): string {
  const [y, m] = monthStr.split('-').map(Number);
  if (!y || !m) return monthStr;
  const date = new Date(y, m - 1, 1);
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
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
  const entries = Array.from(memberMealsMap.entries()).filter(([, meals]) => meals > 0);
  if (entries.length === 0) {
    return distributePaisaEqually(totalPaisa, fallbackMemberIds);
  }
  const allocation = new Map<string, number>();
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

export function mapServerFinancialSummary(
  serverSummary: ServerComputedMonthlyFinancialSummary,
  members: MessMember[]
): MonthlyFinancialSummary {
  const memberById = new Map(members.map((m) => [m.id, m]));
  const memberSummaries: MemberAccountSummary[] = serverSummary.memberSummaries.map((s) => {
    const existingMember = memberById.get(s.memberId);
    const fallbackMember: MessMember = existingMember || {
      id: s.memberId,
      messId: serverSummary.messId,
      memberCode: s.memberCode,
      fullName: s.fullName,
      status: s.status,
      role: s.role,
      joiningDate: s.joiningDate,
      leavingDate: s.leavingDate,
      monthlyFixedCharge: s.fixedCharges,
      previousBalance: s.previousBalance,
      otherIndividualCharges: s.otherIndividualCharges,
      photoUrl: s.photoUrl,
    };
    return {
      member: fallbackMember,
      totalMeals: s.totalMeals,
      breakfastTotal: s.breakfastTotal,
      lunchTotal: s.lunchTotal,
      dinnerTotal: s.dinnerTotal,
      guestTotal: s.guestTotal,
      mealCost: s.mealCost,
      allocatedSharedExpenses: s.allocatedSharedExpenses,
      fixedCharges: s.fixedCharges,
      individualExpenses: s.individualExpenses,
      otherIndividualCharges: s.otherIndividualCharges,
      totalBill: s.totalBill,
      totalDeposits: s.totalDeposits,
      previousBalance: s.previousBalance,
      currentBalance: s.closingBalance,
      balanceStatus: s.balanceStatus,
      dueAmount: s.dueAmount,
      creditBalance: s.creditBalance,
      marketSpentByMember: s.marketSpentByMember,
    };
  });

  return {
    month: serverSummary.month,
    totalMembers: serverSummary.totalMembers,
    activeMembers: serverSummary.activeMembers,
    totalMonthlyMeals: serverSummary.totalMonthlyMeals,
    todayMeals: serverSummary.todayMeals,
    totalMarketCost: serverSummary.totalMarketCost,
    pendingMarketCost: serverSummary.pendingMarketCost,
    approvedSharedExpenses: serverSummary.approvedSharedExpenses,
    approvedIndividualExpenses: serverSummary.approvedIndividualExpenses,
    pendingSharedExpenses: serverSummary.pendingSharedExpenses,
    totalExpenses: serverSummary.totalExpenses,
    totalApprovedExpensesAll: serverSummary.totalApprovedExpensesAll,
    totalDeposits: serverSummary.totalDeposits,
    pendingDeposits: serverSummary.pendingDeposits,
    currentMealRate: serverSummary.currentMealRate,
    totalBilledAmount: serverSummary.totalBilledAmount,
    totalDue: serverSummary.totalDue,
    totalCredit: serverSummary.totalCredit,
    openingCashBalance: serverSummary.openingCashBalance,
    closingCashBalance: serverSummary.closingCashBalance,
    currentBalance: serverSummary.closingCashBalance,
    requiresOwnerReview: serverSummary.requiresOwnerReview,
    zeroEligibleMembersWarning: serverSummary.zeroEligibleMembersWarning,
    isFinalized: serverSummary.isFinalized,
    zeroMealOverrideApproved: serverSummary.zeroMealOverrideApproved,
    memberSummaries,
  };
}

export function computeMonthlyFinancialSummary(params: {
  month: string;
  todayDate?: string;
  members: MessMember[];
  meals: MealEntry[];
  marketPurchases: MarketPurchase[];
  deposits: DepositRecord[];
  expenses: SharedExpense[];
  allocationRule: ExpenseAllocationRule;
  openingCashBalance?: number;
  isFinalized?: boolean;
  zeroMealOverrideApproved?: boolean;
}): MonthlyFinancialSummary {
  const {
    month,
    todayDate = getTodayISO(),
    members,
    meals,
    marketPurchases,
    deposits,
    expenses,
    allocationRule,
    openingCashBalance = 0,
    isFinalized = false,
    zeroMealOverrideApproved = false,
  } = params;

  const monthMeals = meals.filter((m) => m.month === month && m.status !== 'pending');
  const monthMarket = marketPurchases.filter((p) => p.month === month);
  const monthDeposits = deposits.filter((d) => d.month === month);
  const monthExpenses = expenses.filter((e) => e.month === month);

  const totalMembers = members.length;
  const activeMembers = members.filter((m) => m.status === 'active').length;

  const totalMonthlyMeals = Number(
    monthMeals.reduce((acc, m) => acc + (Number(m.totalMeals) || 0), 0).toFixed(2)
  );
  const todayMeals = Number(
    monthMeals
      .filter((m) => m.date === todayDate)
      .reduce((acc, m) => acc + (Number(m.totalMeals) || 0), 0)
      .toFixed(2)
  );

  // Market cost uses approved purchases (fallback to counting if legacy record has no status)
  const approvedMarket = monthMarket.filter((p) => !p.status || p.status === 'approved');
  const pendingMarket = monthMarket.filter((p) => p.status === 'pending');
  const totalMarketCostPaisa = approvedMarket.reduce(
    (acc, p) => acc + toPaisa(Number(p.totalPrice) || 0),
    0
  );
  const pendingMarketCostPaisa = pendingMarket.reduce(
    (acc, p) => acc + toPaisa(Number(p.totalPrice) || 0),
    0
  );

  const approvedDeposits = monthDeposits.filter((d) => !d.status || d.status === 'approved');
  const pendingDeposits = monthDeposits.filter((d) => d.status === 'pending');
  const totalDepositsPaisa = approvedDeposits.reduce(
    (acc, d) => acc + toPaisa(Number(d.amount) || 0),
    0
  );
  const pendingDepositsPaisa = pendingDeposits.reduce(
    (acc, d) => acc + toPaisa(Number(d.amount) || 0),
    0
  );

  const approvedExpenses = monthExpenses.filter((e) => e.approvalStatus === 'approved');
  const pendingExpenses = monthExpenses.filter((e) => e.approvalStatus === 'pending');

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

  const currentMealRate =
    totalMonthlyMeals > 0 ? round2(fromPaisa(totalMarketCostPaisa) / totalMonthlyMeals) : 0;
  const requiresOwnerReview = totalMonthlyMeals === 0 && totalMarketCostPaisa > 0;

  const memberMealsMap = new Map<string, number>();
  for (const m of members) {
    const sumMeals = monthMeals
      .filter((entry) => entry.memberId === m.id)
      .reduce((acc, entry) => acc + (Number(entry.totalMeals) || 0), 0);
    memberMealsMap.set(m.id, Number(sumMeals.toFixed(2)));
  }

  const eligibleMembers = members.filter((m) => {
    const hasMeals = (memberMealsMap.get(m.id) || 0) > 0;
    const leftBeforeMonth = Boolean(m.leavingDate && m.leavingDate.slice(0, 7) < month);
    const joinedAfterMonth = Boolean(m.joiningDate && m.joiningDate.slice(0, 7) > month);
    if (hasMeals) return true;
    return m.status === 'active' && !leftBeforeMonth && !joinedAfterMonth;
  });
  const eligibleMemberIds = eligibleMembers.map((m) => m.id);
  const zeroEligibleMembersWarning = approvedSharedPaisa > 0 && eligibleMemberIds.length === 0;

  const sharedByMemberPaisa = new Map<string, number>();
  for (const expense of approvedSharedExpensesList) {
    const expPaisa = toPaisa(Number(expense.amount) || 0);
    const rule = expense.sharedRuleOverride || allocationRule;
    let dist: Map<string, number>;
    if (rule === 'custom' && expense.customAllocations && expense.customAllocations.length > 0) {
      dist = new Map<string, number>();
      for (const item of expense.customAllocations) {
        dist.set(item.memberId, (dist.get(item.memberId) || 0) + toPaisa(Number(item.amount) || 0));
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

  const individualByMemberPaisa = new Map<string, number>();
  for (const expense of approvedIndividualExpensesList) {
    if (!expense.targetMemberId) continue;
    individualByMemberPaisa.set(
      expense.targetMemberId,
      (individualByMemberPaisa.get(expense.targetMemberId) || 0) +
        toPaisa(Number(expense.amount) || 0)
    );
  }

  const memberSummaries: MemberAccountSummary[] = members.map((member) => {
    const mMeals = monthMeals.filter((m) => m.memberId === member.id);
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
      mMeals.reduce((acc, m) => acc + (Number(m.guest) || 0), 0).toFixed(2)
    );

    const mealCostPaisa =
      totalMonthlyMeals > 0 ? Math.round((totalMeals * totalMarketCostPaisa) / totalMonthlyMeals) : 0;

    const allocatedSharedPaisa = sharedByMemberPaisa.get(member.id) || 0;
    const isMemberActiveInMonth =
      member.status === 'active' &&
      (!member.joiningDate || member.joiningDate.slice(0, 7) <= month) &&
      (!member.leavingDate || member.leavingDate.slice(0, 7) >= month);
    const fixedChargesPaisa = isMemberActiveInMonth
      ? toPaisa(Number(member.monthlyFixedCharge) || 0)
      : 0;
    const individualExpPaisa = individualByMemberPaisa.get(member.id) || 0;
    const otherIndividualPaisa = toPaisa(Number(member.otherIndividualCharges) || 0);

    const totalBillPaisa =
      mealCostPaisa +
      allocatedSharedPaisa +
      fixedChargesPaisa +
      individualExpPaisa +
      otherIndividualPaisa;

    const memberDepositsPaisa = approvedDeposits
      .filter((d) => d.memberId === member.id)
      .reduce((acc, d) => acc + toPaisa(Number(d.amount) || 0), 0);

    const previousBalancePaisa = toPaisa(Number(member.previousBalance) || 0);
    // Section 11.F: Closing Balance = Previous Balance + Total Bill - Deposits (+ = Due, - = Credit)
    const closingBalancePaisa = previousBalancePaisa + totalBillPaisa - memberDepositsPaisa;
    const duePaisa = closingBalancePaisa > 0 ? closingBalancePaisa : 0;
    const creditPaisa = closingBalancePaisa < 0 ? Math.abs(closingBalancePaisa) : 0;
    const balanceStatus: 'due' | 'credit' | 'settled' =
      closingBalancePaisa > 0 ? 'due' : closingBalancePaisa < 0 ? 'credit' : 'settled';

    const marketSpentPaisa = approvedMarket
      .filter((p) => p.purchasedByMemberId === member.id)
      .reduce((acc, p) => acc + toPaisa(Number(p.totalPrice) || 0), 0);

    return {
      member,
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
      currentBalance: fromPaisa(closingBalancePaisa),
      balanceStatus,
      dueAmount: fromPaisa(duePaisa),
      creditBalance: fromPaisa(creditPaisa),
      marketSpentByMember: fromPaisa(marketSpentPaisa),
    };
  });

  const totalBilledPaisa = memberSummaries.reduce((acc, s) => acc + toPaisa(s.totalBill), 0);
  const totalDuePaisa = memberSummaries.reduce((acc, s) => acc + toPaisa(s.dueAmount), 0);
  const totalCreditPaisa = memberSummaries.reduce((acc, s) => acc + toPaisa(s.creditBalance), 0);
  const totalApprovedExpensesAllPaisa =
    totalMarketCostPaisa + approvedSharedPaisa + approvedIndividualPaisa;
  const openingCashPaisa = toPaisa(openingCashBalance);
  const closingCashPaisa =
    openingCashPaisa + totalDepositsPaisa - totalApprovedExpensesAllPaisa;

  return {
    month,
    totalMembers,
    activeMembers,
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
    currentBalance: fromPaisa(closingCashPaisa),
    requiresOwnerReview,
    zeroEligibleMembersWarning,
    isFinalized,
    zeroMealOverrideApproved,
    memberSummaries,
  };
}
