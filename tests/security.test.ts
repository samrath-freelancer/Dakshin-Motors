import {describe, expect, it} from 'vitest';
import {
  decryptField,
  detectImageMagicBytes,
  encryptField,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  verifyPassword,
  verifyTotpCode,
} from '../server/security.ts';

describe('Security Primitives', () => {
  it('hashes and verifies passwords with scrypt 64MB cost', async () => {
    const hash = await hashPassword('CorrectHorseBatteryStaple99');
    expect(hash.startsWith('scrypt$65536$')).toBe(true);
    expect(await verifyPassword('CorrectHorseBatteryStaple99', hash)).toBe(true);
    expect(await verifyPassword('WrongPassword123', hash)).toBe(false);
  });

  it('encrypts and decrypts sensitive PII fields with AES-256-GCM', () => {
    const phone = '+91 98450 24680';
    const enc = encryptField(phone);
    expect(enc).not.toContain('98450');
    expect(enc.startsWith('v1:')).toBe(true);
    expect(decryptField(enc)).toBe(phone);
  });

  it('generates and verifies RFC 6238 TOTP MFA codes', () => {
    const secret = generateTotpSecret();
    const code = generateTotpCode(secret);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code)).toBe(true);
    expect(verifyTotpCode(secret, '000000')).toBe(false);
  });

  it('enforces magic-byte inspection and rejects spoofed executables', () => {
    const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const exeSpoof = Buffer.from('MZ\x90\x00This is not a JPEG file');
    expect(detectImageMagicBytes(jpegHeader)).toBe('jpeg');
    expect(detectImageMagicBytes(pngHeader)).toBe('png');
    expect(detectImageMagicBytes(exeSpoof)).toBeNull();
  });
});
