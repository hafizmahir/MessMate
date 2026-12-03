import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IMember extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  userId?: Types.ObjectId;
  fullName: string;
  memberCode: string;
  phone: string;
  email?: string;
  address?: string;
  joiningDate: string;
  leavingDate?: string;
  status: 'active' | 'inactive';
  role: 'owner' | 'manager' | 'member';
  emergencyContact?: string;
  openingBalance: number;
  monthlyFixedCharge: number;
  otherIndividualCharges: number;
  photoUrl?: string;
  notes?: string;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const memberSchema = new Schema<IMember>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    fullName: { type: String, required: true, trim: true, maxlength: 80 },
    memberCode: { type: String, required: true, trim: true, maxlength: 24 },
    phone: { type: String, required: true, trim: true, maxlength: 32 },
    email: { type: String, trim: true, lowercase: true, maxlength: 160 },
    address: { type: String, trim: true, maxlength: 240 },
    joiningDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    leavingDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    role: { type: String, enum: ['owner', 'manager', 'member'], default: 'member' },
    emergencyContact: { type: String, trim: true, maxlength: 120 },
    openingBalance: { type: Number, default: 0 },
    monthlyFixedCharge: { type: Number, default: 0, min: 0 },
    otherIndividualCharges: { type: Number, default: 0, min: 0 },
    photoUrl: { type: String, trim: true, maxlength: 25000 },
    notes: { type: String, trim: true, maxlength: 300 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

memberSchema.index({ messId: 1, memberCode: 1 }, { unique: true });
memberSchema.index({ messId: 1, userId: 1 });

export const MemberModel = mongoose.models.Member || mongoose.model<IMember>('Member', memberSchema);
