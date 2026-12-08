import {ShieldAlert, ShieldCheck} from 'lucide-react';
import React, {useState} from 'react';
import {apiFetch, setAuthToken} from '../lib/api.ts';
import type {AuthUser} from '../types.ts';

interface Props {
  needsAdminBootstrap: boolean;
  requiresSetupToken: boolean;
  onSuccess: (user: AuthUser) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export const AuthView: React.FC<Props> = ({needsAdminBootstrap, requiresSetupToken, onSuccess, onNotify}) => {
  const [mode, setMode] = useState<'login' | 'register' | 'reset' | 'bootstrap'>(
    needsAdminBootstrap ? 'bootstrap' : 'login'
  );

  // Form states
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [backupCode, setBackupCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [mfaPrompted, setMfaPrompted] = useState(false);
  const [dpdpConsent, setDpdpConsent] = useState(false);

  // Email verification & Reset states
  const [verifyCode, setVerifyCode] = useState('');
  const [devOtpHint, setDevOtpHint] = useState('');
  const [awaitingEmailVerify, setAwaitingEmailVerify] = useState(false);
  const [pendingUser, setPendingUser] = useState<AuthUser | null>(null);

  const [resetToken, setResetToken] = useState('');
  const [devResetHint, setDevResetHint] = useState('');

  // Admin MFA enrollment right after bootstrap
  const [mfaEnroll, setMfaEnroll] = useState<{secret: string; qrDataUrl: string; backupCodes: string[]} | null>(null);
  const [enrollOtp, setEnrollOtp] = useState('');
  const [busy, setBusy] = useState(false);

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<{
        token: string;
        user: AuthUser;
        mfaEnrollment: {secret: string; qrDataUrl: string; backupCodes: string[]};
      }>('/api/v1/auth/bootstrap-admin', {
        method: 'POST',
        body: JSON.stringify({name, email, password, phone, ...(requiresSetupToken ? {setupToken} : {})}),
      });
      setAuthToken(res.token);
      setPendingUser(res.user);
      setMfaEnroll(res.mfaEnrollment);
      onNotify('Super Admin account claimed. Enable 2FA below to secure your console.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bootstrap failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteBootstrapMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/v1/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({code: enrollOtp}),
      });
      if (pendingUser) {
        onSuccess({...pendingUser, mfaEnabled: true});
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid TOTP code', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<{token?: string; user?: AuthUser; mfaRequired?: boolean; message?: string}>(
        '/api/v1/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            ...(mfaPrompted ? (useBackupCode ? {backupCode} : {totpCode}) : {}),
          }),
        }
      );
      if (res.mfaRequired) {
        setMfaPrompted(true);
        onNotify(res.message || 'Enter your 6-digit authenticator code', 'ok');
        return;
      }
      if (res.token && res.user) {
        setAuthToken(res.token);
        onSuccess(res.user);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sign in failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<{
        token: string;
        user: AuthUser;
        verificationRequired?: boolean;
        devPreviewOtp?: string;
      }>('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify({name, email, phone, password, dpdpConsent, honeypot: ''}),
      });
      setAuthToken(res.token);
      setPendingUser(res.user);
      setAwaitingEmailVerify(true);
      if (res.devPreviewOtp) setDevOtpHint(res.devPreviewOtp);
      onNotify('Account created! Enter the 6-digit verification code.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Registration failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/v1/auth/verify-email/confirm', {
        method: 'POST',
        body: JSON.stringify({code: verifyCode}),
      });
      if (pendingUser) {
        onSuccess({...pendingUser, emailVerified: true});
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Verification failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  if (mfaEnroll && pendingUser) {
    return (
      <div className="max-w-md mx-4 sm:mx-auto my-8 sm:my-10 rounded-xl bg-white dark:bg-[#13161B] border border-neutral-200 dark:border-neutral-800 p-6 space-y-5">
        <div className="flex items-center gap-2 text-[#C84B16]">
          <ShieldCheck className="w-5 h-5" />
          <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">Mandatory Admin 2FA Setup</h2>
        </div>
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          Scan this QR code with Google Authenticator or 1Password, save your backup codes, and enter a 6-digit code to finish.
        </p>
        <div className="flex justify-center bg-white p-3 rounded-lg border border-neutral-200">
          <img src={mfaEnroll.qrDataUrl} alt="TOTP QR Code" className="w-44 h-44" />
        </div>
        <div className="text-xs font-mono-tabular bg-neutral-100 dark:bg-neutral-900 p-3 rounded-lg space-y-1 break-all">
          <div className="text-neutral-500">Manual key: {mfaEnroll.secret}</div>
          <div className="text-neutral-500 pt-1">Backup codes: {mfaEnroll.backupCodes.join(' · ')}</div>
        </div>
        <form onSubmit={handleCompleteBootstrapMfa} className="space-y-3">
          <input
            type="text"
            required
            placeholder="6-digit authenticator code"
            value={enrollOtp}
            onChange={(e) => setEnrollOtp(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm font-mono-tabular"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold"
          >
            {busy ? 'Verifying...' : 'Verify 2FA & Enter Console'}
          </button>
        </form>
      </div>
    );
  }

  if (awaitingEmailVerify && pendingUser) {
    return (
      <div className="max-w-md mx-4 sm:mx-auto my-8 sm:my-10 rounded-xl bg-white dark:bg-[#13161B] border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
        <h2 className="text-lg font-semibold">Verify Your Email</h2>
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          Enter the 6-digit verification code sent to <strong>{pendingUser.email}</strong> (expires in 5 minutes).
        </p>
        {devOtpHint && (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-900 dark:text-amber-200">
            Preview Verification Code (SMTP unset): <strong className="font-mono-tabular">{devOtpHint}</strong>
          </div>
        )}
        <form onSubmit={handleVerifyEmail} className="space-y-3">
          <input
            type="text"
            required
            maxLength={6}
            placeholder="6-digit OTP"
            value={verifyCode}
            onChange={(e) => setVerifyCode(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm font-mono-tabular"
          />
          <button type="submit" disabled={busy} className="w-full py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold">
            Verify Email &amp; Continue
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-4 sm:mx-auto my-8 sm:my-10 rounded-xl bg-white dark:bg-[#13161B] border border-neutral-200 dark:border-neutral-800 p-6 space-y-6">
      <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs">
        <button
          type="button"
          onClick={() => setMode('login')}
          className={`flex-1 py-1.5 px-2.5 rounded-md font-medium whitespace-nowrap ${mode === 'login' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => setMode('register')}
          className={`flex-1 py-1.5 px-2.5 rounded-md font-medium whitespace-nowrap ${mode === 'register' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
        >
          Buyer Sign Up
        </button>
        {needsAdminBootstrap && (
          <button
            type="button"
            onClick={() => setMode('bootstrap')}
            className={`flex-1 py-1.5 px-2.5 rounded-md font-medium whitespace-nowrap ${mode === 'bootstrap' ? 'bg-white dark:bg-neutral-900 shadow-sm text-[#C84B16]' : 'text-[#C84B16]'}`}
          >
            Claim Admin
          </button>
        )}
      </div>

      {mode === 'bootstrap' && needsAdminBootstrap && (
        <form onSubmit={handleBootstrapAdmin} className="space-y-3.5">
          <div className="flex items-start gap-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-900 dark:text-amber-200">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              First-run setup: claim the initial Super Admin account for your dealership. This form locks permanently after setup.
            </span>
          </div>
          <input
            type="text"
            required
            placeholder="Broker / Owner Full Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="email"
            required
            placeholder="Admin Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="tel"
            placeholder="Showroom Phone (e.g. +91 98450 24680)"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="password"
            required
            minLength={12}
            placeholder="Passphrase (min 12 characters)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          {requiresSetupToken && (
            <input
              type="password"
              required
              placeholder="Admin Setup Token (from environment)"
              value={setupToken}
              onChange={(e) => setSetupToken(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
            />
          )}
          <button type="submit" disabled={busy} className="w-full py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold">
            {busy ? 'Creating Admin...' : 'Claim Super Admin Account'}
          </button>
        </form>
      )}

      {mode === 'login' && (
        <form onSubmit={handleLogin} className="space-y-3.5">
          <h2 className="text-lg font-semibold">Sign in to your account</h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Works for Buyers, Dealership Staff, and Super Admins.
          </p>
          <input
            type="email"
            required
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="password"
            required
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          {mfaPrompted && (
            <div className="space-y-2">
              {!useBackupCode ? (
                <input
                  type="text"
                  required
                  placeholder="6-digit Authenticator Code"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm font-mono-tabular"
                />
              ) : (
                <input
                  type="text"
                  required
                  placeholder="Single-use Backup Code (e.g. A1B2C-3D4E5)"
                  value={backupCode}
                  onChange={(e) => setBackupCode(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm font-mono-tabular"
                />
              )}
              <button
                type="button"
                onClick={() => setUseBackupCode((v) => !v)}
                className="text-xs text-[#C84B16] hover:underline"
              >
                {useBackupCode ? 'Use 6-digit authenticator code instead' : 'Lost device? Use a backup code'}
              </button>
            </div>
          )}
          <button type="submit" disabled={busy} className="w-full py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold">
            {busy ? 'Signing in...' : 'Sign In'}
          </button>

          <div className="rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3 text-xs space-y-2">
            <div className="font-semibold text-neutral-800 dark:text-neutral-200 flex items-center justify-between">
              <span>Showroom Demo Accounts</span>
              <span className="text-[10px] uppercase font-bold text-[#C84B16] px-1.5 py-0.5 rounded bg-orange-100 dark:bg-orange-950/60">Ready</span>
            </div>
            <div className="space-y-1 text-neutral-600 dark:text-neutral-400">
              <div className="flex items-center justify-between gap-2">
                <span>Admin: <strong className="font-mono-tabular">admin@dakshinmotors.in</strong></span>
                <button
                  type="button"
                  onClick={() => {
                    setEmail('admin@dakshinmotors.in');
                    setPassword('DakshinAdmin2026!');
                  }}
                  className="text-xs font-semibold text-[#C84B16] hover:underline"
                >
                  Fill Admin
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Buyer: <strong className="font-mono-tabular">priya.v@example.in</strong></span>
                <button
                  type="button"
                  onClick={() => {
                    setEmail('priya.v@example.in');
                    setPassword('DakshinBuyer2026!');
                  }}
                  className="text-xs font-semibold text-[#C84B16] hover:underline"
                >
                  Fill Buyer
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMode('reset')}
            className="text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
          >
            Forgot password?
          </button>
        </form>
      )}

      {mode === 'register' && (
        <form onSubmit={handleRegister} className="space-y-3.5">
          <h2 className="text-lg font-semibold">Create Buyer Account</h2>
          <input
            type="text"
            required
            placeholder="Full Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="email"
            required
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="tel"
            required
            placeholder="Mobile Number (e.g. +91 98450 24680)"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="password"
            required
            minLength={12}
            placeholder="Password (min 12 chars, checked against breaches)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <label className="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
            <input
              type="checkbox"
              checked={dpdpConsent}
              onChange={(e) => setDpdpConsent(e.target.checked)}
              className="mt-0.5 accent-[#C84B16]"
            />
            <span>
              I consent to Dakshin Motors processing my contact details strictly for vehicle enquiries and test-ride scheduling under the Digital Personal Data Protection Act, 2023.
            </span>
          </label>
          <button type="submit" disabled={busy} className="w-full py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold">
            {busy ? 'Registering...' : 'Create Account'}
          </button>
        </form>
      )}

      {mode === 'reset' && (
        <div className="space-y-3.5">
          <h2 className="text-lg font-semibold">Reset Password</h2>
          <input
            type="email"
            placeholder="Registered email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await apiFetch<{devPreviewToken?: string; message: string}>('/api/v1/auth/password-reset/request', {
                  method: 'POST',
                  body: JSON.stringify({email}),
                });
                if (res.devPreviewToken) setDevResetHint(res.devPreviewToken);
                onNotify(res.message, 'ok');
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'Unable to send reset request', 'err');
              } finally {
                setBusy(false);
              }
            }}
            className="w-full py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold disabled:opacity-50"
          >
            {busy ? 'Requesting...' : 'Request Reset Token'}
          </button>
          {devResetHint && (
            <div className="text-xs bg-amber-50 dark:bg-amber-950/30 p-2 rounded font-mono-tabular break-all">
              Preview Reset Token: {devResetHint}
            </div>
          )}
          <input
            type="text"
            placeholder="Reset token"
            value={resetToken}
            onChange={(e) => setResetToken(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="password"
            placeholder="New password (min 12 chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <button
            type="button"
            onClick={async () => {
              try {
                await apiFetch('/api/v1/auth/password-reset/confirm', {
                  method: 'POST',
                  body: JSON.stringify({token: resetToken, newPassword: password}),
                });
                onNotify('Password updated! Please sign in.', 'ok');
                setMode('login');
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'Reset failed', 'err');
              }
            }}
            className="w-full py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold"
          >
            Update Password
          </button>
        </div>
      )}
    </div>
  );
};
