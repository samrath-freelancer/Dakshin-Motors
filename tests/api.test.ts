import http from 'node:http';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {createApp} from '../server.ts';
import {db} from '../server/db.ts';
import {ensureSeedData} from '../server/seed.ts';

let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  await ensureSeedData();
  const {httpServer} = await createApp();
  server = httpServer;
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr !== 'string') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
}, 60000);

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe('API Authorization & Core Flows', () => {
  it('blocks unauthenticated access to admin APIs with 401', async () => {
    const res1 = await fetch(`${baseUrl}/api/v1/admin/analytics`);
    expect(res1.status).toBe(401);

    const res2 = await fetch(`${baseUrl}/api/v1/vehicles`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({brand: 'Test'}),
    });
    expect(res2.status).toBe(401);
  });

  it('serves seeded Indian inventory and filters cleanly', async () => {
    const res = await fetch(`${baseUrl}/api/v1/vehicles?fuel=Electric`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {items: Array<{fuel: string}>};
    expect(data.items.length).toBeGreaterThanOrEqual(2);
    expect(data.items.every((v) => v.fuel === 'Electric')).toBe(true);
  });

  it('allows buyer registration, verification, enquiry, and rejects admin access with 403', async () => {
    const email = `buyer_${Date.now()}@example.in`;
    const reg = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Ananya Rao',
        email,
        phone: '+91 98450 11223',
        password: 'StrongMotorPassphrase2026!',
        dpdpConsent: true,
      }),
    });
    expect(reg.status).toBe(201);
    const regJson = (await reg.json()) as {token: string; devPreviewOtp?: string};
    expect(regJson.token).toBeTruthy();

    // Verify buyer cannot access admin analytics -> 403
    const adminAttempt = await fetch(`${baseUrl}/api/v1/admin/analytics`, {
      headers: {Authorization: `Bearer ${regJson.token}`},
    });
    expect(adminAttempt.status).toBe(403);

    // Verify email using OTP
    if (regJson.devPreviewOtp) {
      const verifyRes = await fetch(`${baseUrl}/api/v1/auth/verify-email/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regJson.token}`,
        },
        body: JSON.stringify({code: regJson.devPreviewOtp}),
      });
      expect(verifyRes.status).toBe(200);

      // Submit enquiry
      const enqRes = await fetch(`${baseUrl}/api/v1/enquiries`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regJson.token}`,
        },
        body: JSON.stringify({
          vehicleId: 'veh-classic-350',
          phone: '+91 98450 11223',
          message: 'Interested in inspecting the Classic 350 this Saturday.',
        }),
      });
      expect(enqRes.status).toBe(201);
    }
  });

  it('has no passcode login backdoor and never leaks requiresSetupToken secrets', async () => {
    const passcodeRes = await fetch(`${baseUrl}/api/v1/auth/admin-passcode-login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({passcode: 'anything'}),
    });
    expect(passcodeRes.status).toBe(404);

    const statusRes = await fetch(`${baseUrl}/api/v1/auth/status`);
    expect(statusRes.status).toBe(200);
    const body = (await statusRes.json()) as Record<string, unknown>;
    expect('hasEnvPasscode' in body).toBe(false);
  });

  it('enforces security headers, blocks sensitive files, and rejects disallowed CORS origins', async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
    expect(health.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');

    const envAttempt = await fetch(`${baseUrl}/.env`);
    expect(envAttempt.status).toBe(404);

    const srcAttempt = await fetch(`${baseUrl}/server/db.ts`);
    expect(srcAttempt.status).toBe(404);

    const corsAttempt = await fetch(`${baseUrl}/api/v1/vehicles`, {
      headers: {Origin: 'https://evil.example'},
    });
    expect(corsAttempt.status).toBe(403);
  });

  it('hides draft video jobs from public callers and guards unknown analytics vehicleId', async () => {
    const draftId = `veh-draft-test-${Date.now()}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO vehicles (
        id, slug, brand, model, variant, year, reg_year, km_driven, fuel, engine_cc, color,
        owner_count, reg_state, rto_code, insurance_type, rc_available, accident_free,
        condition_grade, asking_price, location_city, status, description, created_at, updated_at
      ) VALUES (?, ?, 'Honda', 'CB350', 'DLX', 2023, 2023, 2000, 'Petrol', 348, 'Black',
        1, 'Karnataka', 'KA01', 'Comprehensive', 1, 1, 'A', 180000, 'Bengaluru', 'Draft', 'Draft test bike', ?, ?)`
    ).run(draftId, draftId, now, now);

    try {
      const draftJobsRes = await fetch(`${baseUrl}/api/v1/vehicles/${draftId}/video-jobs`);
      expect(draftJobsRes.status).toBe(404);
    } finally {
      db.prepare(`DELETE FROM vehicles WHERE id = ?`).run(draftId);
    }

    const unknownAnalytics = await fetch(`${baseUrl}/api/v1/analytics/event`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({vehicleId: 'nonexistent-vehicle-id', eventType: 'page_view'}),
    });
    expect(unknownAnalytics.status).toBe(404);
  });

  it('restricts TOTP MFA to staff/admin, supports change-password, and bounds offerPrice', async () => {
    const email = `buyer_rules_${Date.now()}@example.in`;
    const initialPw = 'ValidBuyerPassphrase2026!';
    const reg = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Vikram Menon',
        email,
        phone: '+91 98450 55443',
        password: initialPw,
        dpdpConsent: true,
      }),
    });
    expect(reg.status).toBe(201);
    const regJson = (await reg.json()) as {token: string; devPreviewOtp?: string};

    // Buyer cannot enroll TOTP MFA -> 403
    const mfaAttempt = await fetch(`${baseUrl}/api/v1/auth/mfa/setup`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${regJson.token}`},
    });
    expect(mfaAttempt.status).toBe(403);

    // Wrong current password rejected -> 400
    const badPw = await fetch(`${baseUrl}/api/v1/auth/change-password`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${regJson.token}`},
      body: JSON.stringify({currentPassword: 'WrongPassword1234!', newPassword: 'AnotherStrongPassphrase99!'}),
    });
    expect(badPw.status).toBe(400);

    // Valid change-password succeeds -> 200
    const goodPw = await fetch(`${baseUrl}/api/v1/auth/change-password`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${regJson.token}`},
      body: JSON.stringify({currentPassword: initialPw, newPassword: 'RotatedBuyerPassphrase2027!'}),
    });
    expect(goodPw.status).toBe(200);

    if (regJson.devPreviewOtp) {
      await fetch(`${baseUrl}/api/v1/auth/verify-email/confirm`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${regJson.token}`},
        body: JSON.stringify({code: regJson.devPreviewOtp}),
      });

      const lowballEnq = await fetch(`${baseUrl}/api/v1/enquiries`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${regJson.token}`},
        body: JSON.stringify({
          vehicleId: 'veh-classic-350',
          phone: '+91 98450 55443',
          message: 'Will you take 500 rupees?',
          offerPrice: 500,
        }),
      });
      expect(lowballEnq.status).toBe(400);
    }
  });

  it('allows unverified buyers to submit enquiries & book test rides, and surfaces them in admin inbox & buyer portal', async () => {
    // 1. Register a fresh buyer (email_verified is 0)
    const email = `testride_buyer_${Date.now()}@example.in`;
    const reg = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Deepak Kumar',
        email,
        phone: '+91 98450 99887',
        password: 'BuyerPassphrase2026!',
        dpdpConsent: true,
      }),
    });
    expect(reg.status).toBe(201);
    const {token: buyerToken} = (await reg.json()) as {token: string};

    // 2. Submit enquiry WITHOUT prior email verification
    const enqRes = await fetch(`${baseUrl}/api/v1/enquiries`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${buyerToken}`},
      body: JSON.stringify({
        vehicleId: 'veh-speed-400',
        phone: '+91 98450 99887',
        message: 'Is the Speed 400 available for delivery this weekend?',
      }),
    });
    expect(enqRes.status).toBe(201);
    const {id: enqId} = (await enqRes.json()) as {id: string};
    expect(enqId).toBeTruthy();

    // 3. Book a test ride WITHOUT prior email verification
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const rideRes = await fetch(`${baseUrl}/api/v1/test-rides`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${buyerToken}`},
      body: JSON.stringify({
        vehicleId: 'veh-speed-400',
        branchId: 'branch-blr',
        preferredDate: tomorrow,
        preferredSlot: '11:00 AM – 12:30 PM',
        phone: '+91 98450 99887',
        notes: 'First time riding 400cc; would appreciate a brief overview.',
      }),
    });
    expect(rideRes.status).toBe(201);
    const {id: rideId} = (await rideRes.json()) as {id: string};
    expect(rideId).toBeTruthy();

    // 4. Verify buyer activity includes both
    const actRes = await fetch(`${baseUrl}/api/v1/my/activity`, {
      headers: {Authorization: `Bearer ${buyerToken}`},
    });
    expect(actRes.status).toBe(200);
    const activity = (await actRes.json()) as {
      enquiries: Array<{id: string; message: string; brand: string}>;
      testRides: Array<{id: string; preferred_date: string; brand: string}>;
    };
    expect(activity.enquiries.some((e) => e.id === enqId)).toBe(true);
    expect(activity.testRides.some((t) => t.id === rideId)).toBe(true);

    // 5. Verify admin inbox includes both with unmasked phone and details
    const adminLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        email: 'admin@dakshinmotors.in',
        password: 'DakshinAdmin2026!',
      }),
    });
    expect(adminLogin.status).toBe(200);
    const {token: adminToken} = (await adminLogin.json()) as {token: string};

    const inboxRes = await fetch(`${baseUrl}/api/v1/admin/inbox`, {
      headers: {Authorization: `Bearer ${adminToken}`},
    });
    expect(inboxRes.status).toBe(200);
    const inbox = (await inboxRes.json()) as {
      enquiries: Array<{id: string; buyerPhone: string; buyer_name: string}>;
      testRides: Array<{id: string; buyerPhone: string; buyer_name: string; preferred_slot: string}>;
    };
    const foundEnquiry = inbox.enquiries.find((e) => e.id === enqId);
    expect(foundEnquiry).toBeTruthy();
    expect(foundEnquiry?.buyerPhone).toBe('+91 98450 99887');

    const foundRide = inbox.testRides.find((t) => t.id === rideId);
    expect(foundRide).toBeTruthy();
    expect(foundRide?.buyerPhone).toBe('+91 98450 99887');
    expect(foundRide?.buyer_name).toBe('Deepak Kumar');
  });
});
