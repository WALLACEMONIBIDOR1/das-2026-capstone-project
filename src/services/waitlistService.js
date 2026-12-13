import { HOLD_DURATION_MS, WAITLIST_OFFER_MS } from '../config.js';
import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { requireQuantity, requireText } from '../domain/validation.js';
import { createClock } from '../lib/clock.js';
import { requireActor } from './eventService.js';

function toPublicBooking(booking) {
  const { id, userId, chargeId, ...visible } = booking;
  return visible;
}

export function createWaitlistService({
  repository,
  clock = createClock(),
  offerDurationMs = WAITLIST_OFFER_MS,
  holdDurationMs = HOLD_DURATION_MS,
}) {
  async function uniqueReference() {
    let reference;
    do {
      reference = referenceCode();
    } while (await repository.findBookingByReference(reference));
    return reference;
  }

  return {
    async join(actorId, input) {
      const userId = requireActor(actorId);
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }
      const { eventId, tierId, quantity = 1 } = input;
      requireText(tierId, 'tierId');
      requireQuantity(quantity);

      const tier = await repository.findTier(tierId);
      if (!tier || (eventId !== undefined && tier.eventId !== eventId)) {
        throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      }

      const event = await repository.findEvent(tier.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'This event is not open for waitlist');
      }

      const seatsLeft = tier.capacity - tier.sold;
      if (seatsLeft > 0) {
        throw new DomainError('NOT_SOLD_OUT', 'This tier still has seats available');
      }

      const existing = await repository.findActiveWaitlistEntry(tierId, userId);
      if (existing) {
        throw new DomainError('ALREADY_ON_WAITLIST', 'You are already on the waitlist for this tier');
      }

      const entry = {
        id: newId(),
        eventId: tier.eventId,
        tierId,
        userId,
        quantity,
        status: 'waiting',
        createdAt: clock.toISOString(),
      };
      return repository.insertWaitlistEntry(entry);
    },

    async offerFreedSeats(tierId) {
      const waiting = await repository.listWaitingForTier(tierId);
      const offered = [];

      for (const entry of waiting) {
        if (!(await repository.reserveSeats(tierId, entry.quantity))) {
          continue;
        }
        const nowIso = clock.toISOString();
        const offerExpiresAt = new Date(clock.nowMs() + offerDurationMs).toISOString();
        const updated = await repository.transitionWaitlistStatus(entry.id, 'waiting', {
          status: 'offered',
          offeredAt: nowIso,
          offerExpiresAt,
        });
        if (!updated) {
          await repository.releaseSeats(tierId, entry.quantity);
          continue;
        }
        offered.push(updated);
      }

      return offered;
    },

    async acceptOffer(actorId, waitlistId) {
      const userId = requireActor(actorId);
      const entry = await repository.findWaitlistEntry(waitlistId);
      if (!entry) throw new DomainError('NOT_FOUND', 'Waitlist entry not found');
      if (entry.userId !== userId) {
        throw new DomainError('FORBIDDEN', 'Only the waitlist member can accept this offer');
      }

      if (entry.status === 'expired') {
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
      }
      if (entry.status !== 'offered') {
        throw new DomainError('INVALID_STATE', 'This waitlist entry does not have an active offer');
      }
      if (entry.offerExpiresAt && clock.nowMs() >= Date.parse(entry.offerExpiresAt)) {
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
      }

      const tier = await repository.findTier(entry.tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');

      const reference = await uniqueReference();
      const nowIso = clock.toISOString();
      const holdUntil = new Date(clock.nowMs() + holdDurationMs).toISOString();

      const accepted = await repository.transitionWaitlistStatus(entry.id, 'offered', {
        status: 'accepted',
        bookingReference: reference,
      });
      if (!accepted) {
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer is no longer active');
      }

      const booking = {
        id: newId(),
        reference,
        userId,
        eventId: entry.eventId,
        tierId: entry.tierId,
        quantity: entry.quantity,
        amountCents: tier.priceCents * entry.quantity,
        status: 'pending',
        createdAt: nowIso,
        holdUntil,
      };
      const savedBooking = await repository.insertBooking(booking);
      return {
        entry: accepted,
        booking: toPublicBooking(savedBooking),
      };
    },

    async listMine(actorId) {
      const entries = await repository.listWaitlistForUser(requireActor(actorId));
      return Promise.all(
        entries.map(async (entry) => {
          const [event, tier] = await Promise.all([
            repository.findEvent(entry.eventId),
            repository.findTier(entry.tierId),
          ]);
          return {
            ...entry,
            event: event && { title: event.title, city: event.city, venue: event.venue, startsAt: event.startsAt },
            tierName: tier?.name,
            priceCents: tier?.priceCents,
          };
        }),
      );
    },
  };
}
