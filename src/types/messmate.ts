export type UserRole = 'owner' | 'super_admin' | 'admin' | 'manager' | 'member';
export type LanguageCode = 'en' | 'bn';
export type CurrencyCode = 'BDT' | 'USD' | 'INR';
export type ExpenseAllocationRule = 'equal' | 'by_meal_count' | 'custom';
export type MemberStatus = 'active' | 'inactive';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export function isOwnerOrAdmin(role?: string | null): boolean {
  return role === 'owner' || role === 'super_admin' || role === 'admin';
}

export function isManagerOrOwner(role?: string | null): boolean {
  return isOwnerOrAdmin(role) || role === 'manager';
}

export function normalizeRoleLabel(role?: string | null): 'owner' | 'manager' | 'member' {
  if (isOwnerOrAdmin(role)) return 'owner';
  if (role === 'manager') return 'manager';
  return 'member';
}

export type MarketCategory =
  | 'Rice'
  | 'Vegetables'
  | 'Fish'
  | 'Meat'
  | 'Eggs'
  | 'Oil'
  | 'Spices'
  | 'Grocery'
  | 'Fruits'
  | 'Other';

export type DepositPaymentMethod =
  | 'Cash'
  | 'bKash'
  | 'Nagad'
  | 'Bank Transfer'
  | 'Other';

export type MarketPaymentMethod =
  | 'Cash'
  | 'bKash'
  | 'Nagad'
  | 'Bank Transfer'
  | 'Mess Fund'
  | 'Other';

export type ExpenseCategory =
  | 'Electricity'
  | 'Gas'
  | 'Water'
  | 'Internet'
  | 'Rent'
  | 'Cleaning'
  | 'Maintenance'
  | 'Household Items'
  | 'Staff Payments'
  | 'Other';

export type ExpenseApprovalStatus = 'pending' | 'approved' | 'rejected';
export type ExpenseAllocationType = 'shared' | 'individual';

export type NoticeType =
  | 'notice'
  | 'announcement'
  | 'meeting'
  | 'reminder'
  | 'market_duty';

export type MarketDutyStatus = 'pending' | 'completed';

export type AppSection =
  | 'dashboard'
  | 'members'
  | 'meals'
  | 'market'
  | 'deposits'
  | 'expenses'
  | 'meal-rate'
  | 'member-account'
  | 'monthly-closing'
  | 'market-duty'
  | 'notice-board'
  | 'reports'
  | 'settings'
  | 'user-management'
  | 'activity-logs'
  | 'feedback-chat'
  | 'my-dashboard'
  | 'my-meals'
  | 'my-deposits'
  | 'my-expenses'
  | 'my-statement'
  | 'my-notices'
  | 'my-duty'
  | 'my-feedback'
  | 'my-profile';

export const MARKET_CATEGORIES: MarketCategory[] = [
  'Rice',
  'Vegetables',
  'Fish',
  'Meat',
  'Eggs',
  'Oil',
  'Spices',
  'Grocery',
  'Fruits',
  'Other',
];

export const DEPOSIT_PAYMENT_METHODS: DepositPaymentMethod[] = [
  'Cash',
  'bKash',
  'Nagad',
  'Bank Transfer',
  'Other',
];

export const MARKET_PAYMENT_METHODS: MarketPaymentMethod[] = [
  'Mess Fund',
  'Cash',
  'bKash',
  'Nagad',
  'Bank Transfer',
  'Other',
];

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Electricity',
  'Gas',
  'Water',
  'Internet',
  'Rent',
  'Cleaning',
  'Maintenance',
  'Household Items',
  'Staff Payments',
  'Other',
];

export const NOTICE_TYPES: NoticeType[] = [
  'notice',
  'announcement',
  'meeting',
  'reminder',
  'market_duty',
];

export const FIELD_LIMITS = {
  DISPLAY_NAME_MAX: 80,
  MESS_NAME_MAX: 100,
  ADDRESS_MAX: 240,
  PHONE_MAX: 32,
  EMAIL_MAX: 160,
  EMERGENCY_MAX: 120,
  PRODUCT_NAME_MAX: 120,
  UNIT_MAX: 24,
  NOTES_MAX: 300,
  MEAL_NOTES_MAX: 240,
  DESCRIPTION_MAX: 300,
  TITLE_MAX: 120,
  MESSAGE_MAX: 500,
  PHOTO_URL_MAX: 24000,
  RECEIPT_REF_MAX: 500,
  TX_REF_MAX: 80,
  MEMBER_CODE_MAX: 24,
  ACTION_MAX: 120,
  DETAILS_MAX: 400,
} as const;

export interface MessMembershipSummary {
  messId: string;
  memberId?: string;
  role: UserRole;
  messName?: string;
  messCode?: string;
}

export type AccountStatus = 'active' | 'inactive' | 'suspended';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  address?: string;
  emergencyContact?: string;
  role: UserRole;
  accountStatus?: AccountStatus;
  messId?: string;
  memberId?: string;
  photoUrl?: string;
  language?: LanguageCode;
  setupComplete: boolean;
  messMemberships?: MessMembershipSummary[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminOverviewUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  profileImage?: string;
  globalRole?: string;
  role: UserRole;
  accountStatus: AccountStatus;
  memberId?: string;
  memberCode?: string;
  isPrimaryAdmin?: boolean;
  joinedAt?: string;
  createdAt?: unknown;
}

export interface AdminOverviewResponse {
  adminEmail: string;
  hasAdminPasswordConfigured: boolean;
  defaultMess: {
    id: string;
    name: string;
    messCode?: string;
  };
  users: AdminOverviewUser[];
  members: Array<{
    id: string;
    messId: string;
    userId?: string;
    memberCode: string;
    fullName: string;
    status: MemberStatus;
    role: UserRole;
    joiningDate: string;
    phone?: string;
    email?: string;
    monthlyFixedCharge: number;
    previousBalance: number;
  }>;
  managerRequests: ManagerRequest[];
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  phone?: string;
  address?: string;
  emergencyContact?: string;
  updatedAt?: unknown;
}

export interface MessWorkspace {
  id: string;
  name: string;
  address?: string;
  contact?: string;
  messCode?: string;
  currency: CurrencyCode;
  expenseAllocationRule: ExpenseAllocationRule;
  defaultFixedCharge: number;
  openingCashBalance: number;
  ownerUid: string;
  mealSettings?: {
    allowDecimalMeals: boolean;
    maxMealsPerTypePerDay: number;
  };
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MessAccess {
  uid: string;
  userId?: string;
  messId: string;
  role: UserRole;
  memberId?: string;
  displayName: string;
  email?: string;
  phone?: string;
  accountStatus?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MessMember {
  id: string;
  messId: string;
  memberCode: string;
  fullName: string;
  status: MemberStatus;
  role: UserRole;
  linkedUid?: string;
  userId?: string;
  joiningDate: string;
  leavingDate?: string;
  monthlyFixedCharge: number;
  previousBalance: number;
  otherIndividualCharges: number;
  photoUrl?: string;
  phone?: string;
  email?: string;
  address?: string;
  emergencyContact?: string;
  notes?: string;
  createdByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MemberPrivateContact {
  messId: string;
  memberId: string;
  email?: string;
  phone: string;
  address?: string;
  emergencyContact?: string;
  updatedAt?: unknown;
}

export interface MealEntry {
  id: string;
  messId: string;
  date: string;
  month: string;
  memberId: string;
  memberName: string;
  breakfast: number;
  lunch: number;
  dinner: number;
  guest: number;
  totalMeals: number;
  status?: 'pending' | 'approved' | 'locked';
  isLocked: boolean;
  notes?: string;
  enteredByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MarketPurchase {
  id: string;
  messId: string;
  date: string;
  month: string;
  productName: string;
  category: MarketCategory;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
  purchasedByMemberId: string;
  purchasedByName: string;
  paymentMethod: MarketPaymentMethod;
  receiptRef?: string;
  notes?: string;
  status?: ApprovalStatus;
  createdByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DepositRecord {
  id: string;
  messId: string;
  date: string;
  month: string;
  memberId: string;
  memberName: string;
  amount: number;
  paymentMethod: DepositPaymentMethod;
  transactionRef?: string;
  receivedBy: string;
  receiptNumber: string;
  notes?: string;
  status?: ApprovalStatus;
  createdByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomExpenseAllocation {
  memberId: string;
  amount: number;
}

export interface SharedExpense {
  id: string;
  messId: string;
  date: string;
  month: string;
  category: ExpenseCategory;
  amount: number;
  paidByMemberId: string;
  paidByName: string;
  description: string;
  receiptRef?: string;
  paymentMethod?: string;
  allocationType?: ExpenseAllocationType;
  sharedRuleOverride?: ExpenseAllocationRule;
  targetMemberId?: string;
  customAllocations?: CustomExpenseAllocation[];
  approvalStatus: ExpenseApprovalStatus;
  approvedByUid?: string;
  createdByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MessNotice {
  id: string;
  messId: string;
  title: string;
  message: string;
  type: NoticeType;
  dueDate?: string;
  expiresAt?: string;
  targetMemberId?: string;
  targetMemberName?: string;
  amountDue?: number;
  isResolved: boolean;
  status?: string;
  createdByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MarketDuty {
  id: string;
  messId: string;
  date: string;
  month: string;
  assignedMemberId: string;
  assignedMemberName: string;
  status: MarketDutyStatus;
  notes?: string;
  notified: boolean;
  completedAt?: unknown;
  createdByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ActivityLog {
  id: string;
  messId: string;
  actorUid: string;
  actorName: string;
  module: string;
  action: string;
  details?: string;
  recordId?: string;
  createdAt?: unknown;
}

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  notificationType:
    | 'notice'
    | 'payment'
    | 'deposit'
    | 'expense'
    | 'market_duty'
    | 'approval'
    | 'system';
  isRead: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type FeedbackRating = 'good' | 'bad';
export type FeedbackCategory =
  | 'Food Quality'
  | 'Meal Quantity'
  | 'Cleanliness'
  | 'Bazaar Quality'
  | 'Timing'
  | 'General';

export const FEEDBACK_CATEGORIES: FeedbackCategory[] = [
  'Food Quality',
  'Meal Quantity',
  'Cleanliness',
  'Bazaar Quality',
  'Timing',
  'General',
];

export interface MessFeedbackReply {
  id: string;
  senderUid: string;
  senderName: string;
  senderRole: UserRole;
  message: string;
  createdAt: string;
}

export interface MessFeedbackItem {
  id: string;
  messId: string;
  authorUid: string;
  authorMemberId?: string;
  authorName: string;
  authorRole: UserRole;
  authorPhotoUrl?: string;
  rating: FeedbackRating;
  category: FeedbackCategory;
  message: string;
  status: 'open' | 'resolved';
  replies: MessFeedbackReply[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ManagerRequestStatus = 'pending' | 'approved' | 'rejected';

export interface ManagerRequest {
  id: string;
  messId: string;
  applicantUid: string;
  applicantMemberId?: string;
  fullName: string;
  phone: string;
  email: string;
  reason?: string;
  hasPasswordSet?: boolean;
  status: ManagerRequestStatus;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewNote?: string;
  reviewedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MonthClosure {
  id: string;
  messId: string;
  month: string;
  isLocked: boolean;
  lockedByUid: string;
  notes?: string;
  totalMeals?: number;
  marketExpenses?: number;
  otherExpenses?: number;
  mealRate?: number;
  totalDeposits?: number;
  totalDue?: number;
  totalCredit?: number;
  openingCashBalance?: number;
  closingCashBalance?: number;
  zeroMealOverrideApproved?: boolean;
  finalizedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MemberAccountSummary {
  member: MessMember;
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
  currentBalance: number; // Positive = Member Due, Negative = Member Credit, 0 = Settled
  balanceStatus: 'due' | 'credit' | 'settled';
  dueAmount: number;
  creditBalance: number;
  marketSpentByMember: number;
}

export interface MonthlyFinancialSummary {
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
  currentBalance: number; // Equals closingCashBalance for Mess Cash Balance KPI
  requiresOwnerReview: boolean;
  zeroEligibleMembersWarning: boolean;
  isFinalized: boolean;
  zeroMealOverrideApproved: boolean;
  memberSummaries: MemberAccountSummary[];
}

export interface ServerComputedMemberAccount {
  memberId: string;
  memberCode: string;
  fullName: string;
  status: 'active' | 'inactive';
  role: UserRole;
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

export interface ServerComputedMonthlyFinancialSummary {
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
  memberSummaries: ServerComputedMemberAccount[];
}

export type LedgerTransactionType =
  | 'deposit_received'
  | 'expense_paid'
  | 'market_purchase_paid'
  | 'member_bill_generated'
  | 'member_payment_adjusted'
  | 'refund_issued'
  | 'credit_carried_forward'
  | 'financial_correction';

export interface LedgerEntry {
  id: string;
  messId: string;
  transactionId: string;
  memberId?: string;
  memberName?: string;
  month: string;
  transactionType: LedgerTransactionType;
  debit: number;
  credit: number;
  amount: number;
  date: string;
  description: string;
  reference?: string;
  isReversal: boolean;
  reversalOfTransactionId?: string;
  createdByName: string;
  timestamp: string;
}

export interface MonthlyClosingPreview {
  summary: ServerComputedMonthlyFinancialSummary;
  existingAccount: {
    id: string;
    status: 'open' | 'finalized';
    finalizedAt?: string;
    reopenCount: number;
    notes?: string;
  } | null;
  canFinalize: boolean;
  blockingReasons: string[];
}

export const GENERATED_AVATARS = [
  '/src/assets/images/avatar_member_one_1796098528427.jpg',
  '/src/assets/images/avatar_member_two_1796098529206.jpg',
  '/src/assets/images/avatar_member_three_1796098528249.jpg',
];

export const AUTH_DINING_IMAGE = '/src/assets/images/auth_dining_space_1796098527989.jpg';
