# Security Checklist

- **Authentication & Authorization**: Password hashing via secure crypto, signed session tokens using `AUTH_SECRET`, and strict role enforcement (`requireRole('attendee' | 'organizer' | 'staff')`).
- **Cryptographic QR Tickets**: HMAC-SHA256 cryptographic signing and verification of ticket payloads (`reference`, `eventId`, `tierId`, `iat`) via `node:crypto` using `TICKET_SECRET` with constant-time signature comparison (`timingSafeEqual`) to prevent forgery or tampering.
- **Atomic Check-In & State Machine**: State machine transitions (`pending` -> `paid` -> `checked_in`, `cancelled`, `refunded`) are atomically enforced, rejecting duplicate scans, wrong events, and unpaid/cancelled tickets with distinct error codes (`ALREADY_CHECKED_IN`, `INVALID_STATE`, `FORBIDDEN`).
- **HTTP Security Headers**: Standard security headers applied across all responses:
  - `Content-Security-Policy`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy`
- **Rate Limiting**: In-memory per-IP rate limiter protecting sensitive API endpoints (`/api/auth`, `/api/checkin`, `/api/bookings`), responding with `429` and `Retry-After`.
- **Environment & Secrets**: Configuration loaded via `src/config.js` from environment variables with safe development fallbacks only when `NODE_ENV !== 'production'`. `.env` and `*.sqlite*` / `data/` are excluded via `.gitignore`.
