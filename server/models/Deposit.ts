import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IDepositHistoryItem {
  action: string;
  actorId: Types.ObjectId;
  actorName: string;
  note?: string;
  timestamp: Date;
}

export interface IDeposit extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  memberId: Types.ObjectId;
  memberName: string;
  amount: number;
  depositDate: string;
  month: string;
  paymentMethod: string;
  transactionReference?: string;
  receivedBy: string;
  receiptNumber: string;
  notes?: string;
  status: 'approved' | 'pending' | 'rejected';
  approvedBy?: Types.ObjectId;
  history: IDepositHistoryItem[];
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const depositHistorySchema = new Schema<IDepositHistoryItem>(
  {
    action: { type: String, required: true, trim: true, maxlength: 80 },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    actorName: { type: String, required: true, trim: true, maxlength: 80 },
    note: { type: String, trim: true, maxlength: 240 },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const depositSchema = new Schema<IDeposit>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    memberId: { type: Schema.Types.ObjectId, ref: 'Member', required: true, index: true },
    memberName: { type: String, required: true, trim: true, maxlength: 80 },
    amount: { type: Number, required: true, min: 0.01 },
    depositDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
    paymentMethod: { type: String, required: true, trim: true, maxlength: 40 },
    transactionReference: { type: String, trim: true, maxlength: 80 },
    receivedBy: { type: String, required: true, trim: true, maxlength: 80 },
    receiptNumber: { type: String, required: true, trim: true, maxlength: 60 },
    notes: { type: String, trim: true, maxlength: 300 },
    status: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'approved' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    history: { type: [depositHistorySchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

depositSchema.index({ messId: 1, receiptNumber: 1 }, { unique: true });
depositSchema.index(
  { messId: 1, transactionReference: 1 },
  {
    unique: true,
    partialFilterExpression: {
      transactionReference: { $exists: true, $type: 'string', $gt: '' },
    },
  }
);
depositSchema.index({ messId: 1, month: 1, depositDate: -1 });

export const DepositModel =
  mongoose.models.Deposit || mongoose.model<IDeposit>('Deposit', depositSchema);
