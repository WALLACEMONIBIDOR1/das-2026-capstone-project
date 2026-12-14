// Booking rules for the API: book, pay (mock), cancel.
//
// Overselling (Build 5): in Build 4 we read the tier, checked for room, and then
// saved `sold + quantity`. With an `await` between the read and the save, fifty
// requests could all read "1 seat left" and all succeed. Now the repository
// checks and takes the seats in one atomic step (`reserveSeats`), and the
// number of rows it changed tells us whether we won the seat.

import { HOLD_DURATION_MS, TICKET_SECRET } from '../config.js';
import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { calculateRefund } from '../domain/refundPolicy.js';
import { requireQuantity, requireText, soldOutError } from '../domain/validation.js';
import { createClock } from '../lib/clock.js';
import { signTicketToken } from '../lib/ticketToken.js';
import { requireActor } from './eventService.js';

function toPublicBooking(booking, ticketSecret, clock) {
  const { id, userId, chargeId, ...visible } = booking;
  if (ticketSecret && (booking.status === 'paid' || booking.status === 'checked_in')) {
    visible.ticketToken = signTicketToken(
      { reference: booking.reference, eventId: booking.eventId, tierId: booking.tierId },
      ticketSecret,
      { now: clock.now },
    );
  }
  return visible;
}

export function createBookingService({
  repository,
  paymentGateway,
  now,
  clock = now ? createClock({ now }) : createClock(),
  holdDurationMs = HOLD_DURATION_MS,
  waitlistService,
  ticketSecret = TICKET_SECRET,
}) {
  const presentBooking = (booking) => toPublicBooking(booking, ticketSecret, clock);
  async function getOwnBooking(actorId, reference) {
    const booking = await repository.findBookingByReference(String(reference).toUpperCase());
    if (!booking) throw new DomainError('NOT_FOUND', 'Booking not found');
    if (booking.userId !== actorId) {
      throw new DomainError('FORBIDDEN', 'Only the person who made this booking can do that');
    }
    return booking;
  }

  async function uniqueReference() {
    let reference;
    do {
      reference = referenceCode();
    } while (await repository.findBookingByReference(reference));
    return reference;
  }

  return {
    async book(actorId, input) {
      const userId = requireActor(actorId);
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }
      const { tierId, quantity } = input;
      requireText(tierId, 'tierId');
      requireQuantity(quantity);

      const tier = await repository.findTier(tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      const event = await repository.findEvent(tier.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'This event is not open for booking');
      }

      // One atomic step decides who gets the seats. No check before it: a check
      // here would read a number that may already be out of date.
      if (!(await repository.reserveSeats(tierId, quantity))) {
        // Read again only to say how many seats are left in the message.
        throw soldOutError((await repository.findTier(tierId)) ?? tier);
      }

      const createdAt = clock.toISOString();
      const holdUntil = new Date(clock.nowMs() + holdDurationMs).toISOString();

      const booking = {
        id: newId(),
        reference: await uniqueReference(),
        userId,
        eventId: event.id,
        tierId,
        quantity,
        amountCents: tier.priceCents * quantity,
        status: 'pending',
        createdAt,
        holdUntil,
      };
      try {
        return presentBooking(await repository.insertBooking(booking));
      } catch (error) {
        // The seats are ours but the booking was not saved: give them back.
        await repository.releaseSeats(tierId, quantity);
        throw error;
      }
    },

    // The caller's own bookings, newest first, each with enough about the event
    // and tier to show a ticket without another request.
    async listMine(actorId) {
      const bookings = await repository.listBookingsForUser(requireActor(actorId));
      return Promise.all(
        bookings.map(async (booking) => {
          const [event, tier] = await Promise.all([
            repository.findEvent(booking.eventId),
            repository.findTier(booking.tierId),
          ]);
          return {
            ...toPublicBooking(booking),
            event: event && { title: event.title, city: event.city, venue: event.venue, startsAt: event.startsAt },
            tierName: tier?.name,
          };
        }),
      );
    },

    async listForEvent(actorId, eventId) {
      const organizerId = requireActor(actorId);
      const event = await repository.findEvent(eventId);
      if (!event) throw new DomainError('NOT_FOUND', 'Event not found');
      if (event.organizerId !== organizerId) {
        throw new DomainError('FORBIDDEN', 'Only the organizer of this event can view its bookings');
      }
      const [bookings, tiers] = await Promise.all([
        repository.listBookingsForEvent(eventId),
        repository.listTiersForEvent(eventId),
      ]);
      const tierById = new Map(tiers.map((tier) => [tier.id, tier]));
      return bookings.map((booking) => ({
        ...toPublicBooking(booking),
        tierName: tierById.get(booking.tierId)?.name,
      }));
    },

    async getBooking(actorId, reference) {
      return presentBooking(await getOwnBooking(requireActor(actorId), reference));
    },

    async pay(actorId, reference, input) {
      const booking = await getOwnBooking(requireActor(actorId), reference);
      // Paying a paid or cancelled booking is refused before any money moves.
      assertTransition(booking.status, 'paid');
      if (booking.holdUntil && clock.nowMs() >= Date.parse(booking.holdUntil)) {
        throw new DomainError('BOOKING_EXPIRED', 'This booking hold has expired');
      }
      const paymentToken = requireText(input?.paymentToken, 'paymentToken');

      // The booking reference is the idempotency key: even if two pay requests
      // race past the check above, the gateway charges only once.
      const charge = await paymentGateway.charge({
        amountCents: booking.amountCents,
        paymentToken,
        idempotencyKey: booking.reference,
      });
      if (charge.status !== 'succeeded') {
        // The booking stays pending, so the attendee can try again.
        throw new DomainError('PAYMENT_DECLINED', 'The card was declined. Try another card.');
      }

      const paid = await repository.transitionBookingStatus(booking.reference, 'pending', {
        status: 'paid',
        chargeId: charge.chargeId,
        paidAt: clock.toISOString(),
      });
      if (!paid) {
        throw new DomainError('INVALID_TRANSITION', `Cannot transition booking from ${booking.status} to paid`);
      }
      return presentBooking(paid);
    },

    async cancel(actorId, reference) {
      const booking = await getOwnBooking(requireActor(actorId), reference);

      if (booking.status === 'pending') {
        assertTransition(booking.status, 'cancelled');
        const cancelled = await repository.transitionBookingStatus(booking.reference, 'pending', {
          status: 'cancelled',
          cancelledAt: clock.toISOString(),
        });
        if (!cancelled) {
          throw new DomainError('INVALID_TRANSITION', 'Booking is no longer pending');
        }
        await repository.releaseSeats(booking.tierId, booking.quantity);
        if (waitlistService) await waitlistService.offerFreedSeats(booking.tierId);
        return presentBooking(cancelled);
      }

      if (booking.status === 'paid') {
        assertTransition(booking.status, 'refunded');
        const event = await repository.findEvent(booking.eventId);
        if (!event) throw new DomainError('NOT_FOUND', 'Event not found');

        const { refundedCents } = calculateRefund({
          amountCents: booking.amountCents,
          startsAt: event.startsAt,
          now: clock.now(),
        });

        // Compare-and-set before refunding or releasing seats so concurrent/double
        // cancellations can never release seats or refund twice.
        const refunded = await repository.transitionBookingStatus(booking.reference, 'paid', {
          status: 'refunded',
          cancelledAt: clock.toISOString(),
          refundedCents,
        });
        if (!refunded) {
          throw new DomainError('INVALID_TRANSITION', 'Booking has already been cancelled or refunded');
        }

        if (refundedCents > 0 && booking.chargeId) {
          await paymentGateway.refund({
            chargeId: booking.chargeId,
            amountCents: refundedCents,
            idempotencyKey: booking.reference,
          });
        }

        await repository.releaseSeats(booking.tierId, booking.quantity);
        if (waitlistService) await waitlistService.offerFreedSeats(booking.tierId);
        return presentBooking(refunded);
      }

      assertTransition(booking.status, 'cancelled');
    },
  };
}
