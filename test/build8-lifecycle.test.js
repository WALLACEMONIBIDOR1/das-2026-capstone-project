import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateRefund } from '../src/domain/refundPolicy.js';
import { DomainError } from '../src/domain/errors.js';
import { runMaintenanceSweep } from '../src/jobs/maintenance.js';
import { createTestClock } from '../src/lib/clock.js';
import { createMockPaymentGateway, SUCCESS_TOKEN } from '../src/lib/mockPaymentGateway.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createAuthService } from '../src/services/authService.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';
import { createWaitlistService } from '../src/services/waitlistService.js';
import { createTicketingServer } from '../src/server.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SECRET = 'test-secret-for-build-8-lifecycle';

describe('Refund policy (pure domain)', () => {
  const startsAt = '2026-07-15T18:00:00.000Z';

  it('gives 100% at exactly 7 days before start', () => {
    const now = new Date(Date.parse(startsAt) - 7 * DAY_MS);
    assert.deepEqual(calculateRefund({ amountCents: 5000, startsAt, now }), {
      refundedCents: 5000,
      percentage: 100,
    });
  });

  it('gives 50% at 6 days 23 hours before start', () => {
    const now = new Date(Date.parse(startsAt) - (7 * DAY_MS - HOUR_MS));
    assert.deepEqual(calculateRefund({ amountCents: 5000, startsAt, now }), {
      refundedCents: 2500,
      percentage: 50,
    });
  });

  it('gives 50% at exactly 2 days before start and floors odd cents', () => {
    const now = new Date(Date.parse(startsAt) - 2 * DAY_MS);
    assert.deepEqual(calculateRefund({ amountCents: 5001, startsAt, now }), {
      refundedCents: 2500,
      percentage: 50,
    });
  });

  it('gives 0% at 1 day 23 hours before start', () => {
    const now = new Date(Date.parse(startsAt) - (2 * DAY_MS - HOUR_MS));
    assert.deepEqual(calculateRefund({ amountCents: 5000, startsAt, now }), {
      refundedCents: 0,
      percentage: 0,
    });
  });

  it('throws EVENT_STARTED when now is at or after startsAt', () => {
    assert.throws(
      () => calculateRefund({ amountCents: 5000, startsAt, now: startsAt }),
      (err) => err instanceof DomainError && err.code === 'EVENT_STARTED',
    );
    assert.throws(
      () => calculateRefund({ amountCents: 5000, startsAt, now: new Date(Date.parse(startsAt) + 1000) }),
      (err) => err instanceof DomainError && err.code === 'EVENT_STARTED',
    );
  });
});

for (const [label, makeRepository] of [
  ['memory', () => createMemoryRepository()],
  ['sqlite', () => createSqliteRepository()],
]) {
  describe(`Build 8 lifecycle (${label} repository)`, () => {
    let repository;
    let clock;
    let gateway;
    let events;
    let waitlist;
    let bookings;

    beforeEach(() => {
      repository = makeRepository();
      clock = createTestClock('2026-07-01T12:00:00.000Z');
      gateway = createMockPaymentGateway();
      events = createEventService({ repository });
      waitlist = createWaitlistService({
        repository,
        clock,
        offerDurationMs: 10 * 60 * 1000,
        holdDurationMs: 15 * 60 * 1000,
      });
      bookings = createBookingService({
        repository,
        paymentGateway: gateway,
        clock,
        holdDurationMs: 15 * 60 * 1000,
        waitlistService: waitlist,
      });
    });

    afterEach(() => {
      repository.close();
    });

    async function setupEvent({ startsAt = '2026-07-20T18:00:00.000Z', capacity = 2, priceCents = 5000 } = {}) {
      const event = await events.createEvent('org-1', { title: 'Lagos Live', city: 'Lagos', startsAt });
      const tier = await events.addTier('org-1', event.id, { name: 'General', priceCents, capacity });
      await events.publishEvent('org-1', event.id);
      return { event, tier };
    }

    it('cancelling a paid booking refunds by policy and double-cancel is idempotent', async () => {
      const { tier } = await setupEvent({ startsAt: '2026-07-04T12:00:00.000Z', capacity: 2, priceCents: 5001 });
      const b = await bookings.book('att-1', { tierId: tier.id, quantity: 1 });
      await bookings.pay('att-1', b.reference, { paymentToken: SUCCESS_TOKEN });

      const refunded = await bookings.cancel('att-1', b.reference);
      assert.equal(refunded.status, 'refunded');
      assert.equal(refunded.refundedCents, 2500);
      assert.equal(gateway.refundCount, 1);
      assert.equal((await repository.findTier(tier.id)).sold, 0);

      await assert.rejects(
        () => bookings.cancel('att-1', b.reference),
        (err) => err instanceof DomainError && err.code === 'INVALID_TRANSITION',
      );
      assert.equal(gateway.refundCount, 1);
      assert.equal((await repository.findTier(tier.id)).sold, 0);
    });

    it('expires unpaid holds, rejects late payment with BOOKING_EXPIRED, and leaves paid bookings intact', async () => {
      const { tier } = await setupEvent({ capacity: 2 });
      const unpaid = await bookings.book('att-1', { tierId: tier.id, quantity: 1 });
      const paid = await bookings.book('att-2', { tierId: tier.id, quantity: 1 });
      await bookings.pay('att-2', paid.reference, { paymentToken: SUCCESS_TOKEN });

      clock.advance(16 * 60 * 1000);

      await assert.rejects(
        () => bookings.pay('att-1', unpaid.reference, { paymentToken: SUCCESS_TOKEN }),
        (err) => err instanceof DomainError && err.code === 'BOOKING_EXPIRED',
      );

      const sweep = await runMaintenanceSweep({ repository, waitlistService: waitlist, clock });
      assert.equal(sweep.expiredBookings.length, 1);
      assert.equal(sweep.expiredBookings[0].reference, unpaid.reference);
      assert.equal(sweep.expiredBookings[0].status, 'cancelled');
      assert.equal((await repository.findTier(tier.id)).sold, 1);
      assert.equal((await repository.findBookingByReference(paid.reference)).status, 'paid');
    });

    it('enforces waitlist join rules and cascades expired offers in FIFO order', async () => {
      const { event, tier } = await setupEvent({ capacity: 1 });
      await bookings.book('att-0', { tierId: tier.id, quantity: 1 });

      const openTier = await events.addTier('org-1', event.id, { name: 'VIP', priceCents: 10000, capacity: 2 });
      await assert.rejects(
        () => waitlist.join('att-1', { eventId: event.id, tierId: openTier.id, quantity: 1 }),
        (err) => err instanceof DomainError && err.code === 'NOT_SOLD_OUT',
      );

      const entryA = await waitlist.join('att-1', { eventId: event.id, tierId: tier.id, quantity: 1 });
      clock.advance(1000);
      const entryB = await waitlist.join('att-2', { eventId: event.id, tierId: tier.id, quantity: 1 });
      clock.advance(1000);
      const entryC = await waitlist.join('att-3', { eventId: event.id, tierId: tier.id, quantity: 1 });

      await assert.rejects(
        () => waitlist.join('att-1', { eventId: event.id, tierId: tier.id, quantity: 1 }),
        (err) => err instanceof DomainError && err.code === 'ALREADY_ON_WAITLIST',
      );

      clock.advance(16 * 60 * 1000);
      const sweep1 = await runMaintenanceSweep({ repository, waitlistService: waitlist, clock });
      assert.equal(sweep1.newOffers.length, 1);
      assert.equal(sweep1.newOffers[0].id, entryA.id);
      assert.equal(sweep1.newOffers[0].status, 'offered');
      assert.equal((await repository.findTier(tier.id)).sold, 1);

      await assert.rejects(
        () => bookings.book('att-4', { tierId: tier.id, quantity: 1 }),
        (err) => err instanceof DomainError && err.code === 'SOLD_OUT',
      );

      clock.advance(11 * 60 * 1000);
      await assert.rejects(
        () => waitlist.acceptOffer('att-1', entryA.id),
        (err) => err instanceof DomainError && err.code === 'OFFER_EXPIRED',
      );

      const sweep2 = await runMaintenanceSweep({ repository, waitlistService: waitlist, clock });
      assert.equal(sweep2.expiredOffers.length, 1);
      assert.equal(sweep2.expiredOffers[0].id, entryA.id);
      assert.equal(sweep2.newOffers.length, 1);
      assert.equal(sweep2.newOffers[0].id, entryB.id);
      assert.equal((await repository.findWaitlistEntry(entryC.id)).status, 'waiting');

      const accepted = await waitlist.acceptOffer('att-2', entryB.id);
      assert.equal(accepted.entry.status, 'accepted');
      assert.equal(accepted.booking.status, 'pending');
      const paid = await bookings.pay('att-2', accepted.booking.reference, { paymentToken: SUCCESS_TOKEN });
      assert.equal(paid.status, 'paid');
    });

    it('exposes waitlist HTTP endpoints end-to-end', async () => {
      const auth = createAuthService({ repository, authSecret: SECRET });
      const { token: orgToken } = await auth.signup({ name: 'Org', email: 'org@example.com', password: 'password123', role: 'organizer' });
      const { token: aToken } = await auth.signup({ name: 'Alice', email: 'alice@example.com', password: 'password123', role: 'attendee' });
      const { token: bToken } = await auth.signup({ name: 'Bob', email: 'bob@example.com', password: 'password123', role: 'attendee' });

      const server = createTicketingServer({
        repository,
        paymentGateway: gateway,
        clock,
        maintenanceIntervalMs: 0,
        authSecret: SECRET,
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const baseUrl = `http://127.0.0.1:${server.address().port}`;

      try {
        const call = async (method, path, token, body) => {
          const res = await fetch(`${baseUrl}${path}`, {
            method,
            headers: {
              ...(token ? { authorization: `Bearer ${token}` } : {}),
              ...(body ? { 'content-type': 'application/json' } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
          });
          return { status: res.status, body: await res.json() };
        };

        const event = (await call('POST', '/api/events', orgToken, { title: 'TestFest', city: 'Lagos', startsAt: '2026-07-25T18:00:00.000Z' })).body;
        const tier = (await call('POST', `/api/events/${event.id}/tiers`, orgToken, { name: 'GA', priceCents: 2000, capacity: 1 })).body;
        await call('POST', `/api/events/${event.id}/publish`, orgToken);

        const bookingA = (await call('POST', '/api/bookings', aToken, { tierId: tier.id, quantity: 1 })).body;
        const joinB = await call('POST', `/api/events/${event.id}/waitlist`, bToken, { tierId: tier.id, quantity: 1 });
        assert.equal(joinB.status, 201);

        const cancelA = await call('POST', `/api/bookings/${bookingA.reference}/cancel`, aToken);
        assert.equal(cancelA.status, 200);

        const myWaitlist = await call('GET', '/api/my/waitlist', bToken);
        assert.equal(myWaitlist.status, 200);
        assert.equal(myWaitlist.body.entries[0].status, 'offered');

        const acceptB = await call('POST', `/api/waitlist/${myWaitlist.body.entries[0].id}/accept`, bToken);
        assert.equal(acceptB.status, 200);
        assert.equal(acceptB.body.booking.status, 'pending');
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });
  });
}

