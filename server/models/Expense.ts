import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface ICustomExpenseAllocation {
  memberId: Types.ObjectId;
  amount: number;
}

export interface IExpense extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  category: string;
  description: string;
  amount: number;
  expenseDate: string;
  month: string;
  paidBy: Types.ObjectId;
  paidByName: string;
  receiptImage?: string;
  paymentMethod: string;
  allocationType: 'shared' | 'individual';
  sharedRuleOverride?: 'equal' | 'by_meal_count' | 'custom';
  targetMemberId?: Types.ObjectId;
  customAllocations: ICustomExpenseAllocation[];
  status: 'approved' | 'pending' | 'rejected';
  approvedBy?: Types.ObjectId;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const customAllocationSchema = new Schema<ICustomExpenseAllocation>(
  {
    memberId: { type: Schema.Types.ObjectId, ref: 'Member', required: true },
    amount: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const expenseSchema = new Schema<IExpense>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    category: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    amount: { type: Number, required: true, min: 0.01 },
    expenseDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
    paidBy: { type: Schema.Types.ObjectId, ref: 'Member', required: true },
    paidByName: { type: String, required: true, trim: true, maxlength: 80 },
    receiptImage: { type: String, trim: true, maxlength: 500 },
    paymentMethod: { type: String, default: 'Mess Fund', trim: true, maxlength: 40 },
    allocationType: { type: String, enum: ['shared', 'individual'], default: 'shared' },
    sharedRuleOverride: { type: String, enum: ['equal', 'by_meal_count', 'custom'] },
    targetMemberId: { type: Schema.Types.ObjectId, ref: 'Member' },
    customAllocations: { type: [customAllocationSchema], default: [] },
    status: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'pending' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

expenseSchema.index({ messId: 1, month: 1, expenseDate: -1 });

export const ExpenseModel =
  mongoose.models.Expense || mongoose.model<IExpense>('Expense', expenseSchema);
