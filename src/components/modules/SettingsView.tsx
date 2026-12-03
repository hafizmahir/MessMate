import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Check, Copy, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import {
  FIELD_LIMITS,
  isOwnerOrAdmin,
  type CurrencyCode,
  type ExpenseAllocationRule,
  type LanguageCode,
  type MessWorkspace,
  type UserRole,
} from '../../types/messmate';
import { updateMessWorkspaceSettings, changeOwnPassword } from '../../services/messService';
import { useTranslation } from '../../hooks/useTranslation';
import { InfoTooltip, useToast } from '../shared/Feedback';

const settingsSchema = z.object({
  name: z.string().trim().min(2, 'Mess name is required').max(FIELD_LIMITS.MESS_NAME_MAX),
  address: z.string().max(FIELD_LIMITS.ADDRESS_MAX).optional(),
  currency: z.enum(['BDT', 'USD', 'INR']),
  defaultFixedCharge: z.string(),
  openingCashBalance: z.string(),
  expenseAllocationRule: z.enum(['equal', 'by_meal_count', 'custom']),
});

type SettingsFormValues = z.infer<typeof settingsSchema>;

interface SettingsViewProps {
  workspace: MessWorkspace;
  currentUid: string;
  actorName: string;
  userRole: UserRole;
  language: LanguageCode;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  workspace,
  currentUid,
  actorName,
  userRole,
  language,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const isOwner = isOwnerOrAdmin(userRole);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SettingsFormValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues: {
      name: workspace.name,
      address: workspace.address || '',
      currency: workspace.currency,
      defaultFixedCharge: String(workspace.defaultFixedCharge),
      openingCashBalance: String(workspace.openingCashBalance ?? 0),
      expenseAllocationRule: workspace.expenseAllocationRule,
    },
  });

  const onSubmit = async (values: SettingsFormValues) => {
    if (!isOwner) return;
    try {
      await updateMessWorkspaceSettings(
        workspace.id,
        {
          name: values.name,
          address: values.address || '',
          currency: values.currency as CurrencyCode,
          defaultFixedCharge: Math.max(0, Number(values.defaultFixedCharge) || 0),
          openingCashBalance: Number(values.openingCashBalance) || 0,
          expenseAllocationRule: values.expenseAllocationRule as ExpenseAllocationRule,
        },
        currentUid,
        actorName
      );
      notify('Mess workspace settings saved.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save settings.', 'error');
    }
  };

  const handleCopyInviteCode = () => {
    const code = workspace.messCode || workspace.id;
    navigator.clipboard.writeText(code);
    setCopiedCode(true);
    notify('Mess invite code copied.', 'info');
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleCopyMessId = () => {
    navigator.clipboard.writeText(workspace.id);
    setCopiedId(true);
    notify('Mess Workspace ID copied.', 'info');
    setTimeout(() => setCopiedId(false), 2000);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">{t.nav.settings}</h2>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Configure mess profile, currency, opening cash, shared expense rules, and member invite code.
        </p>
      </div>

      <section className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {workspace.messCode && (
            <div className="p-3.5 rounded-lg bg-[#E8F5EF]/50 border border-[#176B50]/20 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <div className="text-[#176B50] font-medium flex items-center">
                  Mess Invite Code
                  <InfoTooltip text="Share this short invite code with members so they can join this mess." />
                </div>
                <div className="font-mono font-bold text-[#1A1F1D] truncate mt-0.5">
                  {workspace.messCode}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyInviteCode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#E5E7EB] rounded-md text-[#1A1F1D] hover:bg-[#EFEFF2] shrink-0"
              >
                {copiedCode ? (
                  <Check className="w-3.5 h-3.5 text-[#176B50]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedCode ? 'Copied' : 'Copy Code'}
              </button>
            </div>
          )}

          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] flex items-center justify-between gap-3 text-xs">
            <div className="min-w-0">
              <div className="text-[#6B7280] flex items-center">
                Workspace ID
                <InfoTooltip text="Unique database identifier for this mess workspace." />
              </div>
              <div className="font-mono font-semibold text-[#1A1F1D] truncate mt-0.5">
                {workspace.id}
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopyMessId}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#E5E7EB] rounded-md text-[#1A1F1D] hover:bg-[#EFEFF2] shrink-0"
            >
              {copiedId ? (
                <Check className="w-3.5 h-3.5 text-[#176B50]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedId ? 'Copied' : 'Copy ID'}
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Mess Name</label>
              <input
                type="text"
                disabled={!isOwner}
                {...register('name')}
                className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg disabled:bg-[#F7F8FA]"
              />
              {errors.name && (
                <p className="mt-1 text-[11px] text-[#DC2626]">{errors.name.message}</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Address</label>
              <input
                type="text"
                disabled={!isOwner}
                {...register('address')}
                className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg disabled:bg-[#F7F8FA]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Currency</label>
              <select
                disabled={!isOwner}
                {...register('currency')}
                className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white disabled:bg-[#F7F8FA]"
              >
                <option value="BDT">BDT (৳)</option>
                <option value="USD">USD ($)</option>
                <option value="INR">INR (₹)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Default Fixed Seat Charge
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                disabled={!isOwner}
                {...register('defaultFixedCharge')}
                className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg disabled:bg-[#F7F8FA]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Opening Cash Balance
              </label>
              <input
                type="number"
                step="0.01"
                disabled={!isOwner}
                {...register('openingCashBalance')}
                className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg disabled:bg-[#F7F8FA]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Shared Expense Split Rule
              </label>
              <select
                disabled={!isOwner}
                {...register('expenseAllocationRule')}
                className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white disabled:bg-[#F7F8FA]"
              >
                <option value="equal">Equal per Active Member</option>
                <option value="by_meal_count">Proportional by Meal Count</option>
                <option value="custom">Custom Split Supported</option>
              </select>
            </div>
          </div>

          {isOwner ? (
            <div className="pt-2">
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60"
              >
                {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t.save}
              </button>
            </div>
          ) : (
            <p className="text-xs text-[#6B7280]">
              Only the Mess Owner can modify workspace billing configuration.
            </p>
          )}
        </form>
      </section>

      <section className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#176B50]" />
          <h3 className="text-sm font-semibold text-[#1A1F1D]">Change Account Password</h3>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (newPassword.length < 8) {
              notify('New password must be at least 8 characters.', 'error');
              return;
            }
            if (newPassword !== confirmPassword) {
              notify('New passwords do not match.', 'error');
              return;
            }
            setChangingPassword(true);
            try {
              await changeOwnPassword(currentPassword, newPassword);
              setCurrentPassword('');
              setNewPassword('');
              setConfirmPassword('');
              notify('Password changed successfully.', 'success');
            } catch (err) {
              notify(err instanceof Error ? err.message : 'Unable to change password.', 'error');
            } finally {
              setChangingPassword(false);
            }
          }}
          className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs"
        >
          <div>
            <label className="block font-medium text-[#374151] mb-1">Current Password</label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg"
            />
          </div>
          <div>
            <label className="block font-medium text-[#374151] mb-1">New Password (8+ chars)</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg"
            />
          </div>
          <div>
            <label className="block font-medium text-[#374151] mb-1">Confirm New Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg"
            />
          </div>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={changingPassword}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-[#E5E7EB] text-[#1A1F1D] text-xs font-medium rounded-lg hover:bg-[#F7F8FA]"
            >
              {changingPassword && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Update Password
            </button>
          </div>
        </form>
      </section>

      {isOwner && (
        <section className="bg-[#E8F5EF]/45 border border-[#176B50]/20 rounded-xl p-5 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#176B50] shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <h3 className="font-semibold text-[#1A1F1D]">
              Admin Gmail, Password &amp; Ownership Transfer
            </h3>
            <p className="text-[#4B5563] leading-relaxed">
              Manage Admin Gmail/password updates, Manager role requests, and permanent Admin Ownership Transfer from the{' '}
              <span className="font-semibold text-[#176B50]">User Management</span> section (or directly via{' '}
              <code className="font-mono text-[11px] bg-white px-1.5 py-0.5 rounded border border-[#E5E7EB]">
                /admin
              </code>
              ).
            </p>
          </div>
        </section>
      )}
    </div>
  );
};
