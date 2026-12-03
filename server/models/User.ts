import mongoose, { Schema, type Document, type Types } from 'mongoose';

export type GlobalUserRole = 'super_admin' | 'owner' | 'manager' | 'member';
export type MessMembershipRole = 'owner' | 'manager' | 'member';
export type AccountStatus = 'active' | 'inactive' | 'suspended';

export interface IMessMembership {
  messId: Types.ObjectId;
  memberId?: Types.ObjectId;
  role: MessMembershipRole;
  joinedAt: Date;
}

export interface IUser extends Document {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone: string;
  passwordHash?: string;
  authProvider?: 'local' | 'google';
  firebaseUid?: string;
  profileImage?: string;
  role: GlobalUserRole;
  accountStatus: AccountStatus;
  messMemberships: IMessMembership[];
  activeMessId?: Types.ObjectId;
  preferredLanguage: 'en' | 'bn';
  emailVerified: boolean;
  refreshTokenHash?: string;
  resetPasswordTokenHash?: string;
  resetPasswordExpiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const messMembershipSchema = new Schema<IMessMembership>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true },
    memberId: { type: Schema.Types.ObjectId, ref: 'Member' },
    role: { type: String, enum: ['owner', 'manager', 'member'], default: 'member', required: true },
    joinedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 160 },
    phone: { type: String, default: '', trim: true, maxlength: 32 },
    passwordHash: { type: String, required: false, select: false },
    authProvider: { type: String, enum: ['local', 'google'], default: 'local' },
    firebaseUid: { type: String, trim: true, maxlength: 128 },
    profileImage: { type: String, trim: true, maxlength: 25000 },
    role: { type: String, enum: ['super_admin', 'owner', 'manager', 'member'], default: 'member' },
    accountStatus: { type: String, enum: ['active', 'inactive', 'suspended'], default: 'active' },
    messMemberships: { type: [messMembershipSchema], default: [] },
    activeMessId: { type: Schema.Types.ObjectId, ref: 'Mess' },
    preferredLanguage: { type: String, enum: ['en', 'bn'], default: 'en' },
    emailVerified: { type: Boolean, default: true },
    refreshTokenHash: { type: String, select: false },
    resetPasswordTokenHash: { type: String, select: false },
    resetPasswordExpiresAt: { type: Date, select: false },
  },
  { timestamps: true }
);

userSchema.index({ 'messMemberships.messId': 1 });

export const UserModel = mongoose.models.User || mongoose.model<IUser>('User', userSchema);
