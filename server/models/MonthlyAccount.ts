import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IMemberAccountSnapshot {
  memberId: Types.ObjectId;
  memberCode: string;
  fullName: string;
  totalMeals: number;
  mealCost: number;
  allocatedSharedExpenses: number;
  fixedCharges: number;
  individualExpenses: number;
  otherIndividualCharges: number;
  totalBill: number;
  totalDeposits: number;
  previousBalance: number;
  closingBalance: number;
  dueAmount: number;
  creditBalance: number;
}

export interface IMonthlyAccount extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  month: number;
  year: number;
  monthKey: string;
  totalMeals: number;
  totalMarketCost: number;
  totalSharedExpenses: number;
  totalIndividualExpenses: number;
  totalDeposits: number;
  mealRate: number;
  memberAccounts: IMemberAccountSnapshot[];
  totalDue: number;
  totalCredit: number;
  openingCashBalance: number;
  closingCashBalance: number;
  status: 'open' | 'finalized';
  zeroMealOverrideApproved: boolean;
  reopenCount?: number;
  notes?: string;
  finalizedBy?: Types.ObjectId;
  finalizedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const memberAccountSnapshotSchema = new Schema<IMemberAccountSnapshot>(
  {
    memberId: { type: Schema.Types.ObjectId, ref: 'Member', required: true },
    memberCode: { type: String, required: true },
    fullName: { type: String, required: true },
    totalMeals: { type: Number, required: true },
    mealCost: { type: Number, required: true },
    allocatedSharedExpenses: { type: Number, required: true },
    fixedCharges: { type: Number, required: true },
    individualExpenses: { type: Number, required: true },
    otherIndividualCharges: { type: Number, required: true },
    totalBill: { type: Number, required: true },
    totalDeposits: { type: Number, required: true },
    previousBalance: { type: Number, required: true },
    closingBalance: { type: Number, required: true },
    dueAmount: { type: Number, required: true },
    creditBalance: { type: Number, required: true },
  },
  { _id: false }
);

const monthlyAccountSchema = new Schema<IMonthlyAccount>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    month: { type: Number, required: true, min: 1, max: 12 },
    year: { type: Number, required: true, min: 2020, max: 2100 },
    monthKey: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    totalMeals: { type: Number, default: 0 },
    totalMarketCost: { type: Number, default: 0 },
    totalSharedExpenses: { type: Number, default: 0 },
    totalIndividualExpenses: { type: Number, default: 0 },
    totalDeposits: { type: Number, default: 0 },
    mealRate: { type: Number, default: 0 },
    memberAccounts: { type: [memberAccountSnapshotSchema], default: [] },
    totalDue: { type: Number, default: 0 },
    totalCredit: { type: Number, default: 0 },
    openingCashBalance: { type: Number, default: 0 },
    closingCashBalance: { type: Number, default: 0 },
    status: { type: String, enum: ['open', 'finalized'], default: 'open' },
    zeroMealOverrideApproved: { type: Boolean, default: false },
    reopenCount: { type: Number, default: 0 },
    notes: { type: String, trim: true, maxlength: 300 },
    finalizedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    finalizedAt: { type: Date },
  },
  { timestamps: true }
);

monthlyAccountSchema.index({ messId: 1, monthKey: 1 }, { unique: true });

export const MonthlyAccountModel =
  mongoose.models.MonthlyAccount ||
  mongoose.model<IMonthlyAccount>('MonthlyAccount', monthlyAccountSchema);
