import {Download, LogOut, ShieldCheck, Trash2} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {apiFetch, setAuthToken} from '../lib/api.ts';
import {formatINR, formatKm, formatOwners} from '../lib/format.ts';
import type {AuthUser, Vehicle} from '../types.ts';

interface Props {
  user: AuthUser;
  onOpenVehicle: (slug: string) => void;
  onRefreshActivity: () => void;
  onLogout: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export const BuyerPortalView: React.FC<Props> = ({
  user,
  onOpenVehicle,
  onRefreshActivity,
  onLogout,
  onNotify,
}) => {
  const [tab, setTab] = useState<'activity' | 'security' | 'privacy'>('activity');
  const [wishlist, setWishlist] = useState<Vehicle[]>([]);
  const [enquiries, setEnquiries] = useState<Array<Record<string, unknown>>>([]);
  const [testRides, setTestRides] = useState<Array<Record<string, unknown>>>([]);
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);

  const [mfaSetup, setMfaSetup] = useState<{secret: string; qrDataUrl: string; backupCodes: string[]} | null>(null);
  const [totpInput, setTotpInput] = useState('');
  const [verifyOtp, setVerifyOtp] = useState('');
  const [devOtp, setDevOtp] = useState('');

  const loadData = async () => {
    try {
      const [act, sess] = await Promise.all([
        apiFetch<{
          wishlist: Vehicle[];
          enquiries: Array<Record<string, unknown>>;
          testRides: Array<Record<string, unknown>>;
        }>('/api/v1/my/activity'),
        apiFetch<{sessions: Array<Record<string, unknown>>}>('/api/v1/auth/sessions'),
      ]);
      setWishlist(act.wishlist);
      setEnquiries(act.enquiries);
      setTestRides(act.testRides);
      setSessions(sess.sessions);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load account activity', 'err');
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">{user.name}</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            {user.email} · {user.role} · {user.emailVerified ? 'Email Verified' : 'Email Unverified'} ·{' '}
            {user.mfaEnabled ? '2FA Enabled' : '2FA Off'}
          </p>
        </div>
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

      {!user.emailVerified && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-900 dark:text-amber-200">
            Verify your email to send vehicle enquiries and book showroom test rides.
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
        <button
          type="button"
          onClick={() => setTab('activity')}
          className={`px-3.5 py-1.5 rounded-md font-medium ${tab === 'activity' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
        >
          Wishlist &amp; Bookings
        </button>
        <button
          type="button"
          onClick={() => setTab('security')}
          className={`px-3.5 py-1.5 rounded-md font-medium ${tab === 'security' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
        >
          2FA &amp; Active Sessions
        </button>
        <button
          type="button"
          onClick={() => setTab('privacy')}
          className={`px-3.5 py-1.5 rounded-md font-medium ${tab === 'privacy' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
        >
          DPDP Data &amp; Privacy
        </button>
      </div>

      {tab === 'activity' && (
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

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="space-y-3">
              <h2 className="text-lg font-semibold">My Enquiries ({enquiries.length})</h2>
              {enquiries.length === 0 ? (
                <p className="text-sm text-neutral-500">No enquiries sent yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {enquiries.map((e) => (
                    <div key={String(e.id)} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-4 space-y-1">
                      <div className="flex justify-between text-sm font-semibold">
                        <span>{String(e.year)} {String(e.brand)} {String(e.model)}</span>
                        <span className="text-xs text-[#C84B16]">{String(e.pipeline_status)}</span>
                      </div>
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
                      <div className="flex justify-between text-sm font-semibold">
                        <span>{String(t.year)} {String(t.brand)} {String(t.model)}</span>
                        <span className="text-xs text-emerald-700 dark:text-emerald-400">{String(t.status)}</span>
                      </div>
                      <p className="text-xs text-neutral-600 dark:text-neutral-400">
                        {String(t.preferred_date)} · {String(t.preferred_slot)} · {String(t.branch_name || t.branch_city || '')}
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
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#C84B16]" />
              <h2 className="text-base font-semibold">Two-Factor Authentication (TOTP)</h2>
            </div>
            {user.mfaEnabled ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400">
                Authenticator 2FA is active on your account.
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

      {tab === 'privacy' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-3">
            <h2 className="text-base font-semibold">Download Personal Data (DPDP Act 2023)</h2>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              Export a machine-readable JSON archive of your profile, enquiries, test-ride bookings, and consent logs.
            </p>
            <button
              type="button"
              onClick={async () => {
                try {
                  const data = await apiFetch('/api/v1/privacy/export');
                  const blob = new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'});
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'dakshin-motors-my-data.json';
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                  onNotify('Personal data export downloaded.', 'ok');
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Unable to export personal data', 'err');
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              Export My Data (JSON)
            </button>
          </div>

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
