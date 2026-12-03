import crypto from 'crypto';
import mongoose, { Types, type ClientSession } from 'mongoose';
import {
  LedgerModel,
  type ILedgerEntry,
  type LedgerTransactionType,
} from '../models/index.ts';
import type { ComputedMonthlyFinancialSummary } from './financialEngine.ts';

function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Number(val.toFixed(2));
}

function generateTransactionId(prefix = 'TXN'): string {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

/**
 * Runs an operation inside a MongoDB multi-document transaction when connected to a replica set (Atlas).
 * Falls back cleanly if connected to a standalone MongoDB instance that does not support sessions/transactions.
 */
export async function withMongoTransaction<T>(
  fn: (session?: ClientSession) => Promise<T>
): Promise<T> {
  if (mongoose.connection.readyState !== 1) {
    return fn(undefined);
  }

  let session: ClientSession | null = null;
  try {
    session = await mongoose.startSession();
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session || undefined);
    });
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    const isStandaloneUnsupported =
      message.includes('Transaction numbers are only allowed on a replica set member') ||
      message.includes('does not support retryable writes') ||
      message.includes('Sessions are not supported');
    if (isStandaloneUnsupported) {
      return fn(undefined);
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession().catch(() => {});
    }
  }
}

export interface PostLedgerInput {
  messId: string;
  idempotencyKey?: string;
  memberId?: string;
  memberName?: string;
  month: string;
  transactionType: LedgerTransactionType;
  debit?: number;
  credit?: number;
  amount: number;
  date: string;
  description: string;
  reference?: string;
  isReversal?: boolean;
  reversalOfTransactionId?: string;
  createdBy: string;
  createdByName: string;
  session?: ClientSession;
}

export async function postLedgerEntry(input: PostLedgerInput): Promise<ILedgerEntry> {
  const messObjId = new Types.ObjectId(input.messId);

  if (input.idempotencyKey) {
    const query = LedgerModel.findOne({
      messId: messObjId,
      idempotencyKey: input.idempotencyKey,
    });
    if (input.session) query.session(input.session);
    const existing = await query;
    if (existing) {
      return existing;
    }
  }

  const amount = round2(Math.max(0, input.amount));
  const debit = round2(Math.max(0, input.debit ?? 0));
  const credit = round2(Math.max(0, input.credit ?? 0));

  const docs = await LedgerModel.create(
    [
      {
        messId: messObjId,
        transactionId: generateTransactionId('TXN'),
        idempotencyKey: input.idempotencyKey || undefined,
        memberId:
          input.memberId && Types.ObjectId.isValid(input.memberId)
            ? new Types.ObjectId(input.memberId)
            : undefined,
        memberName: input.memberName?.slice(0, 80),
        month: input.month,
        transactionType: input.transactionType,
        debit,
        credit,
        amount,
        date: input.date,
        description: input.description.slice(0, 300),
        reference: input.reference?.slice(0, 120),
        isReversal: Boolean(input.isReversal),
        reversalOfTransactionId: input.reversalOfTransactionId,
        createdBy: new Types.ObjectId(input.createdBy),
        createdByName: input.createdByName.slice(0, 80),
        timestamp: new Date(),
      },
    ],
    input.session ? { session: input.session } : undefined
  );

  return docs[0];
}

export async function postLedgerReversal(params: {
  messId: string;
  originalTransactionId?: string;
  originalReference?: string;
  memberId?: string;
  memberName?: string;
  month: string;
  date: string;
  originalDebit: number;
  originalCredit: number;
  amount: number;
  reason: string;
  createdBy: string;
  createdByName: string;
  idempotencyKey?: string;
  session?: ClientSession;
}): Promise<ILedgerEntry> {
  return postLedgerEntry({
    messId: params.messId,
    idempotencyKey: params.idempotencyKey,
    memberId: params.memberId,
    memberName: params.memberName,
    month: params.month,
    transactionType: 'financial_correction',
    debit: round2(params.originalCredit),
    credit: round2(params.originalDebit),
    amount: round2(params.amount),
    date: params.date,
    description: params.reason.slice(0, 300),
    reference: params.originalReference,
    isReversal: true,
    reversalOfTransactionId: params.originalTransactionId,
    createdBy: params.createdBy,
    createdByName: params.createdByName,
    session: params.session,
  });
}

export async function recordDepositLedger(params: {
  messId: string;
  depositId: string;
  memberId: string;
  memberName: string;
  amount: number;
  date: string;
  month: string;
  receiptNumber: string;
  paymentMethod: string;
  createdBy: string;
  createdByName: string;
  cycleSuffix?: string;
  session?: ClientSession;
}): Promise<ILedgerEntry> {
  const idempotencyKey = `deposit:${params.depositId}:approved${params.cycleSuffix ? `:${params.cycleSuffix}` : ''}`;
  return postLedgerEntry({
    messId: params.messId,
    idempotencyKey,
    memberId: params.memberId,
    memberName: params.memberName,
    month: params.month,
    transactionType: 'deposit_received',
    debit: 0,
    credit: params.amount,
    amount: params.amount,
    date: params.date,
    description: `Deposit received from ${params.memberName} via ${params.paymentMethod}`,
    reference: params.receiptNumber,
    createdBy: params.createdBy,
    createdByName: params.createdByName,
    session: params.session,
  });
}

export async function recordMarketLedger(params: {
  messId: string;
  purchaseId: string;
  memberId: string;
  memberName: string;
  itemName: string;
  amount: number;
  date: string;
  month: string;
  createdBy: string;
  createdByName: string;
  cycleSuffix?: string;
  session?: ClientSession;
}): Promise<ILedgerEntry> {
  const idempotencyKey = `market:${params.purchaseId}:approved${params.cycleSuffix ? `:${params.cycleSuffix}` : ''}`;
  return postLedgerEntry({
    messId: params.messId,
    idempotencyKey,
    memberId: params.memberId,
    memberName: params.memberName,
    month: params.month,
    transactionType: 'market_purchase_paid',
    debit: params.amount,
    credit: 0,
    amount: params.amount,
    date: params.date,
    description: `Market purchase approved: ${params.itemName}`,
    reference: `MKT-${params.purchaseId.slice(-6).toUpperCase()}`,
    createdBy: params.createdBy,
    createdByName: params.createdByName,
    session: params.session,
  });
}

export async function recordExpenseLedger(params: {
  messId: string;
  expenseId: string;
  memberId: string;
  memberName: string;
  category: string;
  description: string;
  amount: number;
  date: string;
  month: string;
  createdBy: string;
  createdByName: string;
  cycleSuffix?: string;
  session?: ClientSession;
}): Promise<ILedgerEntry> {
  const idempotencyKey = `expense:${params.expenseId}:approved${params.cycleSuffix ? `:${params.cycleSuffix}` : ''}`;
  return postLedgerEntry({
    messId: params.messId,
    idempotencyKey,
    memberId: params.memberId,
    memberName: params.memberName,
    month: params.month,
    transactionType: 'expense_paid',
    debit: params.amount,
    credit: 0,
    amount: params.amount,
    date: params.date,
    description: `${params.category}: ${params.description}`,
    reference: `EXP-${params.expenseId.slice(-6).toUpperCase()}`,
    createdBy: params.createdBy,
    createdByName: params.createdByName,
    session: params.session,
  });
}

export async function recordMonthlyClosingLedger(params: {
  messId: string;
  month: string;
  cycleNumber: number;
  summary: ComputedMonthlyFinancialSummary;
  createdBy: string;
  createdByName: string;
  session?: ClientSession;
}): Promise<void> {
  const closingDate = `${params.month}-28`;
  for (const m of params.summary.memberSummaries) {
    if (m.totalBill > 0) {
      await postLedgerEntry({
        messId: params.messId,
        idempotencyKey: `closing:${params.month}:c${params.cycleNumber}:bill:${m.memberId}`,
        memberId: m.memberId,
        memberName: m.fullName,
        month: params.month,
        transactionType: 'member_bill_generated',
        debit: m.totalBill,
        credit: 0,
        amount: m.totalBill,
        date: closingDate,
        description: `Monthly bill finalized for ${params.month} (${m.totalMeals} meals @ ${params.summary.currentMealRate})`,
        reference: `CLOSE-${params.month}-C${params.cycleNumber}`,
        createdBy: params.createdBy,
        createdByName: params.createdByName,
        session: params.session,
      });
    }
    if (m.creditBalance > 0) {
      await postLedgerEntry({
        messId: params.messId,
        idempotencyKey: `closing:${params.month}:c${params.cycleNumber}:credit:${m.memberId}`,
        memberId: m.memberId,
        memberName: m.fullName,
        month: params.month,
        transactionType: 'credit_carried_forward',
        debit: 0,
        credit: m.creditBalance,
        amount: m.creditBalance,
        date: closingDate,
        description: `Surplus credit carried forward from ${params.month}`,
        reference: `CLOSE-${params.month}-C${params.cycleNumber}`,
        createdBy: params.createdBy,
        createdByName: params.createdByName,
        session: params.session,
      });
    }
  }
}

export async function recordMonthlyReopenReversals(params: {
  messId: string;
  month: string;
  cycleNumber: number;
  createdBy: string;
  createdByName: string;
  reason?: string;
  session?: ClientSession;
}): Promise<number> {
  const refPrefix = `CLOSE-${params.month}-C${params.cycleNumber}`;
  const query = LedgerModel.find({
    messId: new Types.ObjectId(params.messId),
    month: params.month,
    reference: refPrefix,
    isReversal: false,
  });
  if (params.session) query.session(params.session);
  const entries = await query.lean();

  let reversedCount = 0;
  for (const entry of entries) {
    await postLedgerReversal({
      messId: params.messId,
      originalTransactionId: entry.transactionId,
      originalReference: `REOPEN-${params.month}-C${params.cycleNumber}`,
      memberId: entry.memberId ? String(entry.memberId) : undefined,
      memberName: entry.memberName,
      month: params.month,
      date: entry.date,
      originalDebit: entry.debit,
      originalCredit: entry.credit,
      amount: entry.amount,
      reason:
        params.reason ||
        `Month ${params.month} reopened: reversal of ${entry.transactionType} (${entry.transactionId})`,
      createdBy: params.createdBy,
      createdByName: params.createdByName,
      idempotencyKey: `reopen:${params.month}:c${params.cycleNumber}:rev:${entry.transactionId}`,
      session: params.session,
    });
    reversedCount += 1;
  }

  return reversedCount;
}
