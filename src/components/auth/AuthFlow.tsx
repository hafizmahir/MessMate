import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type { UserProfile } from '../../types/messmate';
import {
  loginWithGoogle,
  loginWithPassword,
  registerUserAccount,
  requestPasswordResetEmail,
  resetPasswordWithToken,
} from '../../services/messService';
import { AuthHeroImage } from '../ui/Avatar';
import { OfflineIndicator, PWAInstallButton } from '../shared/PWAPrompts';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';
type PortalMode = 'member' | 'admin';

const GoogleLogoIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    aria-hidden="true"
    focusable="false"
  >
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
    />
  </svg>
);

function detectAdminPath(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  return path === '/admin' || path.startsWith('/admin/');
}

interface AuthFlowProps {
  currentUser: UserProfile | null;
  onAuthenticated: (profile: UserProfile) => void;
}

export const AuthFlow: React.FC<AuthFlowProps> = ({
  currentUser,
  onAuthenticated,
}) => {
  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() => detectAdminPath());
  const [mode, setMode] = useState<AuthMode>('login');
  const portalMode: PortalMode = isAdminRoute ? 'admin' : 'member';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [fullName, setFullName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const hadUserRef = useRef(Boolean(currentUser));

  useEffect(() => {

    const params = new URLSearchParams(window.location.search);
    const tokenFromUrl = params.get('resetToken');
    if (tokenFromUrl) {
      setResetToken(tokenFromUrl);
      setMode('reset');
    }

    const onPopState = () => {
      setIsAdminRoute(detectAdminPath());
      setMode('login');
      setError(null);
      setNotice(null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (currentUser) {
      hadUserRef.current = true;
    } else if (hadUserRef.current) {
      hadUserRef.current = false;
      setMode('login');
      setError(null);
      setNotice(null);
    }
  }, [currentUser]);

  const handleGoogleLogin = async () => {
    setError(null);
    setNotice(null);
    setGoogleLoading(true);
    try {
      const profile = await loginWithGoogle(portalMode);
      onAuthenticated(profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!email.trim() || !password) {
      setError('Please enter your email or phone number and password.');
      return;
    }
    setLoading(true);
    try {
      const profile = await loginWithPassword(email.trim(), password, portalMode);
      onAuthenticated(profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!fullName.trim() || !email.trim() || !password) {
      setError('Please fill in your full name, email, and password.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPass) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await registerUserAccount({
        name: fullName.trim(),
        email: email.trim(),
        phone: regPhone.trim(),
        password,
      });
      if (res.requiresVerification) {
        setNotice(
          res.message ||
            'Account created! Please check your email inbox and verify your address before signing in.'
        );
        setPassword('');
        setConfirmPass('');
        setMode('login');
      } else if (res.user) {
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!email.trim()) {
      setError('Enter the email address associated with your MessMate account.');
      return;
    }
    setLoading(true);
    try {
      const res = await requestPasswordResetEmail(email.trim());
      if (res.devResetToken) {
        setResetToken(res.devResetToken);
        setNotice(
          `${res.message} Since SMTP is not configured, your reset token has been pre-filled below—click "Have a reset token?" to set a new password.`
        );
      } else {
        setNotice(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process password reset request.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!resetToken.trim() || password.length < 8) {
      setError('Enter your reset token and a new password (minimum 8 characters).');
      return;
    }
    if (password !== confirmPass) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await resetPasswordWithToken(resetToken.trim(), password);
      setNotice(res.message);
      setMode('login');
      setPassword('');
      setConfirmPass('');
      if (window.location.search.includes('resetToken')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setLoading(false);
    }
  };

  // Screen 2: Direct Responsive Login / Register / Forgot / Reset Split View
  return (
    <div className="min-h-screen bg-[#F7F8FA] flex flex-col">
      <OfflineIndicator />
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12">
        <div className="hidden lg:block lg:col-span-6 xl:col-span-7">
          <AuthHeroImage />
        </div>

        <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between p-4 sm:p-8 lg:p-10 bg-[#F7F8FA]">
          <div className="w-full max-w-md mx-auto my-auto bg-white border border-[#E5E7EB] rounded-2xl p-6 sm:p-8 shadow-xs">
            <div>
              <div className="mb-6">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src="/assets/aistudio/image_af2b4e01.png"
                      alt="MessMate Bachelor Mess logo"
                      className="w-10 h-10 rounded-lg object-cover border border-[#176B50]/20 bg-[#203923] shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-base font-bold tracking-tight text-[#1A1F1D] leading-tight">
                        MessMate
                      </div>
                      <div className="text-[11px] font-medium text-[#6B7280] truncate">
                        Shared Living Ledger
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <PWAInstallButton compact />
                    {isAdminRoute && (
                      <button
                        type="button"
                        onClick={() => {
                          window.history.pushState({}, '', '/');
                          window.dispatchEvent(new PopStateEvent('popstate'));
                          setIsAdminRoute(false);
                          setMode('login');
                          setError(null);
                          setNotice(null);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#6B7280] hover:text-[#1A1F1D] px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA]"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        Member Login
                      </button>
                    )}
                  </div>
                </div>

              <h1 className="mt-5 text-2xl font-semibold text-[#1A1F1D] tracking-tight">
                {mode === 'login' &&
                  (isAdminRoute ? 'Admin Panel Sign In' : 'Sign in to your mess')}
                {mode === 'register' && 'Create your MessMate account'}
                {mode === 'forgot' && 'Reset your password'}
                {mode === 'reset' && 'Set a new password'}
              </h1>
              <p className="mt-1.5 text-xs sm:text-sm text-[#6B7280] leading-relaxed">
                {mode === 'login' &&
                  (isAdminRoute
                    ? 'Restricted login for authorized System Admin accounts only.'
                    : 'Track daily meals, bazaar expenses, deposits, and monthly settlements.')}
                {mode === 'register' && 'Create a Member account to access MessMate directly.'}
                {mode === 'forgot' && 'Enter your registered email to receive a password reset token.'}
                {mode === 'reset' && 'Paste the reset token and choose a new password (min 8 chars).'}
              </p>
            </div>

            {isAdminRoute && mode === 'login' && (
              <div className="mb-4 p-3 rounded-lg bg-[#E8F5EF]/75 border border-[#176B50]/20 text-[11px] text-[#14533D] flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#176B50] shrink-0 mt-0.5" />
                <span>
                  Admin Panel access is verified on the server and Firestore security rules for authorized System Admin accounts only. Public admin signup is disabled.
                </span>
              </div>
            )}

            {error && (
              <div className="mb-4 p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C] leading-relaxed">
                {error}
              </div>
            )}
            {notice && (
              <div className="mb-4 p-3 rounded-lg bg-[#E8F5EF] border border-[#176B50]/20 text-xs text-[#176B50] flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{notice}</span>
              </div>
            )}

            {mode === 'login' && (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1.5">
                    Email or Phone Number
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com or +880 17XX-XXXXXX"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F7F8FA]/60 border border-[#E5E7EB] rounded-lg focus:outline-none focus:bg-white focus:border-[#176B50] focus:ring-2 focus:ring-[#176B50]/15 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-[#F7F8FA]/60 border border-[#E5E7EB] rounded-lg focus:outline-none focus:bg-white focus:border-[#176B50] focus:ring-2 focus:ring-[#176B50]/15 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6B7280] hover:text-[#1A1F1D]"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <div className="flex justify-end mt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-xs font-medium text-[#176B50] hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading || googleLoading}
                  className="w-full py-2.5 px-4 bg-[#176B50] text-white text-sm font-semibold rounded-lg hover:bg-[#125540] disabled:opacity-60 transition-colors flex items-center justify-center gap-2 shadow-2xs"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  {portalMode === 'admin' ? 'Sign In to Admin Panel' : 'Sign In'}
                </button>
              </form>
            )}

            {mode === 'register' && !isAdminRoute && (
              <form onSubmit={handleRegister} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Your full name"
                    className="w-full px-3.5 py-2 text-sm bg-[#F7F8FA]/60 border border-[#E5E7EB] rounded-lg focus:outline-none focus:bg-white focus:border-[#176B50] focus:ring-2 focus:ring-[#176B50]/15"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2 text-sm bg-[#F7F8FA]/60 border border-[#E5E7EB] rounded-lg focus:outline-none focus:bg-white focus:border-[#176B50] focus:ring-2 focus:ring-[#176B50]/15"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">Phone</label>
                    <input
                      type="tel"
                      value={regPhone}
                      onChange={(e) => setRegPhone(e.target.value)}
                      placeholder="+880 17XX-XXXXXX"
                      className="w-full px-3.5 py-2 text-sm bg-[#F7F8FA]/60 border border-[#E5E7EB] rounded-lg focus:outline-none focus:bg-white focus:border-[#176B50] focus:ring-2 focus:ring-[#176B50]/15"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">Password</label>
                    <div className="relative">
                      <input
                        type={showRegPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Min 8 chars"
                        className="w-full pl-3.5 pr-9 py-2 text-sm bg-[#F7F8FA]/60 border border-[#E5E7EB] rounded-lg focus:outline-none focus:bg-white focus:border-[#176B50] focus:ring-2 focus:ring-[#176B50]/15"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPassword((prev) => !prev)}
                        aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[#6B7280] hover:text-[#1A1F1D]"
                      >
                        {showRegPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">Confirm</label>
                    <div className="relative">
                      <input
                        type={showRegPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={confirmPass}
                        onChange={(e) => setConfirmPass(e.target.value)}
                        placeholder="Repeat"
                        className="w-full pl-3.5 pr-9 py-2 text-sm bg-[#F7F8FA]/60 border border-[#E5E7EB] rounded-lg focus:outline-none focus:bg-white focus:border-[#176B50] focus:ring-2 focus:ring-[#176B50]/15"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPassword((prev) => !prev)}
                        aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[#6B7280] hover:text-[#1A1F1D]"
                      >
                        {showRegPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
                {password.length > 0 && password.length < 8 && (
                  <p className="text-[11px] text-[#B45309]">
                    Use at least 8 characters for a secure password.
                  </p>
                )}
                {confirmPass.length > 0 && password !== confirmPass && (
                  <p className="text-[11px] text-[#DC2626]">Passwords do not match yet.</p>
                )}
                <button
                  type="submit"
                  disabled={loading || googleLoading}
                  className="w-full py-2.5 px-4 bg-[#176B50] text-white text-sm font-semibold rounded-lg hover:bg-[#125540] disabled:opacity-60 transition-colors flex items-center justify-center gap-2 shadow-2xs"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Create Account
                </button>
              </form>
            )}

            {(mode === 'login' || (mode === 'register' && !isAdminRoute)) && (
              <>
                <div className="relative my-5">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-[#E5E7EB]" />
                  </div>
                  <div className="relative flex justify-center text-[11px]">
                    <span className="bg-white px-2.5 text-[#6B7280]">or continue with</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={loading || googleLoading}
                  className="w-full py-2.5 px-4 bg-white border border-[#D1D5DB] text-[#1A1F1D] text-sm font-medium rounded-lg hover:bg-[#F7F8FA] disabled:opacity-60 transition-colors flex items-center justify-center gap-2.5 shadow-2xs"
                >
                  {googleLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#176B50]" />
                  ) : (
                    <GoogleLogoIcon className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {isAdminRoute
                      ? 'Continue with Google (Admin)'
                      : 'Continue with Google'}
                  </span>
                </button>
              </>
            )}

            {mode === 'login' && !isAdminRoute && (
              <p className="text-center text-xs text-[#6B7280] pt-5">
                New to MessMate?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                    setNotice(null);
                  }}
                  className="font-semibold text-[#176B50] hover:underline"
                >
                  Create an account
                </button>
              </p>
            )}

            {mode === 'register' && (
              <p className="text-center text-xs text-[#6B7280] pt-5">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setNotice(null);
                  }}
                  className="font-semibold text-[#176B50] hover:underline"
                >
                  Sign in
                </button>
              </p>
            )}

              {mode === 'forgot' && (
                <form onSubmit={handleForgotPassword} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      Account Email
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 bg-[#176B50] text-white text-sm font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    Request Password Reset
                  </button>
                  <div className="flex items-center justify-between text-xs pt-2">
                    <button
                      type="button"
                      onClick={() => setMode('login')}
                      className="inline-flex items-center gap-1 text-[#6B7280] hover:text-[#1A1F1D]"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back to Login
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('reset')}
                      className="inline-flex items-center gap-1 font-medium text-[#176B50] hover:underline"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      Have a reset token?
                    </button>
                  </div>
                </form>
              )}

              {mode === 'reset' && (
                <form onSubmit={handleResetPassword} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      Reset Token
                    </label>
                    <input
                      type="text"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder="Paste reset token"
                      className="w-full px-3.5 py-2 text-sm font-mono border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        type={showResetPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Minimum 8 characters"
                        className="w-full pl-3.5 pr-10 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowResetPassword((prev) => !prev)}
                        aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[#6B7280] hover:text-[#1A1F1D]"
                      >
                        {showResetPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      Confirm New Password
                    </label>
                    <div className="relative">
                      <input
                        type={showResetPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={confirmPass}
                        onChange={(e) => setConfirmPass(e.target.value)}
                        placeholder="Repeat password"
                        className="w-full pl-3.5 pr-10 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowResetPassword((prev) => !prev)}
                        aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[#6B7280] hover:text-[#1A1F1D]"
                      >
                        {showResetPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 bg-[#176B50] text-white text-sm font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    Update Password
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className="inline-flex items-center gap-1 text-xs text-[#6B7280] hover:text-[#1A1F1D]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Login
                  </button>
                </form>
              )}
          </div>
        </div>

        <div className="pt-6 text-center text-[11px] font-medium text-[#6B7280]">
          Developed by <span className="text-[#176B50] font-semibold">HAFIZ</span>
        </div>
        </div>
      </div>
    </div>
  );
};
