import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface INotice extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  title: string;
  description: string;
  noticeType: 'notice' | 'announcement' | 'meeting' | 'reminder' | 'market_duty';
  createdBy: Types.ObjectId;
  expiryDate?: string;
  dueDate?: string;
  targetMemberId?: Types.ObjectId;
  targetMemberName?: string;
  amountDue?: number;
  status: 'active' | 'resolved' | 'expired';
  createdAt: Date;
  updatedAt: Date;
}

const noticeSchema = new Schema<INotice>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    noticeType: {
      type: String,
      enum: ['notice', 'announcement', 'meeting', 'reminder', 'market_duty'],
      default: 'notice',
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    expiryDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    dueDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    targetMemberId: { type: Schema.Types.ObjectId, ref: 'Member' },
    targetMemberName: { type: String, trim: true, maxlength: 80 },
    amountDue: { type: Number, min: 0 },
    status: { type: String, enum: ['active', 'resolved', 'expired'], default: 'active' },
  },
  { timestamps: true }
);

noticeSchema.index({ messId: 1, createdAt: -1 });

export const NoticeModel = mongoose.models.Notice || mongoose.model<INotice>('Notice', noticeSchema);
