/**
 * MessMate Firestore Security Rules — Dirty Dozen Adversarial Verification Spec
 * Maps all 12 adversarial payloads from security_spec.md to expected PERMISSION_DENIED outcomes.
 */

export interface SecurityTestCase {
  id: string;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const dirtyDozenTests: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Unverified Email Spoof on Meal Write',
    operation: 'create',
    path: '/messes/mess_1/meals/meal_1',
    auth: { uid: 'u1', email: 'hafizurrahmanhafiz145@gmail.com', email_verified: false },
    payload: { messId: 'mess_1', date: '2026-11-30', month: '2026-11', memberId: 'm1', totalMeals: 2 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    name: 'Self-Assigned Admin Privilege Escalation on User Profile',
    operation: 'create',
    path: '/users/attacker_uid',
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    payload: { uid: 'attacker_uid', displayName: 'Attacker', role: 'admin', setupComplete: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    name: 'Access Join Role Escalation to Manager',
    operation: 'create',
    path: '/messes/mess_1/access/u2',
    auth: { uid: 'u2', email: 'u2@example.com', email_verified: true },
    payload: { uid: 'u2', messId: 'mess_1', role: 'manager', displayName: 'User 2' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    name: 'Cross-Mess Deposit Read',
    operation: 'list',
    path: '/messes/mess_2/deposits',
    auth: { uid: 'u1_in_mess_1', email: 'u1@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    name: 'PII Contact Scraping by Non-Manager Member',
    operation: 'get',
    path: '/messes/mess_1/members/m_other/private/contact',
    auth: { uid: 'regular_member_uid', email: 'member@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    name: 'Shadow Field Injection on Deposit Record',
    operation: 'create',
    path: '/messes/mess_1/deposits/dep_1',
    auth: { uid: 'manager_uid', email: 'mgr@example.com', email_verified: true },
    payload: { messId: 'mess_1', amount: 1000, isVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    name: 'Document ID Poisoning on Meal Entry',
    operation: 'create',
    path: '/messes/mess_1/meals/bad$id*with!junk',
    auth: { uid: 'manager_uid', email: 'mgr@example.com', email_verified: true },
    payload: { messId: 'mess_1', totalMeals: 1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    name: 'Tampering with Locked Meal Record by Non-Admin Manager',
    operation: 'update',
    path: '/messes/mess_1/meals/meal_locked',
    auth: { uid: 'manager_uid', email: 'mgr@example.com', email_verified: true },
    payload: { totalMeals: 0 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    name: 'Client Timestamp Forgery on Market Purchase',
    operation: 'create',
    path: '/messes/mess_1/marketPurchases/p_1',
    auth: { uid: 'manager_uid', email: 'mgr@example.com', email_verified: true },
    payload: { messId: 'mess_1', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    name: 'Immutable Owner Reassignment on Mess Workspace',
    operation: 'update',
    path: '/messes/mess_1',
    auth: { uid: 'owner_uid', email: 'owner@example.com', email_verified: true },
    payload: { ownerUid: 'someone_else' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    name: 'Regular Member Self-Approving Shared Expense',
    operation: 'create',
    path: '/messes/mess_1/expenses/exp_1',
    auth: { uid: 'regular_member_uid', email: 'member@example.com', email_verified: true },
    payload: { messId: 'mess_1', approvalStatus: 'approved', amount: 5000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    name: 'Hard Deletion of Member Financial Profile',
    operation: 'delete',
    path: '/messes/mess_1/members/m_1',
    auth: { uid: 'owner_uid', email: 'owner@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
