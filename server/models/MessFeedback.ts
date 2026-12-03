import mongoose, { Schema, type Document } from 'mongoose';

export interface IMessFeedbackReply {
  id: string;
  senderUid: string;
  senderName: string;
  senderRole: 'owner' | 'super_admin' | 'admin' | 'manager' | 'member';
  message: string;
  createdAt: string;
}

export interface IMessFeedback extends Document {
  messId: mongoose.Types.ObjectId;
  authorUid: string;
  authorMemberId?: string;
  authorName: string;
  authorRole: 'owner' | 'super_admin' | 'admin' | 'manager' | 'member';
  authorPhotoUrl?: string;
  rating: 'good' | 'bad';
  category: 'Food Quality' | 'Meal Quantity' | 'Cleanliness' | 'Bazaar Quality' | 'Timing' | 'General';
  message: string;
  status: 'open' | 'resolved';
  replies: IMessFeedbackReply[];
  createdAt: Date;
  updatedAt: Date;
}

const ReplySchema = new Schema<IMessFeedbackReply>(
  {
    id: { type: String, required: true },
    senderUid: { type: String, required: true },
    senderName: { type: String, required: true, trim: true, maxlength: 80 },
    senderRole: {
      type: String,
      enum: ['owner', 'super_admin', 'admin', 'manager', 'member'],
      default: 'member',
    },
    message: { type: String, required: true, trim: true, maxlength: 500 },
    createdAt: { type: String, required: true },
  },
  { _id: false }
);

const MessFeedbackSchema = new Schema<IMessFeedback>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    authorUid: { type: String, required: true, trim: true },
    authorMemberId: { type: String, trim: true },
    authorName: { type: String, required: true, trim: true, maxlength: 80 },
    authorRole: {
      type: String,
      enum: ['owner', 'super_admin', 'admin', 'manager', 'member'],
      default: 'member',
    },
    authorPhotoUrl: { type: String, trim: true, maxlength: 24000 },
    rating: { type: String, enum: ['good', 'bad'], required: true },
    category: {
      type: String,
      enum: ['Food Quality', 'Meal Quantity', 'Cleanliness', 'Bazaar Quality', 'Timing', 'General'],
      default: 'Food Quality',
    },
    message: { type: String, required: true, trim: true, maxlength: 500 },
    status: { type: String, enum: ['open', 'resolved'], default: 'open' },
    replies: { type: [ReplySchema], default: [] },
  },
  { timestamps: true }
);

MessFeedbackSchema.index({ messId: 1, createdAt: -1 });

export const MessFeedbackModel = mongoose.model<IMessFeedback>('MessFeedback', MessFeedbackSchema);
