# Security Architecture

- **Password Policy & Hashing**: 12-character minimum passphrase, HIBP k-anonymity breach check, hashed with `scrypt` (64 MB memory cost `N=65536, r=8, p=1`) and verified in constant time.
- **Multi-Factor Authentication**: RFC 6238 TOTP with QR enrollment and single-use hashed backup codes.
- **Sessions & CSRF**: `HttpOnly`, `Secure`, `SameSite=None; Partitioned` (HTTPS) / `SameSite=Lax` (HTTP) cookies plus Bearer token support, 30-minute admin idle timeout, session list with "log out everywhere", and CSRF origin verification.
- **PII Encryption at Rest**: Phone numbers and sensitive fields encrypted with AES-256-GCM (`FIELD_ENCRYPTION_KEY`).
- **File Upload Hardening**: Magic-byte signature check (JPEG/PNG/WEBP/HEIC), 15 MB limit, EICAR/binary payload scan, EXIF GPS metadata stripping via `sharp`, and strict isolation of raw originals outside static web roots.
- **Compliance (DPDP Act 2023)**: Explicit consent logging, privacy policy & Grievance Officer contact, machine-readable JSON data export, and instant account erasure.
