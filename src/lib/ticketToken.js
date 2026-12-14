// Build 9: Cryptographic signing and verification for paid booking ticket tokens (HMAC-SHA256).
// A ticket token is three base64url parts joined by dots: header.payload.signature
// The payload holds only booking reference, event ID, tier ID, and issued-at time.
// Never holds personal data like name or email.

import { createHmac, timingSafeEqual } from 'node:crypto';

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const sign = (data, secret) => createHmac('sha256', secret).update(data).digest();

function requireSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new TypeError('The ticket signing secret must be a string of at least 16 characters');
  }
}

export function signTicketToken({ reference, eventId, tierId }, secret, { now = Date.now } = {}) {
  requireSecret(secret);
  const issuedAt = Math.floor(now() / 1000);
  const header = encode({ alg: 'HS256', typ: 'TICKET' });
  const payload = encode({ ref: reference, ev: eventId, tr: tierId, iat: issuedAt });
  const signature = sign(`${header}.${payload}`, secret).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

export function verifyTicketToken(token, secret) {
  requireSecret(secret);
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;

  try {
    const parsedHeader = JSON.parse(Buffer.from(header, 'base64url').toString());
    if (parsedHeader.alg !== 'HS256' || parsedHeader.typ !== 'TICKET') return null;

    const expected = sign(`${header}.${payload}`, secret);
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!claims.ref || !claims.ev) return null;
    return {
      reference: claims.ref,
      eventId: claims.ev,
      tierId: claims.tr,
      issuedAt: claims.iat,
    };
  } catch {
    return null;
  }
}
