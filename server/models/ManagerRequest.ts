import mongoose, { Schema, type Document } from 'mongoose';

export type ManagerRequestStatus = 'pending' | 'approved' | 'rejected';

export interface IManagerRequest extends Document {
  messId: mongoose.Types.ObjectId;
  applicantUserId: mongoose.Types.ObjectId;
  applicantMemberId?: mongoose.Types.ObjectId;
  fullName: string;
  phone: string;
  email: string;
  reason: string;
  requestedPasswordHash?: string;
  hasRequestedPassword: boolean;
  status: ManagerRequestStatus;
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedByName?: string;
  reviewNote?: string;
  reviewedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const managerRequestSchema = new Schema<IManagerRequest>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    applicantUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    applicantMemberId: { type: Schema.Types.ObjectId, ref: 'Member' },
    fullName: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, required: true, trim: true, maxlength: 32 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 160 },
    reason: { type: String, trim: true, maxlength: 400, default: '' },
    requestedPasswordHash: { type: String, select: false },
    hasRequestedPassword: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
    },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedByName: { type: String, trim: true, maxlength: 80 },
    reviewNote: { type: String, trim: true, maxlength: 300 },
    reviewedAt: { type: Date },
  },
  { timestamps: true }
);

managerRequestSchema.index({ messId: 1, createdAt: -1 });
managerRequestSchema.index({ messId: 1, applicantUserId: 1, status: 1 });

export const ManagerRequestModel = mongoose.model<IManagerRequest>(
  'ManagerRequest',
  managerRequestSchema
);
