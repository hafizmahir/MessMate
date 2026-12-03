import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  Loader2,
  Plus,
  Search,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import {
  FIELD_LIMITS,
  GENERATED_AVATARS,
  isManagerOrOwner,
  isOwnerOrAdmin,
  normalizeRoleLabel,
  type CurrencyCode,
  type DepositRecord,
  type LanguageCode,
  type MealEntry,
  type MemberAccountSummary,
  type MemberPrivateContact,
  type MemberStatus,
  type MessMember,
  type SharedExpense,
  type UserRole,
} from '../../types/messmate';
import { uploadOrCompressAvatar } from '../shared/ProfileModal';
import {
  addMember,
  deactivateMember,
  getMemberPrivateContact,
  restoreMember,
  updateMember,
} from '../../services/messService';
import { formatCurrency, formatMeals, getTodayISO } from '../../utils/calculations';
import { useTranslation } from '../../hooks/useTranslation';
import { Avatar } from '../ui/Avatar';
import { ConfirmDialog, useToast } from '../shared/Feedback';

const memberFormSchema = z.object({
  memberCode: z.string().trim().min(2, 'Member ID is required').max(FIELD_LIMITS.MEMBER_CODE_MAX),
  fullName: z.string().trim().min(2, 'Full name is required').max(FIELD_LIMITS.DISPLAY_NAME_MAX),
  phone: z.string().trim().min(4, 'Phone number is required').max(FIELD_LIMITS.PHONE_MAX),
  email: z.string().max(FIELD_LIMITS.EMAIL_MAX).optional(),
  address: z.string().max(FIELD_LIMITS.ADDRESS_MAX).optional(),
  emergencyContact: z.string().max(FIELD_LIMITS.EMERGENCY_MAX).optional(),
  joiningDate: z.string().min(10, 'Joining date is required'),
  leavingDate: z.string().optional(),
  monthlyFixedCharge: z.string(),
  previousBalance: z.string(),
  otherIndividualCharges: z.string(),
  role: z.enum(['owner', 'super_admin', 'admin', 'manager', 'member']),
  status: z.enum(['active', 'inactive']),
  photoUrl: z.string().max(FIELD_LIMITS.PHOTO_URL_MAX).optional(),
});

type MemberFormValues = z.infer<typeof memberFormSchema>;

interface MembersViewProps {
  messId: string;
  currentUid: string;
  actorName: string;
  userRole: UserRole;
  language: LanguageCode;
  currency: CurrencyCode;
  defaultFixedCharge: number;
  members: MessMember[];
  memberSummaries: MemberAccountSummary[];
  meals: MealEntry[];
  deposits: DepositRecord[];
  expenses: SharedExpense[];
  onOpenAccountStatement: (memberId: string) => void;
}

type SortKey = 'code' | 'name' | 'meals' | 'balance';

export const MembersView: React.FC<MembersViewProps> = ({
  messId,
  currentUid,
  actorName,
  userRole,
  language,
  currency,
  defaultFixedCharge,
  members,
  memberSummaries,
  meals,
  deposits,
  expenses,
  onOpenAccountStatement,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const canManage = isManagerOrOwner(userRole);
  const isAdmin = isOwnerOrAdmin(userRole);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | MemberStatus>('all');
  const [roleFilter, setRoleFilter] = useState<'all' | 'owner' | 'manager' | 'member'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('code');
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(1);
  const pageSize = 8;

  // Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<MessMember | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusTarget, setStatusTarget] = useState<MessMember | null>(null);
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<MemberFormValues>({
    resolver: zodResolver(memberFormSchema),
    defaultValues: {
      memberCode: 'MM-1001',
      fullName: '',
      phone: '',
      email: '',
      address: '',
      emergencyContact: '',
      joiningDate: getTodayISO(),
      monthlyFixedCharge: String(defaultFixedCharge),
      previousBalance: '0',
      otherIndividualCharges: '0',
      role: 'member',
      status: 'active',
      photoUrl: GENERATED_AVATARS[0],
    },
  });

  const watchedPhoto = watch('photoUrl') || GENERATED_AVATARS[0];
  const watchedFullName = watch('fullName') || 'Avatar';

  // View Details Drawer
  const [detailMember, setDetailMember] = useState<MessMember | null>(null);
  const [detailContact, setDetailContact] = useState<MemberPrivateContact | null>(null);
  const [loadingContact, setLoadingContact] = useState(false);
  const [detailTab, setDetailTab] = useState<'deposits' | 'meals' | 'expenses' | 'dues'>('deposits');

  const summaryMap = useMemo(() => {
    const map = new Map<string, MemberAccountSummary>();
    memberSummaries.forEach((s) => map.set(s.member.id, s));
    return map;
  }, [memberSummaries]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = members.filter((m) => {
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (roleFilter !== 'all' && normalizeRoleLabel(m.role) !== roleFilter) return false;
      if (q) {
        const hit =
          m.fullName.toLowerCase().includes(q) ||
          m.memberCode.toLowerCase().includes(q) ||
          m.role.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      const sa = summaryMap.get(a.id);
      const sb = summaryMap.get(b.id);
      let cmp = 0;
      if (sortBy === 'code') cmp = a.memberCode.localeCompare(b.memberCode);
      else if (sortBy === 'name') cmp = a.fullName.localeCompare(b.fullName);
      else if (sortBy === 'meals') cmp = (sa?.totalMeals || 0) - (sb?.totalMeals || 0);
      else if (sortBy === 'balance') cmp = (sa?.currentBalance || 0) - (sb?.currentBalance || 0);
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [members, search, statusFilter, roleFilter, sortBy, sortAsc, summaryMap]);

  const totalPages = Math.max(1, Math.ceil(filteredMembers.length / pageSize));
  const pagedMembers = filteredMembers.slice((page - 1) * pageSize, page * pageSize);

  const openAddModal = () => {
    setEditingMember(null);
    const nextNum = 1001 + members.length;
    reset({
      memberCode: `MM-${nextNum}`,
      fullName: '',
      phone: '',
      email: '',
      address: '',
      emergencyContact: '',
      joiningDate: getTodayISO(),
      monthlyFixedCharge: String(defaultFixedCharge),
      previousBalance: '0',
      otherIndividualCharges: '0',
      role: 'member',
      status: 'active',
      photoUrl: GENERATED_AVATARS[members.length % GENERATED_AVATARS.length],
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = async (member: MessMember) => {
    setEditingMember(member);
    reset({
      memberCode: member.memberCode,
      fullName: member.fullName,
      joiningDate: member.joiningDate,
      leavingDate: member.leavingDate || '',
      monthlyFixedCharge: String(member.monthlyFixedCharge),
      previousBalance: String(member.previousBalance),
      otherIndividualCharges: String(member.otherIndividualCharges),
      role: normalizeRoleLabel(member.role),
      status: member.status,
      photoUrl: member.photoUrl || GENERATED_AVATARS[0],
      phone: member.phone || '',
      email: member.email || '',
      address: member.address || '',
      emergencyContact: member.emergencyContact || '',
    });
    setFormError(null);
    setModalOpen(true);

    if (!member.phone && (canManage || member.linkedUid === currentUid)) {
      try {
        const contact = await getMemberPrivateContact(messId, member.id);
        if (contact) {
          setValue('phone', contact.phone || '');
          setValue('email', contact.email || '');
          setValue('address', contact.address || '');
          setValue('emergencyContact', contact.emergencyContact || '');
        }
      } catch {
        // Non-blocking
      }
    }
  };

  const openDetailDrawer = async (member: MessMember) => {
    setDetailMember(member);
    setDetailTab('deposits');
    if (member.phone) {
      setDetailContact({
        messId,
        memberId: member.id,
        phone: member.phone,
        email: member.email,
        address: member.address,
        emergencyContact: member.emergencyContact,
      });
      return;
    }
    setDetailContact(null);
    if (canManage || member.linkedUid === currentUid) {
      setLoadingContact(true);
      try {
        const contact = await getMemberPrivateContact(messId, member.id);
        setDetailContact(contact);
      } catch {
        setDetailContact(null);
      } finally {
        setLoadingContact(false);
      }
    }
  };

  const onSubmitMember = async (values: MemberFormValues) => {
    setFormError(null);
    try {
      if (editingMember) {
        await updateMember(
          messId,
          editingMember.id,
          {
            fullName: values.fullName.trim(),
            status: values.status,
            role: values.role,
            leavingDate: values.leavingDate?.trim() || undefined,
            monthlyFixedCharge: Number(values.monthlyFixedCharge) || 0,
            previousBalance: Number(values.previousBalance) || 0,
            otherIndividualCharges: Number(values.otherIndividualCharges) || 0,
            photoUrl: values.photoUrl?.trim(),
            phone: values.phone.trim(),
            email: values.email?.trim(),
            address: values.address?.trim(),
            emergencyContact: values.emergencyContact?.trim(),
          },
          isAdmin,
          currentUid,
          actorName
        );
        notify(`Updated member ${values.fullName}.`, 'success');
      } else {
        await addMember(messId, currentUid, actorName, {
          memberCode: values.memberCode.trim() || `MM-${1001 + members.length}`,
          fullName: values.fullName.trim(),
          status: values.status,
          role: values.role,
          joiningDate: values.joiningDate,
          monthlyFixedCharge: Number(values.monthlyFixedCharge) || 0,
          previousBalance: Number(values.previousBalance) || 0,
          otherIndividualCharges: Number(values.otherIndividualCharges) || 0,
          photoUrl: values.photoUrl?.trim(),
          phone: values.phone.trim(),
          email: values.email?.trim(),
          address: values.address?.trim(),
          emergencyContact: values.emergencyContact?.trim(),
        });
        notify(`Added member ${values.fullName}.`, 'success');
      }
      setModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save member.';
      setFormError(msg);
      notify(msg, 'error');
    }
  };

  const handleConfirmToggleStatus = async () => {
    if (!statusTarget) return;
    setTogglingStatus(true);
    const nextStatus: MemberStatus = statusTarget.status === 'active' ? 'inactive' : 'active';
    try {
      if (nextStatus === 'inactive') {
        await deactivateMember(messId, statusTarget.id, getTodayISO());
      } else {
        await restoreMember(messId, statusTarget.id);
      }
      notify(`${statusTarget.fullName} marked as ${nextStatus}.`, 'info');
      setStatusTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update status.', 'error');
    } finally {
      setTogglingStatus(false);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const url = await uploadOrCompressAvatar(file);
      setValue('photoUrl', url);
      notify('Profile photo ready.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Photo upload failed.', 'error');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleSortClick = (key: SortKey) => {
    if (sortBy === key) setSortAsc(!sortAsc);
    else {
      setSortBy(key);
      setSortAsc(true);
    }
  };

  const detailSummary = detailMember ? summaryMap.get(detailMember.id) : undefined;

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">{t.nav.members}</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Deactivating a member preserves all historical meals, deposits, and financial statements.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Member
          </button>
        )}
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by member name or ID..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-[#F7F8FA] rounded-lg border border-[#E5E7EB]">
            {(['all', 'active', 'inactive'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setStatusFilter(st);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors ${
                  statusFilter === st
                    ? 'bg-white text-[#1A1F1D] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#1A1F1D]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value as 'all' | 'owner' | 'manager' | 'member');
              setPage(1);
            }}
            className="px-3 py-1.5 text-xs border border-[#E5E7EB] rounded-lg bg-white text-[#374151] focus:outline-none focus:border-[#176B50]"
          >
            <option value="all">All Roles</option>
            <option value="owner">Owner</option>
            <option value="manager">Manager</option>
            <option value="member">Member</option>
          </select>
        </div>
      </div>

      {/* Members Table */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => handleSortClick('code')}
                    className="inline-flex items-center gap-1 hover:text-[#1A1F1D]"
                  >
                    Member ID <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => handleSortClick('name')}
                    className="inline-flex items-center gap-1 hover:text-[#1A1F1D]"
                  >
                    Member <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4">Joined & Role</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => handleSortClick('meals')}
                    className="inline-flex items-center gap-1 hover:text-[#1A1F1D]"
                  >
                    Month Meals <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4 text-right">Fixed Charge</th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => handleSortClick('balance')}
                    className="inline-flex items-center gap-1 hover:text-[#1A1F1D]"
                  >
                    Current Balance <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs">
              {pagedMembers.map((member) => {
                const s = summaryMap.get(member.id);
                const balance = s?.currentBalance ?? 0;
                return (
                  <tr key={member.id} className="hover:bg-[#F7F8FA]/60 transition-colors">
                    <td className="py-3 px-4 font-mono text-[#4B5563] whitespace-nowrap">
                      {member.memberCode}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <Avatar src={member.photoUrl} name={member.fullName} size="sm" />
                        <span className="font-medium text-[#1A1F1D] whitespace-nowrap">
                          {member.fullName}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[#6B7280] whitespace-nowrap">
                      <span className="font-mono">{member.joiningDate}</span>
                      <span className="mx-1.5">·</span>
                      <span className="capitalize">{member.role}</span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`font-medium ${
                          member.status === 'active' ? 'text-[#176B50]' : 'text-[#6B7280]'
                        }`}
                      >
                        {member.status === 'active' ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#1A1F1D]">
                      {formatMeals(s?.totalMeals ?? 0)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                      {formatCurrency(member.monthlyFixedCharge, currency)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                        balance > 0 ? 'text-[#DC2626]' : 'text-[#176B50]'
                      }`}
                    >
                      {formatCurrency(balance, currency)}
                      <span className="ml-1 text-[10px] font-normal">
                        {balance > 0 ? '(Due)' : balance < 0 ? '(Cr)' : ''}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openDetailDrawer(member)}
                          className="p-1.5 rounded-md text-[#4B5563] hover:text-[#176B50] hover:bg-[#E8F5EF]"
                          title="View Details"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(member)}
                              className="p-1.5 rounded-md text-[#4B5563] hover:text-[#1A1F1D] hover:bg-[#F3F4F6]"
                              title="Edit Member"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setStatusTarget(member)}
                              className={`p-1.5 rounded-md ${
                                member.status === 'active'
                                  ? 'text-[#6B7280] hover:text-[#D97706] hover:bg-[#FFFBEB]'
                                  : 'text-[#176B50] hover:bg-[#E8F5EF]'
                              }`}
                              title={
                                member.status === 'active'
                                  ? 'Deactivate Member (Preserves History)'
                                  : 'Reactivate Member'
                              }
                            >
                              {member.status === 'active' ? (
                                <UserMinus className="w-3.5 h-3.5" />
                              ) : (
                                <UserPlus className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {pagedMembers.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-xs text-[#6B7280]">
                    No members match the current search or filter criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-[#E5E7EB] flex items-center justify-between text-xs text-[#6B7280]">
          <span>
            Showing {pagedMembers.length} of {filteredMembers.length} members
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded-md border border-[#E5E7EB] disabled:opacity-40 hover:bg-[#F7F8FA]"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono px-2">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded-md border border-[#E5E7EB] disabled:opacity-40 hover:bg-[#F7F8FA]"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Add / Edit Member Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-[#E5E7EB]">
              <h3 className="text-base font-semibold text-[#1A1F1D]">
                {editingMember ? `Edit Member · ${editingMember.memberCode}` : 'Add New Member'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mt-4 p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmit(onSubmitMember)} className="mt-4 space-y-4">
              {/* Avatar Selector */}
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-2">
                  Profile Photo
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  {GENERATED_AVATARS.map((av) => (
                    <button
                      key={av}
                      type="button"
                      onClick={() => setValue('photoUrl', av)}
                      className={`p-0.5 rounded-lg border-2 transition-colors ${
                        watchedPhoto === av ? 'border-[#176B50]' : 'border-transparent'
                      }`}
                    >
                      <Avatar src={av} name={watchedFullName} size="md" />
                    </button>
                  ))}
                  <input
                    type="url"
                    {...register('photoUrl')}
                    placeholder="Or paste photo URL..."
                    className="flex-1 min-w-[160px] px-3 py-1.5 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                  />
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#F7F8FA] border border-[#E5E7EB] rounded-lg text-xs font-medium text-[#1A1F1D] hover:bg-[#EFEFF2] cursor-pointer">
                    {uploadingPhoto && <Loader2 className="w-3 h-3 animate-spin" />}
                    Upload
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoUpload}
                      disabled={uploadingPhoto}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Member ID</label>
                  <input
                    type="text"
                    disabled={Boolean(editingMember)}
                    {...register('memberCode')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg disabled:bg-[#F7F8FA]"
                  />
                  {errors.memberCode && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.memberCode.message}</p>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#374151] mb-1">Full Name</label>
                  <input
                    type="text"
                    {...register('fullName')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                  />
                  {errors.fullName && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.fullName.message}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    {...register('phone')}
                    placeholder="+880 17XX-XXXXXX"
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                  />
                  {errors.phone && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.phone.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Email</label>
                  <input
                    type="email"
                    {...register('email')}
                    placeholder="member@example.com"
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Address / Room</label>
                  <input
                    type="text"
                    {...register('address')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Emergency Contact
                  </label>
                  <input
                    type="text"
                    {...register('emergencyContact')}
                    placeholder="Name & phone"
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Joining Date
                  </label>
                  <input
                    type="date"
                    disabled={Boolean(editingMember)}
                    {...register('joiningDate')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg disabled:bg-[#F7F8FA]"
                  />
                  {errors.joiningDate && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.joiningDate.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Fixed Charge
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    {...register('monthlyFixedCharge')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Prev. Balance
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    {...register('previousBalance')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Other Charges
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    {...register('otherIndividualCharges')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Status</label>
                  <select
                    {...register('status')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive (Left Mess)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Role</label>
                  <select
                    disabled={!isAdmin}
                    {...register('role')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white disabled:bg-[#F7F8FA]"
                  >
                    <option value="member">Member</option>
                    <option value="manager">Manager</option>
                    <option value="owner">Owner</option>
                  </select>
                </div>
              </div>

              <div className="pt-3 border-t border-[#E5E7EB] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-[#4B5563] border border-[#E5E7EB] rounded-lg hover:bg-[#F7F8FA]"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#176B50] rounded-lg hover:bg-[#125540] disabled:opacity-60"
                >
                  {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingMember ? t.save : 'Create Member'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Member Detail Drawer */}
      {detailMember && (
        <div className="fixed inset-0 z-50 bg-black/35 flex justify-end">
          <div className="bg-white w-full max-w-lg h-full overflow-y-auto border-l border-[#E5E7EB] p-6 flex flex-col">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#E5E7EB]">
              <div className="flex items-center gap-3">
                <Avatar src={detailMember.photoUrl} name={detailMember.fullName} size="lg" />
                <div>
                  <h3 className="text-base font-semibold text-[#1A1F1D]">
                    {detailMember.fullName}
                  </h3>
                  <div className="text-xs text-[#6B7280] mt-0.5 font-mono">
                    {detailMember.memberCode} · {detailMember.role} · {detailMember.status}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailMember(null)}
                className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Contact PII (Isolated) */}
            <div className="mt-4 p-4 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] text-xs space-y-1.5">
              <div className="font-semibold text-[#1A1F1D] mb-1">Member Profile & Contact</div>
              {loadingContact ? (
                <div className="text-[#6B7280]">Loading isolated contact record...</div>
              ) : detailContact ? (
                <>
                  <div className="flex justify-between">
                    <span className="text-[#6B7280]">Phone</span>
                    <span className="font-mono text-[#1A1F1D]">{detailContact.phone}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#6B7280]">Email</span>
                    <span className="text-[#1A1F1D]">{detailContact.email || '—'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#6B7280]">Address</span>
                    <span className="text-[#1A1F1D]">{detailContact.address || '—'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#6B7280]">Emergency</span>
                    <span className="text-[#1A1F1D]">{detailContact.emergencyContact || '—'}</span>
                  </div>
                </>
              ) : (
                <div className="text-[#6B7280]">
                  Contact PII is restricted to mess managers and the member owner.
                </div>
              )}
            </div>

            {/* Financial Snapshot */}
            {detailSummary && (
              <div className="mt-4 grid grid-cols-3 gap-2.5 text-xs">
                <div className="p-3 rounded-lg border border-[#E5E7EB]">
                  <div className="text-[#6B7280]">Total Bill</div>
                  <div className="mt-1 font-mono tabular-nums font-semibold text-[#1A1F1D]">
                    {formatCurrency(detailSummary.totalBill, currency)}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-[#E5E7EB]">
                  <div className="text-[#6B7280]">Deposits</div>
                  <div className="mt-1 font-mono tabular-nums font-semibold text-[#176B50]">
                    {formatCurrency(detailSummary.totalDeposits, currency)}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-[#E5E7EB]">
                  <div className="text-[#6B7280]">Balance</div>
                  <div
                    className={`mt-1 font-mono tabular-nums font-semibold ${
                      detailSummary.currentBalance > 0 ? 'text-[#DC2626]' : 'text-[#176B50]'
                    }`}
                  >
                    {formatCurrency(detailSummary.currentBalance, currency)}
                  </div>
                </div>
              </div>
            )}

            {/* History Tabs */}
            <div className="mt-5 flex items-center gap-1 p-1 bg-[#F7F8FA] rounded-lg border border-[#E5E7EB]">
              {(['deposits', 'meals', 'expenses', 'dues'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setDetailTab(tab)}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                    detailTab === tab ? 'bg-white text-[#1A1F1D] shadow-xs' : 'text-[#6B7280]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="mt-3 flex-1 overflow-y-auto divide-y divide-[#F1F5F9] text-xs">
              {detailTab === 'deposits' &&
                deposits
                  .filter((d) => d.memberId === detailMember.id)
                  .map((d) => (
                    <div key={d.id} className="py-2.5 flex justify-between">
                      <div>
                        <div className="font-medium text-[#1A1F1D]">
                          {d.paymentMethod} · {d.receiptNumber}
                        </div>
                        <div className="text-[11px] text-[#6B7280] font-mono">{d.date}</div>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-[#176B50]">
                        +{formatCurrency(d.amount, currency)}
                      </span>
                    </div>
                  ))}
              {detailTab === 'meals' &&
                meals
                  .filter((m) => m.memberId === detailMember.id)
                  .map((m) => (
                    <div key={m.id} className="py-2.5 flex justify-between">
                      <span className="font-mono text-[#4B5563]">{m.date}</span>
                      <span className="font-mono tabular-nums text-[#1A1F1D]">
                        B:{formatMeals(m.breakfast)} L:{formatMeals(m.lunch)} D:
                        {formatMeals(m.dinner)} G:{formatMeals(m.guest)} ·{' '}
                        <strong>{formatMeals(m.totalMeals)}</strong>
                      </span>
                    </div>
                  ))}
              {detailTab === 'expenses' &&
                expenses
                  .filter((e) => e.paidByMemberId === detailMember.id)
                  .map((e) => (
                    <div key={e.id} className="py-2.5 flex justify-between">
                      <div>
                        <div className="font-medium text-[#1A1F1D]">{e.description}</div>
                        <div className="text-[11px] text-[#6B7280]">
                          {e.date} · {e.category} · {e.approvalStatus}
                        </div>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-[#1A1F1D]">
                        {formatCurrency(e.amount, currency)}
                      </span>
                    </div>
                  ))}
              {detailTab === 'dues' && detailSummary && (
                <div className="py-3 space-y-2">
                  <div className="flex justify-between">
                    <span className="text-[#6B7280]">Previous Carried Balance</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(detailSummary.previousBalance, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#6B7280]">Monthly Meal Cost</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(detailSummary.mealCost, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#6B7280]">Allocated Shared Expenses</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(detailSummary.allocatedSharedExpenses, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#6B7280]">Fixed & Individual Charges</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(
                        detailSummary.fixedCharges +
                          detailSummary.individualExpenses +
                          detailSummary.otherIndividualCharges,
                        currency
                      )}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-[#E5E7EB] flex justify-between font-semibold">
                    <span>Current Due Amount</span>
                    <span className="font-mono tabular-nums text-[#DC2626]">
                      {formatCurrency(detailSummary.dueAmount, currency)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-[#E5E7EB]">
              <button
                type="button"
                onClick={() => {
                  const id = detailMember.id;
                  setDetailMember(null);
                  onOpenAccountStatement(id);
                }}
                className="w-full py-2.5 px-4 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] transition-colors"
              >
                Open Full Account Statement
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(statusTarget)}
        title={statusTarget?.status === 'active' ? 'Deactivate Member' : 'Reactivate Member'}
        message={
          statusTarget?.status === 'active'
            ? `Deactivating ${statusTarget.fullName} stops future meal & shared expense allocation while preserving all historical financial records.`
            : `Reactivate ${statusTarget?.fullName} so they can be included in active meal entries and monthly calculations?`
        }
        confirmLabel={statusTarget?.status === 'active' ? 'Deactivate' : 'Reactivate'}
        cancelLabel={t.cancel}
        tone={statusTarget?.status === 'active' ? 'warning' : 'primary'}
        loading={togglingStatus}
        onConfirm={handleConfirmToggleStatus}
        onCancel={() => setStatusTarget(null)}
      />
    </div>
  );
};
