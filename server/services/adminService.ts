import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { env } from '../config/env.ts';
import {
  MemberModel,
  MessModel,
  SystemAdminConfigModel,
  UserModel,
  type ISystemAdminConfig,
  type IUser,
} from '../models/index.ts';
import { getTodayISO } from './financialEngine.ts';

function generateMessCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `MM-${suffix}`;
}

/**
 * Seeds or fetches the singleton SystemAdminConfig record.
 * Once created, ADMIN authorization relies exclusively on this database record
 * so rotating the Admin Gmail and password immediately revokes previous credentials.
 */
export async function getOrInitAdminConfig(): Promise<ISystemAdminConfig> {
  let config = await SystemAdminConfigModel.findOne({ key: 'primary_admin' });
  if (!config) {
    const existingAdminUser =
      (await UserModel.findOne({ role: 'super_admin' })) ||
      (await UserModel.findOne({ email: env.ADMIN_INITIAL_EMAIL }));

    let adminUser = existingAdminUser;
    let passwordClaimed = Boolean(adminUser?.passwordHash);

    if (!adminUser && env.ADMIN_INITIAL_PASSWORD.length >= 8) {
      const passwordHash = await bcrypt.hash(env.ADMIN_INITIAL_PASSWORD, 12);
      adminUser = await UserModel.create({
        name: 'MessMate Admin',
        email: env.ADMIN_INITIAL_EMAIL,
        phone: '',
        passwordHash,
        authProvider: 'local',
        role: 'super_admin',
        accountStatus: 'active',
        emailVerified: true,
        messMemberships: [],
      });
      passwordClaimed = true;
    } else if (adminUser && adminUser.role !== 'super_admin') {
      adminUser.role = 'super_admin';
      await adminUser.save();
    }

    config = await SystemAdminConfigModel.create({
      key: 'primary_admin',
      adminUserId: adminUser?._id,
      activeAdminEmail: (adminUser?.email || env.ADMIN_INITIAL_EMAIL).toLowerCase(),
      passwordClaimed,
    });
  } else if (!config.adminUserId) {
    const linked = await UserModel.findOne({ email: config.activeAdminEmail.toLowerCase() });
    if (linked) {
      if (linked.role !== 'super_admin') {
        linked.role = 'super_admin';
        await linked.save();
      }
      config.adminUserId = linked._id;
      await config.save();
    }
  } else if (
    !config.passwordClaimed &&
    env.ADMIN_INITIAL_PASSWORD.length >= 8
  ) {
    const linked = await UserModel.findById(config.adminUserId).select('+passwordHash');
    if (linked && !linked.passwordHash) {
      linked.passwordHash = await bcrypt.hash(env.ADMIN_INITIAL_PASSWORD, 12);
      await linked.save();
      config.passwordClaimed = true;
      await config.save();
    }
  }

  return config;
}

export function isActiveAdminUser(user: IUser | null | undefined, config: ISystemAdminConfig): boolean {
  if (!user || user.accountStatus !== 'active') return false;
  if (config.adminUserId) {
    return (
      String(user._id) === String(config.adminUserId) &&
      user.email.trim().toLowerCase() === config.activeAdminEmail.trim().toLowerCase() &&
      user.role === 'super_admin'
    );
  }
  return user.email.trim().toLowerCase() === config.activeAdminEmail.trim().toLowerCase();
}

export async function ensurePrimaryAdminUser(config: ISystemAdminConfig): Promise<IUser> {
  if (config.adminUserId) {
    const found = await UserModel.findById(config.adminUserId);
    if (found) return found;
  }

  const normalizedEmail = config.activeAdminEmail.trim().toLowerCase();
  let adminUser = await UserModel.findOne({ email: normalizedEmail });
  if (!adminUser) {
    const passwordHash =
      env.ADMIN_INITIAL_PASSWORD.length >= 8
        ? await bcrypt.hash(env.ADMIN_INITIAL_PASSWORD, 12)
        : undefined;
    adminUser = await UserModel.create({
      name: 'MessMate Admin',
      email: normalizedEmail,
      phone: '',
      ...(passwordHash ? { passwordHash } : {}),
      authProvider: passwordHash ? 'local' : 'google',
      role: 'super_admin',
      accountStatus: 'active',
      emailVerified: true,
      messMemberships: [],
    });
  } else if (adminUser.role !== 'super_admin') {
    adminUser.role = 'super_admin';
    await adminUser.save();
  }

  config.adminUserId = adminUser._id;
  if (adminUser.passwordHash) {
    config.passwordClaimed = true;
  }
  await config.save();
  return adminUser;
}

export async function getOrCreatePrimaryMess(config: ISystemAdminConfig) {
  let mess = await MessModel.findOne({ status: 'active' }).sort({ createdAt: 1 });
  if (mess) return mess;

  const adminUser = await ensurePrimaryAdminUser(config);
  let messCode = generateMessCode();
  for (let attempt = 0; attempt < 5; attempt++) {
    const exists = await MessModel.findOne({ messCode }).lean();
    if (!exists) break;
    messCode = generateMessCode();
  }

  mess = await MessModel.create({
    name: 'MessMate',
    address: '',
    contact: adminUser.phone || '',
    ownerId: adminUser._id,
    messCode,
    settings: {
      financialSettings: {
        currency: 'BDT',
        sharedExpenseAllocationRule: 'equal',
        defaultFixedCharge: 0,
        openingCashBalance: 0,
      },
      mealSettings: {
        allowDecimalMeals: true,
        maxMealsPerTypePerDay: 20,
      },
    },
    status: 'active',
  });

  const adminMember = await MemberModel.create({
    messId: mess._id,
    userId: adminUser._id,
    fullName: adminUser.name || 'MessMate Admin',
    memberCode: 'MM-1001',
    phone: adminUser.phone || 'Not provided',
    email: adminUser.email,
    joiningDate: getTodayISO(),
    status: 'active',
    role: 'owner',
    openingBalance: 0,
    monthlyFixedCharge: 0,
    otherIndividualCharges: 0,
    photoUrl: adminUser.profileImage || '/logo.png',
    createdBy: adminUser._id,
  });

  adminUser.messMemberships.push({
    messId: mess._id,
    memberId: adminMember._id,
    role: 'owner',
    joinedAt: new Date(),
  });
  adminUser.activeMessId = mess._id;
  await adminUser.save();

  return mess;
}

/**
 * Automatically attaches any user without a workspace membership directly to the primary Mess
 * so opening the app never requires Workspace Onboarding (Create New Mess / Join Existing Mess).
 */
export async function ensureDefaultMessMembership(user: IUser): Promise<IUser> {
  const config = await getOrInitAdminConfig();
  const isAdmin = isActiveAdminUser(user, config);
  const mess = await getOrCreatePrimaryMess(config);

  const existingMembership = user.messMemberships.find(
    (m) => String(m.messId) === String(mess._id)
  );

  if (existingMembership) {
    let dirty = false;
    if (!user.activeMessId) {
      user.activeMessId = mess._id;
      dirty = true;
    }
    if (isAdmin && existingMembership.role !== 'owner') {
      existingMembership.role = 'owner';
      dirty = true;
    }
    if (dirty) {
      await user.save();
    }
    return user;
  }

  const existingMemberDoc = await MemberModel.findOne({
    messId: mess._id,
    $or: [
      { userId: user._id },
      ...(user.email ? [{ email: user.email.toLowerCase() }] : []),
    ],
  });

  let memberDoc = existingMemberDoc;
  if (!memberDoc) {
    const memberCount = await MemberModel.countDocuments({ messId: mess._id });
    let num = 1001 + memberCount;
    let memberCode = `MM-${num}`;
    for (let i = 0; i < 15; i++) {
      const dup = await MemberModel.findOne({ messId: mess._id, memberCode }).lean();
      if (!dup) break;
      num += 1;
      memberCode = `MM-${num}`;
    }

    memberDoc = await MemberModel.create({
      messId: mess._id,
      userId: user._id,
      fullName: user.name || 'Mess Member',
      memberCode,
      phone: user.phone || 'Not provided',
      email: user.email,
      joiningDate: getTodayISO(),
      status: 'active',
      role: isAdmin ? 'owner' : 'member',
      openingBalance: 0,
      monthlyFixedCharge: mess.settings?.financialSettings?.defaultFixedCharge || 0,
      otherIndividualCharges: 0,
      photoUrl: user.profileImage || '/logo.png',
      createdBy: user._id,
    });
  } else if (!memberDoc.userId) {
    memberDoc.userId = user._id;
    await memberDoc.save();
  }

  const assignedRole = isAdmin ? 'owner' : 'member';
  user.messMemberships.push({
    messId: mess._id,
    memberId: memberDoc._id,
    role: assignedRole,
    joinedAt: new Date(),
  });
  user.activeMessId = mess._id;
  if (isAdmin && user.role !== 'super_admin') {
    user.role = 'super_admin';
  }
  await user.save();
  return user;
}
