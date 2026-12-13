// Pure domain logic for time-based refund calculation. Zero I/O.
//
// Policy:
//   - 7 days or more before startsAt -> 100%
//   - 2 days or more (and < 7 days)   -> 50% (Math.floor)
//   - under 2 days                    -> 0%
//   - event already started (now >= startsAt) -> throws EVENT_STARTED

import { DomainError } from './errors.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * MS_PER_DAY;
const TWO_DAYS_MS = 2 * MS_PER_DAY;

function toMs(value, label) {
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new DomainError('VALIDATION', `${label} must be a valid date`);
  }
  return ms;
}

export function calculateRefund({ amountCents, startsAt, now }) {
  if (!Number.isInteger(amountCents) || amountCents < 0) {
    throw new DomainError('VALIDATION', 'amountCents must be a non-negative integer');
  }

  const startsAtMs = toMs(startsAt, 'startsAt');
  const nowMs = toMs(now, 'now');
  const remainingMs = startsAtMs - nowMs;

  if (remainingMs <= 0) {
    throw new DomainError('EVENT_STARTED', 'Cannot cancel a booking after the event has started');
  }

  if (remainingMs >= SEVEN_DAYS_MS) {
    return { refundedCents: amountCents, percentage: 100 };
  }

  if (remainingMs >= TWO_DAYS_MS) {
    return { refundedCents: Math.floor(amountCents / 2), percentage: 50 };
  }

  return { refundedCents: 0, percentage: 0 };
}
