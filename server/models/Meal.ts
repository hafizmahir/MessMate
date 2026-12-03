import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IMealAuditItem {
  editedBy: Types.ObjectId;
  editedByName: string;
  editedAt: Date;
  previousTotalMeals: number;
  newTotalMeals: number;
  reason?: string;
}

export interface IMeal extends Document {
  _id: Types.ObjectId;
  messId: Types.ObjectId;
  memberId: Types.ObjectId;
  memberName: string;
  date: string;
  month: string;
  breakfast: number;
  lunch: number;
  dinner: number;
  guestMeal: number;
  totalMeals: number;
  notes?: string;
  status: 'approved' | 'pending' | 'locked';
  auditHistory: IMealAuditItem[];
  createdBy: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const mealAuditSchema = new Schema<IMealAuditItem>(
  {
    editedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    editedByName: { type: String, required: true, trim: true, maxlength: 80 },
    editedAt: { type: Date, default: Date.now },
    previousTotalMeals: { type: Number, required: true },
    newTotalMeals: { type: Number, required: true },
    reason: { type: String, trim: true, maxlength: 240 },
  },
  { _id: false }
);

const mealSchema = new Schema<IMeal>(
  {
    messId: { type: Schema.Types.ObjectId, ref: 'Mess', required: true, index: true },
    memberId: { type: Schema.Types.ObjectId, ref: 'Member', required: true, index: true },
    memberName: { type: String, required: true, trim: true, maxlength: 80 },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
    breakfast: { type: Number, default: 0, min: 0 },
    lunch: { type: Number, default: 0, min: 0 },
    dinner: { type: Number, default: 0, min: 0 },
    guestMeal: { type: Number, default: 0, min: 0 },
    totalMeals: { type: Number, default: 0, min: 0 },
    notes: { type: String, trim: true, maxlength: 240 },
    status: { type: String, enum: ['approved', 'pending', 'locked'], default: 'approved' },
    auditHistory: { type: [mealAuditSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

mealSchema.index({ messId: 1, memberId: 1, date: 1 }, { unique: true });
mealSchema.index({ messId: 1, month: 1, date: -1 });

export const MealModel = mongoose.models.Meal || mongoose.model<IMeal>('Meal', mealSchema);
