import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isManagerOrOwner,
  isOwnerOrAdmin,
  normalizeRoleLabel,
} from '../src/types/messmate.ts';
import { isActiveAdminUser } from '../server/services/adminService.ts';
import type { ISystemAdminConfig, IUser } from '../server/models/index.ts';

test('strictly separates Admin from Manager and Member roles', () => {
  assert.equal(isOwnerOrAdmin('owner'), true);
  assert.equal(isOwnerOrAdmin('super_admin'), true);
  assert.equal(isOwnerOrAdmin('admin'), true);
  assert.equal(isOwnerOrAdmin('manager'), false);
  assert.equal(isOwnerOrAdmin('member'), false);
  assert.equal(isOwnerOrAdmin(undefined), false);

  assert.equal(isManagerOrOwner('manager'), true);
  assert.equal(isManagerOrOwner('member'), false);

  assert.equal(normalizeRoleLabel('super_admin'), 'owner');
  assert.equal(normalizeRoleLabel('admin'), 'owner');
  assert.equal(normalizeRoleLabel('owner'), 'owner');
  assert.equal(normalizeRoleLabel('manager'), 'manager');
  assert.equal(normalizeRoleLabel('member'), 'member');
  assert.equal(normalizeRoleLabel(null), 'member');
});

test('isActiveAdminUser matches only active configured Admin and rejects rotated previous emails', () => {
  const adminConfig = {
    key: 'primary_admin',
    adminUserId: '65f000000000000000000001' as unknown as ISystemAdminConfig['adminUserId'],
    activeAdminEmail: 'newadmin@gmail.com',
    passwordClaimed: true,
  } as ISystemAdminConfig;

  const activeAdmin = {
    _id: '65f000000000000000000001' as unknown as IUser['_id'],
    email: 'newadmin@gmail.com',
    role: 'super_admin',
    accountStatus: 'active',
  } as IUser;

  const suspendedAdmin = {
    ...activeAdmin,
    accountStatus: 'suspended',
  } as IUser;

  const previousBootstrapUser = {
    _id: '65f000000000000000000002' as unknown as IUser['_id'],
    email: 'oldadmin@gmail.com',
    role: 'member',
    accountStatus: 'active',
  } as IUser;

  const managerUser = {
    _id: '65f000000000000000000003' as unknown as IUser['_id'],
    email: 'manager@gmail.com',
    role: 'manager',
    accountStatus: 'active',
  } as IUser;

  assert.equal(isActiveAdminUser(activeAdmin, adminConfig), true);
  assert.equal(isActiveAdminUser(suspendedAdmin, adminConfig), false);
  assert.equal(isActiveAdminUser(previousBootstrapUser, adminConfig), false);
  assert.equal(isActiveAdminUser(managerUser, adminConfig), false);
});

test('Admin ownership transfer permanently revokes previous Admin and authorizes promoted user', () => {
  const initialAdmin = {
    _id: '65f000000000000000000001' as unknown as IUser['_id'],
    email: 'hafizurrahmanhafiz145@gmail.com',
    role: 'super_admin',
    accountStatus: 'active',
  } as IUser;

  const promotedUser = {
    _id: '65f000000000000000000099' as unknown as IUser['_id'],
    email: 'successor@gmail.com',
    role: 'member',
    accountStatus: 'active',
  } as IUser;

  const adminConfig = {
    key: 'primary_admin',
    adminUserId: initialAdmin._id,
    activeAdminEmail: initialAdmin.email,
    passwordClaimed: true,
  } as ISystemAdminConfig;

  assert.equal(isActiveAdminUser(initialAdmin, adminConfig), true);
  assert.equal(isActiveAdminUser(promotedUser, adminConfig), false);

  // Simulate atomic ownership transfer
  adminConfig.adminUserId = promotedUser._id;
  adminConfig.activeAdminEmail = promotedUser.email;
  promotedUser.role = 'super_admin';
  initialAdmin.role = 'member';

  assert.equal(isActiveAdminUser(promotedUser, adminConfig), true);
  assert.equal(isActiveAdminUser(initialAdmin, adminConfig), false);
});
