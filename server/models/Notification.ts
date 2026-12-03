import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface INotification extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  message: string;
  notificationType: 'notice' | 'payment' | 'market_duty' | 'approval' | 'system';
  isRead: boolean;
  createdAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    message: { type: String, required: true, trim: true, maxlength: 400 },
    notificationType: {
      type: String,
      enum: ['notice', 'payment', 'market_duty', 'approval', 'system'],
      default: 'system',
    },
    isRead: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

notificationSchema.index({ userId: 1, messId: 1, createdAt: -1 });

export const NotificationModel =
  mongoose.models.Notification ||
  mongoose.model<INotification>('Notification', notificationSchema);
