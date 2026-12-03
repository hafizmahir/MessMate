import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface ISystemAdminConfig extends Document {
  _id: Types.ObjectId;
  key: 'primary_admin';
  adminUserId?: Types.ObjectId;
  activeAdminEmail: string;
  passwordClaimed: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const systemAdminConfigSchema = new Schema<ISystemAdminConfig>(
  {
    key: {
      type: String,
      enum: ['primary_admin'],
      default: 'primary_admin',
      unique: true,
      required: true,
    },
    adminUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    activeAdminEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 160,
    },
    passwordClaimed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const SystemAdminConfigModel =
  mongoose.models.SystemAdminConfig ||
  mongoose.model<ISystemAdminConfig>('SystemAdminConfig', systemAdminConfigSchema);
