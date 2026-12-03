import assert from 'node:assert/strict';
import test from 'node:test';
import { computeMonthlyFinancialSummary, formatCurrency } from '../src/utils/calculations.ts';
import type {
  DepositRecord,
  MarketPurchase,
  MealEntry,
  MessMember,
  SharedExpense,
} from '../src/types/messmate.ts';

function makeMembers(): MessMember[] {
  return [
    {
      id: 'm1',
      messId: 'mess1',
      memberCode: 'M001',
      fullName: 'Arif Rahman',
      status: 'active',
      role: 'owner',
      joiningDate: '2025-01-01',
      monthlyFixedCharge: 500,
      previousBalance: 200, // +200 previous due
      otherIndividualCharges: 0,
    },
    {
      id: 'm2',
      messId: 'mess1',
      memberCode: 'M002',
      fullName: 'Sadia Islam',
      status: 'active',
      role: 'manager',
      joiningDate: '2025-01-01',
      monthlyFixedCharge: 500,
      previousBalance: -300, // -300 previous credit
      otherIndividualCharges: 50,
    },
    {
      id: 'm3',
      messId: 'mess1',
      memberCode: 'M003',
      fullName: 'Tanvir Hasan',
      status: 'active',
      role: 'member',
      joiningDate: '2025-01-01',
      monthlyFixedCharge: 500,
      previousBalance: 0,
      otherIndividualCharges: 0,
    },
  ];
}

test('calculates meal rate, shared splits, individual bills, +Due/-Credit balances, and cash flow accurately', () => {
  const month = '2026-04';
  const members = makeMembers();

  const meals: MealEntry[] = [
    {
      id: 'meal1',
      messId: 'mess1',
      date: '2026-04-05',
      month,
      memberId: 'm1',
      memberName: 'Arif Rahman',
      breakfast: 0.5,
      lunch: 1,
      dinner: 1,
      guest: 0,
      totalMeals: 2.5,
      status: 'approved',
      isLocked: false,
    },
    {
      id: 'meal2',
      messId: 'mess1',
      date: '2026-04-05',
      month,
      memberId: 'm2',
      memberName: 'Sadia Islam',
      breakfast: 0.5,
      lunch: 1,
      dinner: 0,
      guest: 0,
      totalMeals: 1.5,
      status: 'approved',
      isLocked: false,
    },
    {
      id: 'meal3',
      messId: 'mess1',
      date: '2026-04-05',
      month,
      memberId: 'm3',
      memberName: 'Tanvir Hasan',
      breakfast: 1,
      lunch: 1,
      dinner: 1,
      guest: 1,
      totalMeals: 4,
      status: 'locked',
      isLocked: true,
    },
    {
      id: 'meal_pending',
      messId: 'mess1',
      date: '2026-04-06',
      month,
      memberId: 'm3',
      memberName: 'Tanvir Hasan',
      breakfast: 1,
      lunch: 1,
      dinner: 0,
      guest: 0,
      totalMeals: 2,
      status: 'pending', // Pending meal must NOT count
      isLocked: false,
    },
  ];

  const marketPurchases: MarketPurchase[] = [
    {
      id: 'mkt1',
      messId: 'mess1',
      date: '2026-04-05',
      month,
      productName: 'Rice & Fish',
      category: 'Rice',
      quantity: 10,
      unit: 'kg',
      unitPrice: 120,
      totalPrice: 1200,
      purchasedByMemberId: 'm1',
      purchasedByName: 'Arif Rahman',
      paymentMethod: 'Mess Fund',
      status: 'approved',
    },
    {
      id: 'mkt_pending',
      messId: 'mess1',
      date: '2026-04-06',
      month,
      productName: 'Pending Beef',
      category: 'Meat',
      quantity: 2,
      unit: 'kg',
      unitPrice: 800,
      totalPrice: 1600,
      purchasedByMemberId: 'm2',
      purchasedByName: 'Sadia Islam',
      paymentMethod: 'Cash',
      status: 'pending', // Must NOT count
    },
    {
      id: 'mkt_rejected',
      messId: 'mess1',
      date: '2026-04-06',
      month,
      productName: 'Rejected Snacks',
      category: 'Other',
      quantity: 1,
      unit: 'pcs',
      unitPrice: 500,
      totalPrice: 500,
      purchasedByMemberId: 'm3',
      purchasedByName: 'Tanvir Hasan',
      paymentMethod: 'Cash',
      status: 'rejected', // Must NOT count
    },
  ];

  const expenses: SharedExpense[] = [
    {
      id: 'exp1',
      messId: 'mess1',
      date: '2026-04-07',
      month,
      category: 'Electricity',
      amount: 100, // Equal split across 3 members => 33.34, 33.33, 33.33
      paidByMemberId: 'm1',
      paidByName: 'Arif Rahman',
      description: 'DESCO Bill',
      allocationType: 'shared',
      approvalStatus: 'approved',
    },
    {
      id: 'exp2',
      messId: 'mess1',
      date: '2026-04-08',
      month,
      category: 'Gas',
      amount: 800, // By meal count: 2.5/8=250, 1.5/8=150, 4/8=400
      paidByMemberId: 'm2',
      paidByName: 'Sadia Islam',
      description: 'Cylinder Gas',
      allocationType: 'shared',
      sharedRuleOverride: 'by_meal_count',
      approvalStatus: 'approved',
    },
    {
      id: 'exp3',
      messId: 'mess1',
      date: '2026-04-09',
      month,
      category: 'Maintenance',
      amount: 300, // Custom split
      paidByMemberId: 'm1',
      paidByName: 'Arif Rahman',
      description: 'Custom room repair',
      allocationType: 'shared',
      sharedRuleOverride: 'custom',
      customAllocations: [
        { memberId: 'm1', amount: 100 },
        { memberId: 'm2', amount: 100 },
        { memberId: 'm3', amount: 100 },
      ],
      approvalStatus: 'approved',
    },
    {
      id: 'exp_ind',
      messId: 'mess1',
      date: '2026-04-10',
      month,
      category: 'Other',
      amount: 250, // Strictly billed to m3
      paidByMemberId: 'm1',
      paidByName: 'Arif Rahman',
      description: 'Spare room key replacement',
      allocationType: 'individual',
      targetMemberId: 'm3',
      approvalStatus: 'approved',
    },
    {
      id: 'exp_pending',
      messId: 'mess1',
      date: '2026-04-11',
      month,
      category: 'Internet',
      amount: 1000,
      paidByMemberId: 'm2',
      paidByName: 'Sadia Islam',
      description: 'Pending ISP bill',
      allocationType: 'shared',
      approvalStatus: 'pending',
    },
  ];

  const deposits: DepositRecord[] = [
    {
      id: 'dep1',
      messId: 'mess1',
      date: '2026-04-02',
      month,
      memberId: 'm1',
      memberName: 'Arif Rahman',
      amount: 1000,
      paymentMethod: 'bKash',
      receivedBy: 'Arif Rahman',
      receiptNumber: 'RCP-001',
      status: 'approved',
    },
    {
      id: 'dep2',
      messId: 'mess1',
      date: '2026-04-03',
      month,
      memberId: 'm2',
      memberName: 'Sadia Islam',
      amount: 2000,
      paymentMethod: 'Cash',
      receivedBy: 'Arif Rahman',
      receiptNumber: 'RCP-002',
      status: 'approved',
    },
    {
      id: 'dep_pending',
      messId: 'mess1',
      date: '2026-04-04',
      month,
      memberId: 'm3',
      memberName: 'Tanvir Hasan',
      amount: 5000,
      paymentMethod: 'Nagad',
      receivedBy: 'Arif Rahman',
      receiptNumber: 'RCP-003',
      status: 'pending', // Must NOT count
    },
  ];

  const summary = computeMonthlyFinancialSummary({
    month,
    todayDate: '2026-04-05',
    members,
    meals,
    marketPurchases,
    deposits,
    expenses,
    allocationRule: 'equal',
    openingCashBalance: 1000,
  });

  // Total meals = 2.5 + 1.5 + 4 = 8; Approved market = 1200 => Meal Rate = 150
  assert.equal(summary.totalMonthlyMeals, 8);
  assert.equal(summary.todayMeals, 8);
  assert.equal(summary.totalMarketCost, 1200);
  assert.equal(summary.pendingMarketCost, 1600);
  assert.equal(summary.currentMealRate, 150);
  assert.equal(summary.requiresOwnerReview, false);

  // Expenses: Shared = 100 + 800 + 300 = 1200; Individual = 250; Total Paid Out = 1200 + 1200 + 250 = 2650
  assert.equal(summary.approvedSharedExpenses, 1200);
  assert.equal(summary.approvedIndividualExpenses, 250);
  assert.equal(summary.totalApprovedExpensesAll, 2650);
  assert.equal(summary.totalDeposits, 3000);
  assert.equal(summary.pendingDeposits, 5000);

  // Opening 1000 + Deposits 3000 - Paid Expenses 2650 = 1350
  assert.equal(summary.closingCashBalance, 1350);

  // Verify shared expense split sums exactly to 1200 without rounding drift
  const sumShared = Number(
    summary.memberSummaries
      .reduce((acc, s) => acc + s.allocatedSharedExpenses, 0)
      .toFixed(2)
  );
  assert.equal(sumShared, 1200);

  const m1 = summary.memberSummaries.find((s) => s.member.id === 'm1')!;
  const m2 = summary.memberSummaries.find((s) => s.member.id === 'm2')!;
  const m3 = summary.memberSummaries.find((s) => s.member.id === 'm3')!;

  // m1: mealCost 375 + shared (33.34 + 250 + 100 = 383.34) + fixed 500 = 1258.34; prev +200, dep 1000 => +458.34 Due
  assert.equal(m1.mealCost, 375);
  assert.equal(m1.allocatedSharedExpenses, 383.34);
  assert.equal(m1.totalBill, 1258.34);
  assert.equal(m1.currentBalance, 458.34);
  assert.equal(m1.balanceStatus, 'due');
  assert.equal(m1.dueAmount, 458.34);
  assert.equal(m1.creditBalance, 0);

  // m2: mealCost 225 + shared (33.33 + 150 + 100 = 283.33) + fixed 500 + other 50 = 1058.33; prev -300, dep 2000 => -1241.67 Credit
  assert.equal(m2.mealCost, 225);
  assert.equal(m2.allocatedSharedExpenses, 283.33);
  assert.equal(m2.totalBill, 1058.33);
  assert.equal(m2.currentBalance, -1241.67);
  assert.equal(m2.balanceStatus, 'credit');
  assert.equal(m2.dueAmount, 0);
  assert.equal(m2.creditBalance, 1241.67);

  // m3: mealCost 600 + shared (33.33 + 400 + 100 = 533.33) + fixed 500 + indiv 250 = 1883.33; prev 0, dep 0 => +1883.33 Due
  assert.equal(m3.mealCost, 600);
  assert.equal(m3.individualExpenses, 250);
  assert.equal(m3.totalBill, 1883.33);
  assert.equal(m3.currentBalance, 1883.33);
  assert.equal(m3.balanceStatus, 'due');
});

test('guards zero total meals when approved market purchases exist', () => {
  const members = makeMembers();
  const marketPurchases: MarketPurchase[] = [
    {
      id: 'mkt1',
      messId: 'mess1',
      date: '2026-04-02',
      month: '2026-04',
      productName: 'Stocked Oil',
      category: 'Oil',
      quantity: 5,
      unit: 'ltr',
      unitPrice: 180,
      totalPrice: 900,
      purchasedByMemberId: 'm1',
      purchasedByName: 'Arif Rahman',
      paymentMethod: 'Mess Fund',
      status: 'approved',
    },
  ];

  const summary = computeMonthlyFinancialSummary({
    month: '2026-04',
    members,
    meals: [],
    marketPurchases,
    deposits: [],
    expenses: [],
    allocationRule: 'equal',
  });

  assert.equal(summary.totalMonthlyMeals, 0);
  assert.equal(summary.currentMealRate, 0);
  assert.equal(summary.requiresOwnerReview, true);
});

test('excludes inactive members who left prior to target month from equal splits and fixed charges', () => {
  const members: MessMember[] = [
    ...makeMembers(),
    {
      id: 'm4',
      messId: 'mess1',
      memberCode: 'M004',
      fullName: 'Departed Member',
      status: 'inactive',
      role: 'member',
      joiningDate: '2025-01-01',
      leavingDate: '2026-03-20',
      monthlyFixedCharge: 500,
      previousBalance: 0,
      otherIndividualCharges: 0,
    },
  ];

  const expenses: SharedExpense[] = [
    {
      id: 'exp1',
      messId: 'mess1',
      date: '2026-04-05',
      month: '2026-04',
      category: 'Internet',
      amount: 900,
      paidByMemberId: 'm1',
      paidByName: 'Arif Rahman',
      description: 'Wi-Fi',
      allocationType: 'shared',
      approvalStatus: 'approved',
    },
  ];

  const summary = computeMonthlyFinancialSummary({
    month: '2026-04',
    members,
    meals: [],
    marketPurchases: [],
    deposits: [],
    expenses,
    allocationRule: 'equal',
  });

  const m4 = summary.memberSummaries.find((s) => s.member.id === 'm4')!;
  assert.equal(m4.allocatedSharedExpenses, 0);
  assert.equal(m4.fixedCharges, 0);
  assert.equal(m4.totalBill, 0);
  const m1 = summary.memberSummaries.find((s) => s.member.id === 'm1')!;
  assert.equal(m1.allocatedSharedExpenses, 300);
});

test('flags zeroEligibleMembersWarning when shared expenses exist with no eligible members', () => {
  const expenses: SharedExpense[] = [
    {
      id: 'exp1',
      messId: 'mess1',
      date: '2026-04-05',
      month: '2026-04',
      category: 'Rent',
      amount: 3000,
      paidByMemberId: 'm1',
      paidByName: 'Arif Rahman',
      description: 'Flat Rent',
      allocationType: 'shared',
      approvalStatus: 'approved',
    },
  ];

  const summary = computeMonthlyFinancialSummary({
    month: '2026-04',
    members: [],
    meals: [],
    marketPurchases: [],
    deposits: [],
    expenses,
    allocationRule: 'equal',
  });

  assert.equal(summary.zeroEligibleMembersWarning, true);
});

test('formats currencies consistently for positive and negative balances', () => {
  assert.equal(formatCurrency(1250.5, 'BDT'), '৳1,250.50');
  assert.equal(formatCurrency(-450, 'BDT'), '-৳450.00');
  assert.equal(formatCurrency(99.9, 'USD'), '$99.90');
  assert.equal(formatCurrency(-10, 'INR'), '-₹10.00');
});
