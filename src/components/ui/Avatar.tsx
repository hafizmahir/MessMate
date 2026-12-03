import React, { useEffect, useState } from 'react';
import { AUTH_DINING_IMAGE } from '../../types/messmate';

interface AvatarProps {
  src?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export const Avatar: React.FC<AvatarProps> = ({ src, name, size = 'md' }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const sizeClass =
    size === 'sm'
      ? 'w-7 h-7 text-[11px]'
      : size === 'lg'
        ? 'w-11 h-11 text-sm'
        : size === 'xl'
          ? 'w-16 h-16 text-lg'
          : 'w-9 h-9 text-xs';

  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'M';

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} rounded-lg object-cover border border-[#E5E7EB] shrink-0 bg-[#F7F8FA]`}
      />
    );
  }

  return (
    <div
      aria-label={name}
      className={`${sizeClass} rounded-lg bg-[#E8F5EF] text-[#176B50] font-semibold flex items-center justify-center border border-[#176B50]/15 shrink-0 select-none`}
    >
      {initials}
    </div>
  );
};

export const AuthHeroImage: React.FC = () => {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="w-full h-full bg-[#176B50] flex flex-col justify-between p-10 text-white">
        <div className="text-lg font-semibold tracking-tight">MessMate</div>
        <div>
          <p className="text-2xl font-semibold leading-snug max-w-md">
            Transparent daily meals, bazaar accounting, and monthly settlement for shared living.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#12382B]">
      <img
        src={AUTH_DINING_IMAGE}
        alt="Communal dining table at MessMate"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-black/15" />
      <div className="absolute inset-x-0 bottom-0 p-10 text-white">
        <p className="text-xs font-medium tracking-wide text-emerald-200 mb-2">
          Shared Living Accounting
        </p>
        <h2 className="text-2xl font-semibold leading-snug max-w-md text-balance">
          Every meal, bazaar trip, deposit, and utility bill reconciled in real time.
        </h2>
        <div className="mt-5 flex items-center gap-3 text-xs text-white/80">
          <span>Decimal Meal Tracking</span>
          <span aria-hidden="true">·</span>
          <span>Live Meal Rate</span>
          <span aria-hidden="true">·</span>
          <span>Member Statements</span>
        </div>
      </div>
    </div>
  );
};
