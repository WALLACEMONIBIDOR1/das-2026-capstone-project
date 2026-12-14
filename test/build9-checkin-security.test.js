import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestClock } from '../src/lib/clock.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createAuthService } from '../src/services/authService.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';
import { createCheckinService } from '../src/services/checkinService.js';
import { createTicketingServer } from '../src/server.js';

const TICKET_SECRET = 'test-ticket-secret-key-32-chars-minimum';
const AUTH_SECRET = 'test-auth-secret-key-32-chars-minimum';

for (const [label, makeRepository] of [
  ['memory', () => createMemoryRepository()],
  ['sqlite', () => createSqliteRepository()],
]) {
  describe(`Build 9 Check-In & Security (${label} repository)`, () => {
    let repository;
    let clock;
    let gateway;
    let events;
    let bookings;
    let checkin;
    let auth;
    let server;
    let baseUrl;
    let staffUser;
    let eventId;
    let bookingRef;
    let ticketToken;

    beforeEach(async () => {
      repository = makeRepository();
      clock = createTestClock('2026-07-01T12:00:00.000Z');
      gateway = createMockPaymentGateway();
      events = createEventService({ repository, clock });
      bookings = createBookingService({ repository, paymentGateway: gateway, clock, ticketSecret: TICKET_SECRET });
      checkin = createCheckinService({ repository, ticketSecret: TICKET_SECRET, clock });
      auth = createAuthService({ repository, authSecret: AUTH_SECRET });

      server = createTicketingServer({
        repository,
        authSecret: AUTH_SECRET,
        ticketSecret: TICKET_SECRET,
        clock,
        port: 0,
      });

      await new Promise((resolve) => server.listen(0, resolve));
      baseUrl = `http://127.0.0.1:${server.address().port}`;

      const staffRes = await auth.signup({ name: 'Staff Member', email: 'staff@example.com', password: 'password123', role: 'staff' });
      staffUser = staffRes.user;

      const organizerRes = await auth.signup({ name: 'Org Member', email: 'org@example.com', password: 'password123', role: 'organizer' });
      const attendeeRes = await auth.signup({ name: 'Attendee Member', email: 'att@example.com', password: 'password123', role: 'attendee' });

      const event = await events.createEvent(organizerRes.user.id, {
        title: 'Tech Fest 2026',
        city: 'Lagos',
        startsAt: '2026-08-01T10:00:00.000Z',
      });
      eventId = event.id;

      const tier = await events.addTier(organizerRes.user.id, eventId, {
        name: 'VIP',
        priceCents: 10000,
        capacity: 10,
      });

      await events.publishEvent(organizerRes.user.id, eventId);
      await repository.assignStaff(eventId, staffUser.id);

      const booking = await bookings.book(attendeeRes.user.id, { tierId: tier.id, quantity: 1 });
      bookingRef = booking.reference;
      const paidBooking = await bookings.pay(attendeeRes.user.id, bookingRef, { paymentToken: 'tok_success' });
      ticketToken = paidBooking.ticketToken;
    });

    afterEach(async () => {
      await new Promise((resolve) => server.close(resolve));
      repository.close();
    });

    it('performs valid staff check-in successfully', async () => {
      const result = await checkin.checkIn(staffUser.id, { eventId, ticketToken });
      assert.equal(result.status, 'checked_in');
      assert.equal(result.reference, bookingRef);
      assert.ok(result.checkedAt);
    });

    it('rejects forged or tampered ticket tokens', async () => {
      const forgedToken = `${ticketToken}tampered`;
      await assert.rejects(
        () => checkin.checkIn(staffUser.id, { eventId, ticketToken: forgedToken }),
        (err) => err.code === 'VALIDATION' || err.code === 'NOT_FOUND',
      );
    });

    it('rejects staff not assigned to the event', async () => {
      const otherStaff = await auth.signup({ name: 'Other Staff', email: 'other@example.com', password: 'password123', role: 'staff' });
      await assert.rejects(
        () => checkin.checkIn(otherStaff.user.id, { eventId, ticketToken }),
        (err) => err.code === 'FORBIDDEN',
      );
    });

    it('rejects duplicate check-ins with ALREADY_CHECKED_IN', async () => {
      await checkin.checkIn(staffUser.id, { eventId, ticketToken });
      await assert.rejects(
        () => checkin.checkIn(staffUser.id, { eventId, ticketToken }),
        (err) => err.code === 'ALREADY_CHECKED_IN',
      );
    });

    it('applies standard security headers across responses', async () => {
      const res = await fetch(`${baseUrl}/health`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.ok(res.headers.get('content-security-policy'));
    });
  });
}
