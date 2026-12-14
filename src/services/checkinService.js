// Check-in service for staff scanning tickets.
// Enforces staff role, event assignment, HMAC signature verification, paid status,
// event matching, atomic check-in transition, and duplicate scan rejection.

import { DomainError } from '../domain/errors.js';
import { verifyTicketToken } from '../lib/ticketToken.js';
import { createClock } from '../lib/clock.js';
import { requireActor } from './eventService.js';

export function createCheckinService({
  repository,
  ticketSecret,
  now,
  clock = now ? createClock({ now }) : createClock(),
}) {
  return {
    async checkIn(actorId, { ticketToken, eventId }) {
      const userId = requireActor(actorId);

      // 1. Verify actor is staff
      const user = await repository.findUserById(userId);
      if (!user || user.role !== 'staff') {
        throw new DomainError('FORBIDDEN', 'Only staff accounts can check in tickets');
      }

      // 2. Verify staff assignment for this event
      const assigned = await repository.isStaffAssigned(eventId, userId);
      if (!assigned) {
        throw new DomainError('FORBIDDEN', 'You are not assigned to this event');
      }

      // 3. Verify ticket token signature and payload
      if (!ticketToken || typeof ticketToken !== 'string') {
        throw new DomainError('VALIDATION', 'Ticket token is required');
      }
      const claims = verifyTicketToken(ticketToken, ticketSecret);
      if (!claims) {
        throw new DomainError('VALIDATION', 'Invalid or forged ticket token');
      }

      // 4. Enforce event matching
      if (claims.eventId !== eventId) {
        throw new DomainError('FORBIDDEN', 'This ticket is for a different event');
      }

      // 5. Find booking
      const booking = await repository.findBookingByReference(claims.reference);
      if (!booking) {
        throw new DomainError('NOT_FOUND', 'Booking not found');
      }

      if (booking.eventId !== eventId) {
        throw new DomainError('FORBIDDEN', 'Booking does not belong to this event');
      }

      // 6. Check status rules
      if (booking.status === 'cancelled' || booking.status === 'refunded' || booking.status === 'pending') {
        throw new DomainError('INVALID_STATE', `Cannot check in a ${booking.status} ticket`);
      }

      if (booking.status === 'checked_in') {
        throw new DomainError(
          'ALREADY_CHECKED_IN',
          `Ticket already checked in at ${booking.checkedAt || 'a previous time'}`,
        );
      }

      // 7. Atomic transition from paid to checked_in
      const checkedAt = clock.toISOString();
      const updated = await repository.transitionBookingStatus(booking.reference, 'paid', {
        status: 'checked_in',
        checkedAt,
      });

      if (!updated) {
        // Race condition / simultaneous scan: check current status
        const current = await repository.findBookingByReference(booking.reference);
        if (current?.status === 'checked_in') {
          throw new DomainError(
            'ALREADY_CHECKED_IN',
            `Ticket already checked in at ${current.checkedAt || 'a previous time'}`,
          );
        }
        throw new DomainError('INVALID_TRANSITION', 'Could not check in booking');
      }

      const { id, userId: uId, chargeId, ...publicBooking } = updated;
      return {
        ...publicBooking,
        checkedAt,
      };
    },
  };
}
