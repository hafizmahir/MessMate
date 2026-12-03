import React, { useEffect, useState } from 'react';
import { Camera, Loader2, Mail, Phone, Shield, User, X } from 'lucide-react';
import {
  FIELD_LIMITS,
  GENERATED_AVATARS,
  normalizeRoleLabel,
  type MessMember,
  type UserProfile,
  type UserRole,
} from '../../types/messmate';
import { uploadImageFile } from '../../services/apiClient';
import { getMemberPrivateContact, updateOwnProfile } from '../../services/messService';
import { Avatar } from '../ui/Avatar';
import { useToast } from './Feedback';

export async function compressAvatarToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format. Please select a JPG or PNG image.'));
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Unable to process image in this browser.'));
          return;
        }
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

        let quality = 0.8;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > FIELD_LIMITS.PHOTO_URL_MAX && quality > 0.35) {
          quality -= 0.12;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        if (dataUrl.length > FIELD_LIMITS.PHOTO_URL_MAX) {
          reject(new Error('Image is still too large after compression. Please pick a smaller image.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadOrCompressAvatar(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WebP).');
  }
  try {
    const uploaded = await uploadImageFile(file, 'avatars');
    if (uploaded?.url) return uploaded.url;
  } catch {
    // Fallback to compact JPEG Data URL when Cloudinary/backend upload is unavailable
  }
  return compressAvatarToDataUrl(file);
}

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
  userProfile: UserProfile;
  userRole: UserRole;
  workspaceId: string;
  memberRecord?: MessMember | null;
  onProfileUpdated: (updated: UserProfile) => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  onClose,
  userProfile,
  userRole,
  workspaceId,
  memberRecord,
  onProfileUpdated,
}) => {
  const { notify } = useToast();
  const [displayName, setDisplayName] = useState(userProfile.displayName);
  const [photoUrl, setPhotoUrl] = useState(
    userProfile.photoUrl || memberRecord?.photoUrl || ''
  );
  const [phone, setPhone] = useState(userProfile.phone || memberRecord?.phone || '');
  const [address, setAddress] = useState(userProfile.address || memberRecord?.address || '');
  const [emergencyContact, setEmergencyContact] = useState(
    userProfile.emergencyContact || memberRecord?.emergencyContact || ''
  );
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDisplayName(userProfile.displayName || '');
    setPhotoUrl(userProfile.photoUrl || memberRecord?.photoUrl || '');
    setPhone(userProfile.phone || memberRecord?.phone || '');
    setAddress(userProfile.address || memberRecord?.address || '');
    setEmergencyContact(userProfile.emergencyContact || memberRecord?.emergencyContact || '');

    if (workspaceId && (userProfile.memberId || memberRecord?.id)) {
      const mId = userProfile.memberId || memberRecord?.id || '';
      if (mId) {
        getMemberPrivateContact(workspaceId, mId)
          .then((contact) => {
            if (!contact) return;
            setPhone((prev) => prev || contact.phone || '');
            setAddress((prev) => prev || contact.address || '');
            setEmergencyContact((prev) => prev || contact.emergencyContact || '');
          })
          .catch(() => {});
      }
    }
  }, [open, userProfile, memberRecord, workspaceId]);

  if (!open) return null;

  const roleLabel = normalizeRoleLabel(userRole);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const url = await uploadOrCompressAvatar(file);
      setPhotoUrl(url);
      notify('Profile photo ready. Click Save Profile to apply.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to process image.', 'error');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      notify('Full name cannot be empty.', 'error');
      return;
    }
    setSaving(true);
    try {
      const updated = await updateOwnProfile({
        uid: userProfile.uid,
        messId: workspaceId,
        memberId: userProfile.memberId || memberRecord?.id,
        displayName: displayName.trim(),
        photoUrl: photoUrl.trim() || undefined,
        phone: phone.trim(),
        address: address.trim(),
        emergencyContact: emergencyContact.trim(),
      });
      onProfileUpdated({
        ...updated,
        photoUrl: photoUrl.trim() || updated.photoUrl,
        phone: phone.trim() || updated.phone,
        address: address.trim() || updated.address,
        emergencyContact: emergencyContact.trim() || updated.emergencyContact,
      });
      notify('Profile and picture saved successfully.', 'success');
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
    >
      <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-lg w-full p-5 sm:p-6 shadow-xl my-auto">
        <div className="flex items-center justify-between pb-4 border-b border-[#E5E7EB]">
          <div>
            <h2 id="profile-modal-title" className="text-base font-semibold text-[#1A1F1D]">
              Account Profile &amp; Photo
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              View your account details and update your display picture.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA] hover:text-[#1A1F1D]"
            aria-label="Close profile dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          {/* Avatar Upload & Preview */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-xl bg-[#F7F8FA] border border-[#E5E7EB]">
            <Avatar src={photoUrl || undefined} name={displayName || userProfile.displayName} size="xl" />
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[#1A1F1D] truncate">
                  {displayName || userProfile.displayName}
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#E8F5EF] text-[#176B50] text-[11px] font-medium capitalize">
                  <Shield className="w-3 h-3" />
                  {roleLabel}
                </span>
                {memberRecord?.memberCode && (
                  <span className="text-[11px] font-mono text-[#6B7280]">
                    {memberRecord.memberCode}
                  </span>
                )}
              </div>

              <div className="text-xs text-[#6B7280] flex items-center gap-1.5 truncate">
                <Mail className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{userProfile.email}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#176B50] text-white text-xs font-medium hover:bg-[#125540] cursor-pointer transition-colors">
                  {uploadingPhoto ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Camera className="w-3.5 h-3.5" />
                  )}
                  <span>Change Picture</span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingPhoto}
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                </label>

                <div className="flex items-center gap-1.5">
                  {GENERATED_AVATARS.map((preset, idx) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setPhotoUrl(preset)}
                      title={`Preset avatar ${idx + 1}`}
                      className={`rounded-lg p-0.5 border transition-colors ${
                        photoUrl === preset
                          ? 'border-[#176B50] bg-[#E8F5EF]'
                          : 'border-transparent hover:border-[#D1D5DB]'
                      }`}
                    >
                      <Avatar src={preset} name={`Preset ${idx + 1}`} size="sm" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                <span className="inline-flex items-center gap-1">
                  <User className="w-3 h-3 text-[#6B7280]" />
                  Full Name
                </span>
              </label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.DISPLAY_NAME_MAX}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3 h-3 text-[#6B7280]" />
                  Phone Number
                </span>
              </label>
              <input
                type="tel"
                maxLength={FIELD_LIMITS.PHONE_MAX}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+880 17XX-XXXXXX"
                className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Room / Address
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.ADDRESS_MAX}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Room # / Home address"
                className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Emergency Contact
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.EMERGENCY_MAX}
                value={emergencyContact}
                onChange={(e) => setEmergencyContact(e.target.value)}
                placeholder="Name & phone"
                className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-[#E5E7EB] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium border border-[#E5E7EB] rounded-lg text-[#374151] hover:bg-[#F7F8FA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploadingPhoto}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Profile
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
