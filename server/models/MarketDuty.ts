import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IMarketDuty extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  memberId: Types.ObjectId;
  memberName: string;
  dutyDate: string;
  month: string;
  dutyDescription?: string;
  status: 'pending' | 'completed';
  notified: boolean;
  assignedBy: Types.ObjectId;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const marketDutySchema = new Schema<IMarketDuty>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    memberId: { type: Schema.Types.ObjectId, ref: 'Member', required: true, index: true },
    memberName: { type: String, required: true, trim: true, maxlength: 80 },
    dutyDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
    dutyDescription: { type: String, trim: true, maxlength: 300 },
    status: { type: String, enum: ['pending', 'completed'], default: 'pending' },
    notified: { type: Boolean, default: false },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    completedAt: { type: Date },
  },
  { timestamps: true }
);

marketDutySchema.index({ messId: 1, dutyDate: 1 });

export const MarketDutyModel =
  mongoose.models.MarketDuty || mongoose.model<IMarketDuty>('MarketDuty', marketDutySchema);
