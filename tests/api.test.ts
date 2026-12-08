import http from 'node:http';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {createApp} from '../server.ts';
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
});
