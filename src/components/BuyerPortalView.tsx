import {KeyRound, LogOut, RefreshCw, ShieldCheck, Trash2} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {apiFetch, setAuthToken} from '../lib/api.ts';
import {formatINR, formatKm, formatOwners} from '../lib/format.ts';
import type {AuthUser, Vehicle} from '../types.ts';

interface Props {
  user: AuthUser;
  onOpenVehicle: (slug: string) => void;
  onOpenAdmin?: () => void;
  onRefreshActivity: () => void;
  onLogout: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export const BuyerPortalView: React.FC<Props> = ({
  user,
  onOpenVehicle,
  onOpenAdmin,
  onRefreshActivity,
  onLogout,
  onNotify,
}) => {
  const isStaffOrAdmin = ['SUPER_ADMIN', 'STAFF'].includes(user.role);
  const [tab, setTab] = useState<'activity' | 'security' | 'privacy'>(isStaffOrAdmin ? 'security' : 'activity');
  const [wishlist, setWishlist] = useState<Vehicle[]>([]);
  const [enquiries, setEnquiries] = useState<Array<Record<string, unknown>>>([]);
  const [testRides, setTestRides] = useState<Array<Record<string, unknown>>>([]);
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);

  // Staff/Admin TOTP MFA state
  const [mfaSetup, setMfaSetup] = useState<{secret: string; qrDataUrl: string; backupCodes: string[]} | null>(null);
  const [totpInput, setTotpInput] = useState('');

  // Buyer Email OTP verification state
  const [verifyOtp, setVerifyOtp] = useState('');
  const [devOtp, setDevOtp] = useState('');

  // Profile Reset / Change Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  const loadData = async () => {
    try {
      const sessReq = apiFetch<{sessions: Array<Record<string, unknown>>}>('/api/v1/auth/sessions');
      if (isStaffOrAdmin) {
        const sess = await sessReq;
        setSessions(sess.sessions);
        return;
      }
      const [act, sess] = await Promise.all([
        apiFetch<{
          wishlist: Vehicle[];
          enquiries: Array<Record<string, unknown>>;
          testRides: Array<Record<string, unknown>>;
        }>('/api/v1/my/activity'),
        sessReq,
      ]);
      setWishlist(act.wishlist);
      setEnquiries(act.enquiries);
      setTestRides(act.testRides);
      setSessions(sess.sessions);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load profile details', 'err');
    }
  };

  useEffect(() => {
    void loadData();
  }, [user.id, user.role]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 12) {
      onNotify('New password must be at least 12 characters long.', 'err');
      return;
    }
    if (newPassword !== confirmPassword) {
      onNotify('New password and confirmation do not match.', 'err');
      return;
    }
    setPwBusy(true);
    try {
      await apiFetch('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({currentPassword, newPassword}),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotify('Password updated successfully! Other active sessions were signed out.', 'ok');
      void loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to change password', 'err');
    } finally {
      setPwBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">{user.name}</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            {user.email} · {user.role} · {user.emailVerified ? 'Email Verified' : 'Email Unverified'}
            {isStaffOrAdmin ? ` · ${user.mfaEnabled ? '2FA Enabled' : '2FA Off'}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isStaffOrAdmin && onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="px-4 py-2 rounded-lg bg-[#C84B16] hover:bg-[#AD3E10] text-white text-xs font-semibold"
            >
              Dealer Console
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              try {
                await apiFetch('/api/v1/auth/logout', {method: 'POST'});
              } catch {
                // ignore server error during sign out cleanup
              }
              setAuthToken(null);
              onLogout();
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {!isStaffOrAdmin && !user.emailVerified && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-900 dark:text-amber-200">
            Verify your email to receive appointment status updates, negotiation replies, and booking receipts.
            {devOtp && <span className="ml-2 font-mono-tabular font-bold">Preview OTP: {devOtp}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await apiFetch<{devPreviewOtp?: string}>('/api/v1/auth/verify-email/send', {method: 'POST'});
                  if (res.devPreviewOtp) setDevOtp(res.devPreviewOtp);
                  onNotify('Verification code sent', 'ok');
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Unable to send verification code', 'err');
                }
              }}
              className="px-3 py-1.5 rounded-lg border border-amber-400 text-xs font-medium"
            >
              Send OTP
            </button>
            <input
              type="text"
              placeholder="6-digit OTP"
              value={verifyOtp}
              onChange={(e) => setVerifyOtp(e.target.value)}
              className="w-28 px-2.5 py-1.5 rounded-lg border border-amber-400 bg-white dark:bg-neutral-900 text-xs font-mono-tabular"
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  await apiFetch('/api/v1/auth/verify-email/confirm', {
                    method: 'POST',
                    body: JSON.stringify({code: verifyOtp}),
                  });
                  onNotify('Email verified!', 'ok');
                  onRefreshActivity();
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Invalid verification code', 'err');
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-[#C84B16] text-white text-xs font-semibold"
            >
              Verify
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs w-fit max-w-full">
        {!isStaffOrAdmin && (
          <button
            type="button"
            onClick={() => setTab('activity')}
            className={`px-3.5 py-1.5 rounded-md font-medium ${tab === 'activity' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
          >
            Wishlist &amp; Bookings
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab('security')}
          className={`px-3.5 py-1.5 rounded-md font-medium ${tab === 'security' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
        >
          {isStaffOrAdmin ? 'Password, 2FA & Sessions' : 'Password & Active Sessions'}
        </button>
        {user.role === 'BUYER' && (
          <button
            type="button"
            onClick={() => setTab('privacy')}
            className={`px-3.5 py-1.5 rounded-md font-medium ${tab === 'privacy' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
          >
            Delete Account
          </button>
        )}
      </div>

      {!isStaffOrAdmin && tab === 'activity' && (
        <div className="space-y-8">
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">Saved Wishlist ({wishlist.length})</h2>
            {wishlist.length === 0 ? (
              <p className="text-sm text-neutral-500">No saved motorcycles yet.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {wishlist.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onOpenVehicle(v.slug)}
                    className="flex items-center gap-3 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] text-left hover:border-[#C84B16]"
                  >
                    <img src={v.coverImageUrl} alt={v.model} className="w-20 h-16 rounded-lg object-cover shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{v.year} {v.brand} {v.model}</div>
                      <div className="text-xs text-neutral-500 truncate">{formatKm(v.kmDriven)} · {formatOwners(v.ownerCount)}</div>
                      <div className="font-mono-tabular text-sm font-semibold text-[#C84B16] mt-0.5">{formatINR(v.askingPrice)}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          <div className="flex items-center justify-between pb-1 border-b border-neutral-200 dark:border-neutral-800">
            <h2 className="text-base font-semibold">Showroom Interactions &amp; Appointments</h2>
            <button
              type="button"
              onClick={() => {
                void loadData();
                onNotify('Activity refreshed', 'ok');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <RefreshCw className="w-3 h-3" />
              Refresh
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="space-y-3">
              <h2 className="text-lg font-semibold">My Enquiries ({enquiries.length})</h2>
              {enquiries.length === 0 ? (
                <p className="text-sm text-neutral-500">No enquiries sent yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {enquiries.map((e) => (
                    <div key={String(e.id)} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-4 space-y-1">
                      <div className="flex justify-between items-baseline text-sm font-semibold">
                        <span>
                          {e.brand ? `${String(e.year)} ${String(e.brand)} ${String(e.model)}` : 'Motorcycle Enquiry'}
                        </span>
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-orange-100 dark:bg-orange-950/60 text-[#C84B16]">
                          {String(e.pipeline_status)}
                        </span>
                      </div>
                      {Boolean(e.offer_price) && (
                        <div className="text-xs font-semibold text-[#C84B16]">
                          Your Offer: {formatINR(Number(e.offer_price))}
                        </div>
                      )}
                      <p className="text-xs text-neutral-600 dark:text-neutral-400">{String(e.message)}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-3">
              <h2 className="text-lg font-semibold">Test-Ride Bookings ({testRides.length})</h2>
              {testRides.length === 0 ? (
                <p className="text-sm text-neutral-500">No test rides booked yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {testRides.map((t) => (
                    <div key={String(t.id)} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-4 space-y-1">
                      <div className="flex justify-between items-baseline text-sm font-semibold">
                        <span>
                          {t.brand ? `${String(t.year)} ${String(t.brand)} ${String(t.model)}` : 'Test Ride Slot'}
                        </span>
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400">
                          {String(t.status)}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-600 dark:text-neutral-400">
                        {String(t.preferred_date)} · {String(t.preferred_slot)} · {String(t.branch_name || t.branch_city || 'Showroom Branch')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === 'security' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Reset / Change Password */}
          <form
            onSubmit={handleChangePassword}
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-4"
          >
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-[#C84B16]" />
              <h2 className="text-base font-semibold">Reset Password</h2>
            </div>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              Update your account passphrase (minimum 12 characters). All other active sessions will be signed out.
            </p>
            <div className="space-y-2.5">
              <input
                type="password"
                required
                placeholder="Current password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-xs"
              />
              <input
                type="password"
                required
                minLength={12}
                placeholder="New password (min 12 characters)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-xs"
              />
              <input
                type="password"
                required
                minLength={12}
                placeholder="Confirm new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={pwBusy}
              className="px-4 py-2 rounded-lg bg-[#C84B16] hover:bg-[#AD3E10] text-white text-xs font-semibold disabled:opacity-50"
            >
              {pwBusy ? 'Updating...' : 'Update Password'}
            </button>
          </form>

          {/* Staff / Admin Two-Factor Authentication (Buyers do not use TOTP) */}
          {isStaffOrAdmin && (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#C84B16]" />
                <h2 className="text-base font-semibold">Two-Factor Authentication (TOTP)</h2>
              </div>
              {user.mfaEnabled ? (
                <p className="text-xs text-emerald-700 dark:text-emerald-400">
                  Authenticator 2FA is active on your dealership account.
                </p>
              ) : !mfaSetup ? (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await apiFetch<{secret: string; qrDataUrl: string; backupCodes: string[]}>('/api/v1/auth/mfa/setup', {
                        method: 'POST',
                      });
                      setMfaSetup(res);
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Unable to start 2FA setup', 'err');
                    }
                  }}
                  className="px-4 py-2 rounded-lg bg-[#C84B16] text-white text-xs font-semibold"
                >
                  Enable Authenticator 2FA
                </button>
              ) : (
                <div className="space-y-3">
                  <img src={mfaSetup.qrDataUrl} alt="MFA QR" className="w-40 h-40 rounded border bg-white p-2" />
                  <p className="text-xs font-mono-tabular break-all text-neutral-500">
                    Key: {mfaSetup.secret}
                    <br />
                    Backup: {mfaSetup.backupCodes.join(' · ')}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      placeholder="6-digit code"
                      value={totpInput}
                      onChange={(e) => setTotpInput(e.target.value)}
                      className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-xs font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiFetch('/api/v1/auth/mfa/verify', {
                            method: 'POST',
                            body: JSON.stringify({code: totpInput}),
                          });
                          onNotify('2FA enabled!', 'ok');
                          setMfaSetup(null);
                          onRefreshActivity();
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Invalid authenticator code', 'err');
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold"
                    >
                      Verify
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Active Sessions */}
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Active Sessions ({sessions.length})</h2>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiFetch('/api/v1/auth/logout-all', {method: 'POST'});
                    setAuthToken(null);
                    onNotify('Signed out from all active sessions.', 'ok');
                    onLogout();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Unable to revoke sessions', 'err');
                  }
                }}
                className="text-xs font-semibold text-red-600 hover:underline"
              >
                Log out everywhere
              </button>
            </div>
            <div className="space-y-2 text-xs">
              {sessions.map((s) => (
                <div key={String(s.id)} className="border-b border-neutral-100 dark:border-neutral-800 pb-2">
                  <div className="font-medium truncate">
                    {Boolean(s.isCurrent) ? 'Current Session · ' : ''}
                    {String(s.userAgent || 'Browser Session')}
                  </div>
                  <div className="text-neutral-500">IP {String(s.ipAddress)} · Active {String(s.lastActiveAt).slice(0, 16)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {user.role === 'BUYER' && tab === 'privacy' && (
        <div className="max-w-xl">
          <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-[#13161B] p-5 space-y-3">
            <h2 className="text-base font-semibold text-red-700 dark:text-red-400">Delete Account &amp; Erase Data</h2>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              Permanently anonymize your personal profile, wipe saved phones/wishlist, and revoke all active sessions.
            </p>
            <button
              type="button"
              onClick={async () => {
                try {
                  await apiFetch('/api/v1/privacy/delete-account', {method: 'POST'});
                  setAuthToken(null);
                  onNotify('Your account data has been erased.', 'ok');
                  onLogout();
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Unable to erase account', 'err');
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Erase My Account
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
