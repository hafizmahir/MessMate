import mongoose, { Schema, type Document, type Types } from 'mongoose';

export type LedgerTransactionType =
  | 'deposit_received'
  | 'expense_paid'
  | 'market_purchase_paid'
  | 'member_bill_generated'
  | 'member_payment_adjusted'
  | 'refund_issued'
  | 'credit_carried_forward'
  | 'financial_correction';

export interface ILedgerEntry extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  transactionId: string;
  idempotencyKey?: string;
  memberId?: Types.ObjectId;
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
  createdBy: Types.ObjectId;
  createdByName: string;
  timestamp: Date;
}

const ledgerSchema = new Schema<ILedgerEntry>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    transactionId: { type: String, required: true, trim: true, maxlength: 80 },
    idempotencyKey: { type: String, trim: true, maxlength: 140 },
    memberId: { type: Schema.Types.ObjectId, ref: 'Member', index: true },
    memberName: { type: String, trim: true, maxlength: 80 },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
    transactionType: {
      type: String,
      required: true,
      enum: [
        'deposit_received',
        'expense_paid',
        'market_purchase_paid',
        'member_bill_generated',
        'member_payment_adjusted',
        'refund_issued',
        'credit_carried_forward',
        'financial_correction',
      ],
    },
    debit: { type: Number, required: true, min: 0, default: 0 },
    credit: { type: Number, required: true, min: 0, default: 0 },
    amount: { type: Number, required: true, min: 0, default: 0 },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    reference: { type: String, trim: true, maxlength: 120 },
    isReversal: { type: Boolean, default: false },
    reversalOfTransactionId: { type: String, trim: true, maxlength: 80 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true, trim: true, maxlength: 80 },
    timestamp: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

ledgerSchema.index({ messId: 1, transactionId: 1 }, { unique: true });
ledgerSchema.index(
  { messId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: { $exists: true, $type: 'string', $gt: '' },
    },
  }
);
ledgerSchema.index({ messId: 1, month: 1, timestamp: -1 });

export const LedgerModel =
  mongoose.models.Ledger || mongoose.model<ILedgerEntry>('Ledger', ledgerSchema);
