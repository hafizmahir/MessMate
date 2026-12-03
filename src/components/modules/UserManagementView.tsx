import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Plus,
  Shield,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  isOwnerOrAdmin,
  normalizeRoleLabel,
  type AccountStatus,
  type AdminOverviewResponse,
  type AdminOverviewUser,
  type LanguageCode,
  type ManagerRequest,
  type MessAccess,
  type MessMember,
  type MessWorkspace,
  type UserProfile,
  type UserRole,
} from '../../types/messmate';
import {
  approveAdminManagerRequest,
  createWorkspaceUserWithEmailPassword,
  fetchAdminOverview,
  isUsingFirebaseWorkspace,
  linkAccessToMember,
  rejectAdminManagerRequest,
  removeAccessUser,
  transferAdminOwnership,
  updateAdminCredentials,
  updateAdminUserRole,
  updateAdminUserStatus,
} from '../../services/messService';
import {
  auth,
  grantFirebaseAdminAccess,
  listFirebaseAdmins,
  revokeFirebaseAdminAccess,
  type FirebaseAdminRecord,
} from '../../firebase';
import { useTranslation } from '../../hooks/useTranslation';
import { ConfirmDialog, EmptyState, useToast } from '../shared/Feedback';

interface UserManagementViewProps {
  workspace: MessWorkspace;
  currentUid: string;
  actorName: string;
  userRole: UserRole;
  language: LanguageCode;
  accessList: MessAccess[];
  members: MessMember[];
  onAdminCredentialsUpdated?: (updatedProfile: UserProfile | null) => void;
}

export const UserManagementView: React.FC<UserManagementViewProps> = ({
  workspace,
  currentUid,
  actorName,
  userRole,
  language,
  accessList,
  members,
  onAdminCredentialsUpdated,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const isOwner = isOwnerOrAdmin(userRole);
  const isFirebaseMode = isUsingFirebaseWorkspace();

  const [copied, setCopied] = useState(false);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<MessAccess | null>(null);
  const [revoking, setRevoking] = useState(false);

  // Admin Gmail & Password Rotation
  const [currentAdminPassword, setCurrentAdminPassword] = useState('');
  const [newAdminEmailInput, setNewAdminEmailInput] = useState('');
  const [newAdminPasswordInput, setNewAdminPasswordInput] = useState('');
  const [confirmAdminPasswordInput, setConfirmAdminPasswordInput] = useState('');
  const [showNewAdminPassword, setShowNewAdminPassword] = useState(false);
  const [savingCredentials, setSavingCredentials] = useState(false);

  // Admin Ownership Transfer
  const [transferTargetUserId, setTransferTargetUserId] = useState('');
  const [transferCurrentPassword, setTransferCurrentPassword] = useState('');
  const [transferConfirmPhrase, setTransferConfirmPhrase] = useState('');
  const [transferringOwnership, setTransferringOwnership] = useState(false);

  // Firebase Admin Panel (/admins/{uid}) management state
  const [firebaseAdmins, setFirebaseAdmins] = useState<FirebaseAdminRecord[]>([]);
  const [adminsLoading, setAdminsLoading] = useState(false);
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [revokeAdminTarget, setRevokeAdminTarget] = useState<FirebaseAdminRecord | null>(null);

  // Manager Role Requests (Admin Approval)
  const [processingRequestId, setProcessingRequestId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ManagerRequest | null>(null);
  const [rejectNote, setRejectNote] = useState('');

  // Create New User / Member (Email & Password)
  const [createName, setCreateName] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createPhone, setCreatePhone] = useState('');
  const [createRole, setCreateRole] = useState<'manager' | 'member'>('member');
  const [createMemberRecord, setCreateMemberRecord] = useState(true);
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);

  const loadAdmins = useCallback(async () => {
    if (!isOwner || !isFirebaseMode) return;
    setAdminsLoading(true);
    try {
      const list = await listFirebaseAdmins();
      setFirebaseAdmins(list);
    } catch {
      setFirebaseAdmins([]);
    } finally {
      setAdminsLoading(false);
    }
  }, [isOwner, isFirebaseMode]);

  const loadOverview = useCallback(async () => {
    if (!isOwner) return;
    setOverviewLoading(true);
    try {
      const data = await fetchAdminOverview(workspace.id);
      setOverview(data);
    } catch {
      setOverview(null);
    } finally {
      setOverviewLoading(false);
    }
  }, [isOwner, workspace.id]);

  useEffect(() => {
    void loadAdmins();
  }, [loadAdmins]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const accessByUid = useMemo(() => {
    const map = new Map<string, MessAccess>();
    accessList.forEach((acc) => {
      map.set(acc.uid, acc);
    });
    return map;
  }, [accessList]);

  const registeredUsers: AdminOverviewUser[] = useMemo(() => {
    if (overview?.users && overview.users.length > 0) {
      return overview.users;
    }
    return accessList.map((acc) => ({
      id: acc.uid,
      name: acc.displayName,
      email: acc.email || '',
      phone: acc.phone,
      role: acc.role,
      accountStatus: (acc.accountStatus as AccountStatus) || 'active',
      memberId: acc.memberId,
      memberCode: members.find((m) => m.id === acc.memberId)?.memberCode,
      isPrimaryAdmin: acc.uid === workspace.ownerUid || isOwnerOrAdmin(acc.role),
    }));
  }, [overview, accessList, members, workspace.ownerUid]);

  const memberDirectory = useMemo(() => {
    if (overview?.members && overview.members.length > 0) {
      return overview.members;
    }
    return members.map((m) => ({
      id: m.id,
      messId: m.messId,
      userId: m.linkedUid || m.userId,
      memberCode: m.memberCode,
      fullName: m.fullName,
      status: m.status,
      role: m.role,
      joiningDate: m.joiningDate,
      phone: m.phone,
      email: m.email,
      monthlyFixedCharge: m.monthlyFixedCharge,
      previousBalance: m.previousBalance,
    }));
  }, [overview, members]);

  const managerRequests = overview?.managerRequests || [];
  const eligibleTransferUsers = useMemo(
    () =>
      registeredUsers.filter(
        (u) =>
          !u.isPrimaryAdmin &&
          u.id !== currentUid &&
          u.id !== workspace.ownerUid &&
          (u.accountStatus || 'active') === 'active'
      ),
    [registeredUsers, currentUid, workspace.ownerUid]
  );

  if (!isOwner) {
    return (
      <EmptyState
        title="Admin Access Required"
        description="Only the authorized System Admin can view registered user accounts, approve Manager requests, or update Admin credentials."
      />
    );
  }

  const activeFirebaseUid = auth.currentUser?.uid || currentUid;
  const activeAdminEmail = overview?.adminEmail || auth.currentUser?.email || '';

  const handleUpdateCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = newAdminEmailInput.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      notify('Enter a valid new Admin Gmail address.', 'error');
      return;
    }
    if (newAdminPasswordInput.length < 8) {
      notify('New Admin password must be at least 8 characters.', 'error');
      return;
    }
    if (newAdminPasswordInput !== confirmAdminPasswordInput) {
      notify('New password and confirmation do not match.', 'error');
      return;
    }
    if (!isFirebaseMode && overview?.hasAdminPasswordConfigured && !currentAdminPassword) {
      notify('Enter your current Admin password to confirm credential rotation.', 'error');
      return;
    }

    setSavingCredentials(true);
    try {
      const res = await updateAdminCredentials(workspace.id, {
        currentPassword: currentAdminPassword,
        newEmail: cleanEmail,
        newPassword: newAdminPasswordInput,
      });

      setCurrentAdminPassword('');
      setNewAdminEmailInput('');
      setNewAdminPasswordInput('');
      setConfirmAdminPasswordInput('');

      if (res.requiresReauth) {
        notify(
          res.verificationSent
            ? `Admin Gmail updated to ${res.adminEmail}. Previous Admin credentials are invalidated. Verify the inbox link and sign in on /admin.`
            : `Admin Gmail updated to ${res.adminEmail}. Previous Admin credentials are invalidated. Sign in with the new credentials on /admin.`,
          'success'
        );
        onAdminCredentialsUpdated?.(null);
      } else {
        notify(
          `Admin credentials updated to ${res.adminEmail}. Previous Admin Gmail and password are permanently invalidated.`,
          'success'
        );
        onAdminCredentialsUpdated?.(res.user ?? null);
        await loadOverview();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update Admin credentials.', 'error');
    } finally {
      setSavingCredentials(false);
    }
  };

  const handleTransferOwnership = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTargetUserId) {
      notify('Select an active registered user to receive Admin ownership.', 'error');
      return;
    }
    if (transferConfirmPhrase.trim().toUpperCase() !== 'TRANSFER') {
      notify('Type TRANSFER exactly to confirm permanent Admin ownership transfer.', 'error');
      return;
    }
    if (!isFirebaseMode && overview?.hasAdminPasswordConfigured && !transferCurrentPassword) {
      notify('Enter your current Admin password to verify this transfer.', 'error');
      return;
    }

    setTransferringOwnership(true);
    try {
      const res = await transferAdminOwnership(workspace.id, {
        targetUserId: transferTargetUserId,
        currentPassword: transferCurrentPassword,
        confirmPhrase: 'TRANSFER',
      });
      setTransferTargetUserId('');
      setTransferCurrentPassword('');
      setTransferConfirmPhrase('');
      notify(
        `Admin ownership transferred to ${res.transferredToName} (${res.transferredToEmail}). Your previous Admin privileges have been revoked.`,
        'success'
      );
      onAdminCredentialsUpdated?.(null);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Unable to transfer Admin ownership.',
        'error'
      );
    } finally {
      setTransferringOwnership(false);
    }
  };

  const handleApproveManager = async (reqItem: ManagerRequest) => {
    setProcessingRequestId(reqItem.id);
    try {
      await approveAdminManagerRequest(workspace.id, reqItem, currentUid);
      notify(`${reqItem.fullName} approved as Mess Manager (Notice Management enabled).`, 'success');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to approve manager request.', 'error');
    } finally {
      setProcessingRequestId(null);
    }
  };

  const handleConfirmRejectManager = async () => {
    if (!rejectTarget) return;
    setProcessingRequestId(rejectTarget.id);
    try {
      await rejectAdminManagerRequest(workspace.id, rejectTarget, currentUid, rejectNote);
      notify(`Declined Manager request from ${rejectTarget.fullName}.`, 'info');
      setRejectTarget(null);
      setRejectNote('');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to decline manager request.', 'error');
    } finally {
      setProcessingRequestId(null);
    }
  };

  const handleUserRoleChange = async (userRow: AdminOverviewUser, role: 'member' | 'manager') => {
    setUpdatingUserId(userRow.id);
    try {
      await updateAdminUserRole(workspace.id, userRow.id, role);
      notify(`Updated role for ${userRow.name} to ${role}.`, 'success');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update user role.', 'error');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleUserStatusChange = async (userRow: AdminOverviewUser, accountStatus: AccountStatus) => {
    setUpdatingUserId(userRow.id);
    try {
      await updateAdminUserStatus(userRow.id, accountStatus);
      notify(`Updated ${userRow.name} status to ${accountStatus}.`, 'success');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update account status.', 'error');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleMemberLink = async (acc: MessAccess, memberId: string) => {
    try {
      await linkAccessToMember(workspace.id, acc.uid, memberId);
      notify(`Linked ${acc.displayName} to member ledger.`, 'success');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to link member.', 'error');
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await removeAccessUser(workspace.id, revokeTarget.uid, currentUid, actorName);
      notify(`Removed workspace access for ${revokeTarget.displayName}.`, 'info');
      setRevokeTarget(null);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to revoke access.', 'error');
    } finally {
      setRevoking(false);
    }
  };

  const handleGrantAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminUid.trim() || !newAdminEmail.trim()) {
      notify('Enter both the user Firebase UID and verified Gmail address.', 'error');
      return;
    }
    setSavingAdmin(true);
    try {
      await grantFirebaseAdminAccess(newAdminUid, newAdminEmail);
      notify(`Granted Admin Panel access to ${newAdminEmail.trim()}.`, 'success');
      setNewAdminUid('');
      setNewAdminEmail('');
      await loadAdmins();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to grant Admin access.', 'error');
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleConfirmRevokeAdmin = async () => {
    if (!revokeAdminTarget) return;
    setSavingAdmin(true);
    try {
      await revokeFirebaseAdminAccess(revokeAdminTarget.uid);
      notify(
        `Revoked Admin Panel access for ${revokeAdminTarget.email || revokeAdminTarget.uid}.`,
        'info'
      );
      setRevokeAdminTarget(null);
      await loadAdmins();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to revoke Admin access.', 'error');
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleCreateUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createName.trim() || !createEmail.trim() || createPassword.length < 8) {
      notify('Enter full name, valid Gmail/email, and a password of at least 8 characters.', 'error');
      return;
    }
    setCreatingUser(true);
    try {
      const res = await createWorkspaceUserWithEmailPassword(
        workspace.id,
        activeFirebaseUid,
        actorName,
        {
          name: createName.trim(),
          email: createEmail.trim(),
          password: createPassword,
          phone: createPhone.trim(),
          role: createRole,
          createMemberRecord,
        }
      );
      notify(
        res.verificationSent
          ? `Account created for ${createEmail.trim()}. A verification link was sent to their email before first Firebase login.`
          : `Account created for ${createEmail.trim()} (${createRole}). They can now sign in with email and password.`,
        'success'
      );
      setCreateName('');
      setCreateEmail('');
      setCreatePassword('');
      setCreatePhone('');
      setCreateRole('member');
      setCreateMemberRecord(true);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to create user account.', 'error');
    } finally {
      setCreatingUser(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.nav.userManagement}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Manage all registered users, account status, Manager approvals, and protected Admin login credentials.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(workspace.messCode || workspace.id);
            setCopied(true);
            notify('Mess code copied to clipboard.', 'info');
            setTimeout(() => setCopied(false), 2000);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#E5E7EB] rounded-lg text-xs font-medium text-[#1A1F1D] hover:bg-[#F7F8FA] whitespace-nowrap self-start sm:self-auto"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-[#176B50]" /> : <Copy className="w-3.5 h-3.5" />}
          Copy Mess ID{workspace.messCode ? ` (${workspace.messCode})` : ''}
        </button>
      </div>

      {/* Admin Gmail & Password Rotation */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E7EB]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#E8F5EF] text-[#176B50] flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#1A1F1D]">
                Admin Login Credentials (Gmail &amp; Password)
              </h3>
              <p className="text-[11px] text-[#6B7280]">
                Updating the Admin Gmail and password permanently invalidates the previous Admin login across all sessions and deployments.
              </p>
            </div>
          </div>
          {activeAdminEmail && (
            <div className="text-[11px] font-mono text-[#176B50] bg-[#E8F5EF] border border-[#176B50]/20 rounded-md px-2.5 py-1 self-start sm:self-auto">
              Active Admin: {activeAdminEmail}
            </div>
          )}
        </div>

        <form onSubmit={handleUpdateCredentials} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {!isFirebaseMode && overview?.hasAdminPasswordConfigured && (
              <div>
                <label className="block font-medium text-[#374151] mb-1">
                  Current Admin Password
                </label>
                <input
                  type="password"
                  required
                  value={currentAdminPassword}
                  onChange={(e) => setCurrentAdminPassword(e.target.value)}
                  placeholder="Enter current password"
                  className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                />
              </div>
            )}
            <div>
              <label className="block font-medium text-[#374151] mb-1">
                New Admin Gmail / Email
              </label>
              <input
                type="email"
                required
                value={newAdminEmailInput}
                onChange={(e) => setNewAdminEmailInput(e.target.value)}
                placeholder="newadmin@gmail.com"
                className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#374151] mb-1">
                New Admin Password (min 8 chars)
              </label>
              <div className="relative">
                <input
                  type={showNewAdminPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={newAdminPasswordInput}
                  onChange={(e) => setNewAdminPasswordInput(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-3 pr-9 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                />
                <button
                  type="button"
                  onClick={() => setShowNewAdminPassword((v) => !v)}
                  aria-label={showNewAdminPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#1A1F1D]"
                >
                  {showNewAdminPassword ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
            <div>
              <label className="block font-medium text-[#374151] mb-1">
                Confirm New Password
              </label>
              <input
                type={showNewAdminPassword ? 'text' : 'password'}
                required
                minLength={8}
                value={confirmAdminPasswordInput}
                onChange={(e) => setConfirmAdminPasswordInput(e.target.value)}
                placeholder="Repeat new password"
                className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-[#6B7280]">
              {isFirebaseMode
                ? 'In Firebase mode, rotating creates the verified Admin account for the new Gmail and revokes Admin privileges from your previous account.'
                : 'In database mode, your Admin Gmail and hashed password are rotated atomically and all old refresh sessions are revoked.'}
            </p>
            <button
              type="submit"
              disabled={savingCredentials}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60 shrink-0"
            >
              {savingCredentials ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" />
              )}
              Update Admin Credentials
            </button>
          </div>
        </form>
      </div>

      {/* Admin Ownership Transfer */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E7EB]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center shrink-0">
              <ArrowRightLeft className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#1A1F1D]">
                Transfer Admin Ownership
              </h3>
              <p className="text-[11px] text-[#6B7280]">
                Promote another active registered user to System Admin and permanently revoke your Admin access.
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleTransferOwnership} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-medium text-[#374151] mb-1">
                New Admin Account
              </label>
              <select
                required
                value={transferTargetUserId}
                onChange={(e) => setTransferTargetUserId(e.target.value)}
                className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg bg-white focus:outline-none focus:border-[#176B50]"
              >
                <option value="">Select active user...</option>
                {eligibleTransferUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.email || u.id})
                  </option>
                ))}
              </select>
            </div>

            {!isFirebaseMode && overview?.hasAdminPasswordConfigured && (
              <div>
                <label className="block font-medium text-[#374151] mb-1">
                  Current Admin Password
                </label>
                <input
                  type="password"
                  required
                  value={transferCurrentPassword}
                  onChange={(e) => setTransferCurrentPassword(e.target.value)}
                  placeholder="Verify current password"
                  className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                />
              </div>
            )}

            <div>
              <label className="block font-medium text-[#374151] mb-1">
                Type <span className="font-mono font-semibold text-[#DC2626]">TRANSFER</span> to Confirm
              </label>
              <input
                type="text"
                required
                value={transferConfirmPhrase}
                onChange={(e) => setTransferConfirmPhrase(e.target.value)}
                placeholder="TRANSFER"
                className="w-full px-3 py-2 font-mono border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#DC2626]"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-[#6B7280]">
              {eligibleTransferUsers.length === 0
                ? 'At least one other active registered user is required before you can transfer Admin ownership.'
                : 'Once confirmed, you will be signed out immediately and downgraded to a regular Member.'}
            </p>
            <button
              type="submit"
              disabled={transferringOwnership || eligibleTransferUsers.length === 0}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#DC2626] text-white text-xs font-medium rounded-lg hover:bg-[#B91C1C] disabled:opacity-60 shrink-0"
            >
              {transferringOwnership ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ArrowRightLeft className="w-3.5 h-3.5" />
              )}
              Transfer Ownership
            </button>
          </div>
        </form>
      </div>

      {/* Manager Role Requests */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#E5E7EB]">
          <div>
            <h3 className="text-sm font-semibold text-[#1A1F1D]">
              Manager Role Requests (Admin Approval Only)
            </h3>
            <p className="text-[11px] text-[#6B7280] mt-0.5">
              Members who apply for Manager access appear here. Approved Managers keep Member features plus Notice Board management only—no Admin access.
            </p>
          </div>
          <span className="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#E8F5EF] text-[#176B50] self-start sm:self-auto">
            {managerRequests.filter((r) => r.status === 'pending').length} Pending
          </span>
        </div>

        {overviewLoading ? (
          <div className="py-5 text-center text-xs text-[#6B7280]">
            Loading manager requests...
          </div>
        ) : managerRequests.length === 0 ? (
          <div className="py-5 text-center text-xs text-[#6B7280] bg-[#F7F8FA] rounded-lg border border-dashed border-[#E5E7EB]">
            No Manager role requests submitted yet. Members can apply from their Profile page.
          </div>
        ) : (
          <div className="space-y-2.5">
            {managerRequests.map((reqItem) => {
              const isPending = reqItem.status === 'pending';
              const busy = processingRequestId === reqItem.id;
              return (
                <div
                  key={reqItem.id}
                  className="p-3.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA]/60 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#1A1F1D]">{reqItem.fullName}</span>
                      <span className="font-mono text-[11px] text-[#176B50] bg-[#E8F5EF] px-2 py-0.5 rounded">
                        {reqItem.phone}
                      </span>
                      <span className="text-[11px] text-[#6B7280]">{reqItem.email}</span>
                      {reqItem.hasPasswordSet && (
                        <span className="text-[10px] font-medium text-[#374151] bg-white border border-[#E5E7EB] px-2 py-0.5 rounded">
                          Password Set
                        </span>
                      )}
                    </div>
                    {reqItem.reason && (
                      <p className="text-[#4B5563] text-[11px]">{reqItem.reason}</p>
                    )}
                    {reqItem.reviewNote && (
                      <p className="text-[#6B7280] text-[11px]">
                        Review Note: {reqItem.reviewNote}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isPending ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleApproveManager(reqItem)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#176B50] text-white font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60"
                        >
                          {busy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          Approve Manager
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setRejectTarget(reqItem);
                            setRejectNote('');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-[#FECACA] text-[#DC2626] font-medium rounded-lg hover:bg-[#FEF2F2] disabled:opacity-60"
                        >
                          <X className="w-3.5 h-3.5" />
                          Decline
                        </button>
                      </>
                    ) : (
                      <span
                        className={`capitalize font-semibold px-2.5 py-1 rounded-md text-[11px] ${
                          reqItem.status === 'approved'
                            ? 'bg-[#E8F5EF] text-[#176B50]'
                            : 'bg-[#FEF2F2] text-[#DC2626]'
                        }`}
                      >
                        {reqItem.status}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* All Registered Users Table */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[#1A1F1D]">
              All Registered User Accounts ({registeredUsers.length})
            </h3>
            <p className="text-[11px] text-[#6B7280] mt-0.5">
              Control member/manager roles, account status, and member ledger links across the application.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                <th className="py-3 px-4">User</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Account Status</th>
                <th className="py-3 px-4">Linked Member Record</th>
                <th className="py-3 px-4 text-right">{t.table.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs">
              {registeredUsers.map((userRow) => {
                const isPrimaryAdmin =
                  Boolean(userRow.isPrimaryAdmin) ||
                  userRow.id === workspace.ownerUid ||
                  userRow.id === currentUid;
                const roleLabel = normalizeRoleLabel(userRow.role);
                const acc = accessByUid.get(userRow.id);
                const isRowBusy = updatingUserId === userRow.id;
                return (
                  <tr key={userRow.id} className="hover:bg-[#F7F8FA]/60">
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#1A1F1D] flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5 text-[#176B50] shrink-0" />
                        <span>{userRow.name}</span>
                        {isPrimaryAdmin && (
                          <span className="text-[11px] font-mono text-[#176B50]">
                            (Admin)
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#6B7280] mt-0.5">
                        {userRow.email || userRow.id}
                        {userRow.phone ? ` · ${userRow.phone}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {!isPrimaryAdmin ? (
                        <select
                          disabled={isRowBusy}
                          value={roleLabel === 'manager' ? 'manager' : 'member'}
                          onChange={(e) =>
                            handleUserRoleChange(userRow, e.target.value as 'member' | 'manager')
                          }
                          className="px-2.5 py-1.5 text-xs border border-[#E5E7EB] rounded-md bg-white disabled:opacity-60"
                        >
                          <option value="member">Member</option>
                          <option value="manager">Manager (Notice Only)</option>
                        </select>
                      ) : (
                        <span className="font-medium text-[#176B50]">Owner / Admin</span>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {!isPrimaryAdmin ? (
                        <select
                          disabled={isRowBusy}
                          value={userRow.accountStatus || 'active'}
                          onChange={(e) =>
                            handleUserStatusChange(userRow, e.target.value as AccountStatus)
                          }
                          className="px-2.5 py-1.5 text-xs border border-[#E5E7EB] rounded-md bg-white disabled:opacity-60"
                        >
                          <option value="active">Active</option>
                          <option value="inactive">Inactive</option>
                          <option value="suspended">Suspended</option>
                        </select>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#E8F5EF] text-[#176B50] text-[11px] font-medium capitalize">
                          {userRow.accountStatus || 'active'}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {acc ? (
                        <select
                          value={acc.memberId || ''}
                          onChange={(e) => handleMemberLink(acc, e.target.value)}
                          className="px-2.5 py-1.5 text-xs border border-[#E5E7EB] rounded-md bg-white"
                        >
                          <option value="">Unlinked</option>
                          {members.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.fullName} ({m.memberCode})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-[#4B5563]">
                          {members.find((m) => m.id === userRow.memberId)?.fullName ||
                            userRow.memberCode ||
                            '—'}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {!isPrimaryAdmin && acc && (
                        <button
                          type="button"
                          onClick={() => setRevokeTarget(acc)}
                          className="p-1.5 rounded-md text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                          title="Revoke workspace access"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Member Accounts Directory */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center gap-2">
          <Users className="w-4 h-4 text-[#176B50]" />
          <div>
            <h3 className="text-sm font-semibold text-[#1A1F1D]">
              Member Accounts Directory ({memberDirectory.length})
            </h3>
            <p className="text-[11px] text-[#6B7280]">
              All MessMate member ledger records associated with {workspace.name}.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                <th className="py-2.5 px-4">Code</th>
                <th className="py-2.5 px-4">Member Name</th>
                <th className="py-2.5 px-4">Contact</th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-4">Ledger Status</th>
                <th className="py-2.5 px-4">Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs">
              {memberDirectory.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-center text-[#6B7280]">
                    No member accounts created yet.
                  </td>
                </tr>
              ) : (
                memberDirectory.map((m) => (
                  <tr key={m.id} className="hover:bg-[#F7F8FA]/60">
                    <td className="py-2.5 px-4 font-mono text-[11px] text-[#176B50] whitespace-nowrap">
                      {m.memberCode}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-[#1A1F1D] whitespace-nowrap">
                      {m.fullName}
                    </td>
                    <td className="py-2.5 px-4 text-[#4B5563]">
                      {m.email || m.phone || '—'}
                    </td>
                    <td className="py-2.5 px-4 capitalize text-[#374151] whitespace-nowrap">
                      {normalizeRoleLabel(m.role)}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium capitalize ${
                          m.status === 'active'
                            ? 'bg-[#E8F5EF] text-[#176B50]'
                            : 'bg-[#F3F4F6] text-[#6B7280]'
                        }`}
                      >
                        {m.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[#6B7280] whitespace-nowrap">
                      {m.joiningDate || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create New Member / Manager Account */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2.5 pb-3 border-b border-[#E5E7EB]">
          <div className="w-8 h-8 rounded-lg bg-[#E8F5EF] text-[#176B50] flex items-center justify-center shrink-0">
            <UserPlus className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#1A1F1D]">
              Create New Member / Manager Account (Email &amp; Password)
            </h3>
            <p className="text-[11px] text-[#6B7280]">
              Create a user account directly from the Admin Panel without signing out of your Admin session.
            </p>
          </div>
        </div>

        <form onSubmit={handleCreateUserSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-medium text-[#374151] mb-1">Full Name</label>
              <input
                type="text"
                required
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                placeholder="Full name"
                className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#374151] mb-1">Gmail / Email</label>
              <input
                type="email"
                required
                value={createEmail}
                onChange={(e) => setCreateEmail(e.target.value)}
                placeholder="name@gmail.com"
                className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#374151] mb-1">
                Password (min 8 chars)
              </label>
              <div className="relative">
                <input
                  type={showCreatePassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={createPassword}
                  onChange={(e) => setCreatePassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-3 pr-9 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                />
                <button
                  type="button"
                  onClick={() => setShowCreatePassword((v) => !v)}
                  aria-label={showCreatePassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#1A1F1D]"
                >
                  {showCreatePassword ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
            <div>
              <label className="block font-medium text-[#374151] mb-1">Phone (optional)</label>
              <input
                type="tel"
                value={createPhone}
                onChange={(e) => setCreatePhone(e.target.value)}
                placeholder="+880 17XX-XXXXXX"
                className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#374151] mb-1">Access Role</label>
              <select
                value={createRole}
                onChange={(e) => setCreateRole(e.target.value as 'manager' | 'member')}
                className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg bg-white focus:outline-none focus:border-[#176B50]"
              >
                <option value="member">Member (Portal Only)</option>
                <option value="manager">Manager (Member Portal + Notice Management)</option>
              </select>
            </div>
            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-[#374151] cursor-pointer">
                <input
                  type="checkbox"
                  checked={createMemberRecord}
                  onChange={(e) => setCreateMemberRecord(e.target.checked)}
                  className="rounded border-[#D1D5DB] text-[#176B50] focus:ring-[#176B50]"
                />
                <span>Create member ledger record</span>
              </label>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-[#6B7280]">
              {isFirebaseMode
                ? 'In Firebase mode, new accounts receive a verification email link before signing in.'
                : 'New accounts are saved securely with hashed passwords and attach directly to MessMate.'}
            </p>
            <button
              type="submit"
              disabled={creatingUser}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60 shrink-0"
            >
              {creatingUser ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <UserPlus className="w-3.5 h-3.5" />
              )}
              Create Account
            </button>
          </div>
        </form>
      </div>

      {/* Role-Based Admin Panel Security */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#E5E7EB]">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#E8F5EF] text-[#176B50] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#1A1F1D]">
                Role-Based Admin Panel Security
              </h3>
              <p className="text-[11px] text-[#6B7280]">
                Admin access is enforced server-side and in Firestore security rules—no Admin credentials are embedded in client code.
              </p>
            </div>
          </div>
          <div className="text-[11px] font-mono text-[#4B5563] bg-[#F7F8FA] border border-[#E5E7EB] rounded-md px-2.5 py-1 self-start sm:self-auto">
            UID: {activeFirebaseUid}
          </div>
        </div>

        {isFirebaseMode ? (
          <>
            <form onSubmit={handleGrantAdmin} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={newAdminUid}
                onChange={(e) => setNewAdminUid(e.target.value)}
                placeholder="Firebase User UID"
                className="sm:col-span-5 px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
              <input
                type="email"
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder="Verified Google Email"
                className="sm:col-span-5 px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
              <button
                type="submit"
                disabled={savingAdmin}
                className="sm:col-span-2 py-2 px-3 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Grant Admin
              </button>
            </form>

            <div className="overflow-x-auto border border-[#E5E7EB] rounded-lg">
              <table className="w-full min-w-[520px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                    <th className="py-2.5 px-3.5">Verified Admin Email</th>
                    <th className="py-2.5 px-3.5">Firebase UID</th>
                    <th className="py-2.5 px-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9] text-xs">
                  {adminsLoading ? (
                    <tr>
                      <td colSpan={3} className="py-4 px-3.5 text-center text-[#6B7280]">
                        Loading authorized Firebase admins...
                      </td>
                    </tr>
                  ) : firebaseAdmins.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-4 px-3.5 text-center text-[#6B7280]">
                        Primary admin ({activeAdminEmail || 'verified admin'}) is active via Firestore rules.
                      </td>
                    </tr>
                  ) : (
                    firebaseAdmins.map((adm) => (
                      <tr key={adm.uid} className="hover:bg-[#F7F8FA]/60">
                        <td className="py-2.5 px-3.5 font-medium text-[#1A1F1D]">
                          {adm.email || '—'}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-[11px] text-[#4B5563]">
                          {adm.uid}
                        </td>
                        <td className="py-2.5 px-3.5 text-right">
                          {adm.uid !== activeFirebaseUid && (
                            <button
                              type="button"
                              onClick={() => setRevokeAdminTarget(adm)}
                              className="p-1 rounded-md text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                              title="Revoke System Admin"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="text-xs text-[#4B5563] leading-relaxed">
            Admin login is verified by the backend <code className="font-mono text-[11px] bg-[#F7F8FA] px-1.5 py-0.5 rounded border border-[#E5E7EB]">SystemAdminConfig</code> record and role-based middleware. Use the credential rotation form above whenever you want to change the Admin Gmail or password.
          </p>
        )}
      </div>

      <ConfirmDialog
        open={revokeTarget !== null}
        title="Revoke Workspace Access"
        message={`Remove ${revokeTarget?.displayName || ''} from this mess workspace? Historical member ledger records will remain intact.`}
        confirmLabel="Revoke Access"
        cancelLabel={t.cancel}
        tone="danger"
        loading={revoking}
        onConfirm={handleRevoke}
        onCancel={() => setRevokeTarget(null)}
      />

      <ConfirmDialog
        open={revokeAdminTarget !== null}
        title="Revoke System Admin Access"
        message={`Remove system Admin Panel access for ${revokeAdminTarget?.email || revokeAdminTarget?.uid || ''}?`}
        confirmLabel="Revoke Admin"
        cancelLabel={t.cancel}
        tone="danger"
        loading={savingAdmin}
        onConfirm={handleConfirmRevokeAdmin}
        onCancel={() => setRevokeAdminTarget(null)}
      />

      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E7EB]">
              <h3 className="text-sm font-semibold text-[#1A1F1D]">
                Decline Manager Request
              </h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="p-1 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#4B5563]">
              Decline the Manager role application from{' '}
              <span className="font-semibold text-[#1A1F1D]">{rejectTarget.fullName}</span> (
              {rejectTarget.phone})? The user will retain Member-only permissions.
            </p>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Optional Note for Applicant
              </label>
              <input
                type="text"
                maxLength={300}
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder="Reason or note (optional)"
                className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E5E7EB]">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-3.5 py-2 text-xs font-medium border border-[#E5E7EB] rounded-lg"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={processingRequestId === rejectTarget.id}
                onClick={handleConfirmRejectManager}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#DC2626] text-white text-xs font-medium rounded-lg hover:bg-[#B91C1C] disabled:opacity-60"
              >
                {processingRequestId === rejectTarget.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                Decline Request
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
