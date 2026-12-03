import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IMarketPurchase extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  purchaseDate: string;
  month: string;
  itemName: string;
  category: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
  purchasedBy: Types.ObjectId;
  purchasedByName: string;
  receiptImage?: string;
  paymentMethod: string;
  description?: string;
  status: 'approved' | 'pending' | 'rejected';
  approvedBy?: Types.ObjectId;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const marketPurchaseSchema = new Schema<IMarketPurchase>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    purchaseDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
    itemName: { type: String, required: true, trim: true, maxlength: 120 },
    category: { type: String, required: true, trim: true, maxlength: 60 },
    quantity: { type: Number, required: true, min: 0.01 },
    unit: { type: String, required: true, trim: true, maxlength: 24 },
    unitPrice: { type: Number, required: true, min: 0 },
    totalPrice: { type: Number, required: true, min: 0 },
    purchasedBy: { type: Schema.Types.ObjectId, ref: 'Member', required: true },
    purchasedByName: { type: String, required: true, trim: true, maxlength: 80 },
    receiptImage: { type: String, trim: true, maxlength: 500 },
    paymentMethod: { type: String, required: true, trim: true, maxlength: 40 },
    description: { type: String, trim: true, maxlength: 300 },
    status: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'approved' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

marketPurchaseSchema.index({ messId: 1, month: 1, purchaseDate: -1 });

export const MarketPurchaseModel =
  mongoose.models.MarketPurchase ||
  mongoose.model<IMarketPurchase>('MarketPurchase', marketPurchaseSchema);
