import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IActivityLog extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  userId: Types.ObjectId;
  actorName: string;
  action: string;
  module: string;
  recordId?: string;
  previousValue?: unknown;
  newValue?: unknown;
  details?: string;
  timestamp: Date;
  ipAddress?: string;
}

const activityLogSchema = new Schema<IActivityLog>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    actorName: { type: String, required: true, trim: true, maxlength: 80 },
    action: { type: String, required: true, trim: true, maxlength: 120 },
    module: { type: String, required: true, trim: true, maxlength: 40 },
    recordId: { type: String, trim: true, maxlength: 80 },
    previousValue: { type: Schema.Types.Mixed },
    newValue: { type: Schema.Types.Mixed },
    details: { type: String, trim: true, maxlength: 400 },
    timestamp: { type: Date, default: Date.now, index: true },
    ipAddress: { type: String, trim: true, maxlength: 64 },
  },
  { timestamps: false }
);

activityLogSchema.index({ messId: 1, timestamp: -1 });

export const ActivityLogModel =
  mongoose.models.ActivityLog || mongoose.model<IActivityLog>('ActivityLog', activityLogSchema);
