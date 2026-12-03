import { Types } from 'mongoose';
import { ActivityLogModel, NotificationModel, UserModel } from '../models/index.ts';

export async function recordActivityLog(params: {
  messId: string;
  userId: string;
  actorName: string;
  module: string;
  action: string;
  recordId?: string;
  previousValue?: unknown;
  newValue?: unknown;
  details?: string;
  ipAddress?: string;
}): Promise<void> {
  try {
    await ActivityLogModel.create({
      messId: new Types.ObjectId(params.messId),
      userId: new Types.ObjectId(params.userId),
      actorName: params.actorName.slice(0, 80),
      module: params.module.slice(0, 40),
      action: params.action.slice(0, 120),
      recordId: params.recordId,
      previousValue: params.previousValue,
      newValue: params.newValue,
      details: params.details?.slice(0, 400),
      ipAddress: params.ipAddress?.slice(0, 64),
      timestamp: new Date(),
    });
  } catch {
    // Non-blocking audit logging
  }
}

export async function createMessNotification(params: {
  messId: string;
  title: string;
  message: string;
  notificationType: 'notice' | 'payment' | 'market_duty' | 'approval' | 'system';
  targetUserId?: string;
}): Promise<void> {
  try {
    if (params.targetUserId && Types.ObjectId.isValid(params.targetUserId)) {
      await NotificationModel.create({
        messId: new Types.ObjectId(params.messId),
        userId: new Types.ObjectId(params.targetUserId),
        title: params.title.slice(0, 120),
        message: params.message.slice(0, 400),
        notificationType: params.notificationType,
        isRead: false,
      });
      return;
    }

    const users = await UserModel.find({
      'messMemberships.messId': new Types.ObjectId(params.messId),
      accountStatus: 'active',
    })
      .select('_id')
      .lean();

    if (users.length === 0) return;

    await NotificationModel.insertMany(
      users.map((u) => ({
        messId: new Types.ObjectId(params.messId),
        userId: u._id,
        title: params.title.slice(0, 120),
        message: params.message.slice(0, 400),
        notificationType: params.notificationType,
        isRead: false,
      }))
    );
  } catch {
    // Non-blocking notifications
  }
}
