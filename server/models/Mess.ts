import mongoose, { Schema, type Document, type Types } from 'mongoose';

export type MessCurrency = 'BDT' | 'USD' | 'INR';
export type SharedExpenseSplitRule = 'equal' | 'by_meal_count' | 'custom';

export interface IMess extends Document {
  _id: Types.ObjectId;
  name: string;
  address?: string;
  contact?: string;
  ownerId: Types.ObjectId;
  messCode: string;
  settings: {
    financialSettings: {
      currency: MessCurrency;
      sharedExpenseAllocationRule: SharedExpenseSplitRule;
      defaultFixedCharge: number;
      openingCashBalance: number;
    };
    mealSettings: {
      allowDecimalMeals: boolean;
      maxMealsPerTypePerDay: number;
    };
  };
  status: 'active' | 'archived';
  createdAt: Date;
  updatedAt: Date;
}

const messSchema = new Schema<IMess>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    address: { type: String, trim: true, maxlength: 240 },
    contact: { type: String, trim: true, maxlength: 60 },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    messCode: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 16 },
    settings: {
      financialSettings: {
        currency: { type: String, enum: ['BDT', 'USD', 'INR'], default: 'BDT' },
        sharedExpenseAllocationRule: {
          type: String,
          enum: ['equal', 'by_meal_count', 'custom'],
          default: 'equal',
        },
        defaultFixedCharge: { type: Number, default: 0, min: 0 },
        openingCashBalance: { type: Number, default: 0 },
      },
      mealSettings: {
        allowDecimalMeals: { type: Boolean, default: true },
        maxMealsPerTypePerDay: { type: Number, default: 20, min: 1 },
      },
    },
    status: { type: String, enum: ['active', 'archived'], default: 'active' },
  },
  { timestamps: true }
);

export const MessModel = mongoose.models.Mess || mongoose.model<IMess>('Mess', messSchema);
