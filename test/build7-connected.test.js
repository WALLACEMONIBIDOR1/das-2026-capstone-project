// Build 7: connected flow and cross-role/cross-user isolation tests on both repositories.

import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTicketingServer } from '../src/server.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';

const SECRET = 'build7-test-secret-key';

for (const [name, makeRepository] of Object.entries({ memory: createMemoryRepository, sqlite: createSqliteRepository })) {
  describe(`Build 7 connected flow (${name} repository)`, () => {
    let server;
    let baseUrl;

    beforeEach(async () => {
      if (server) await new Promise((resolve) => server.close(resolve));
      server = createTicketingServer({ repository: makeRepository(), authSecret: SECRET });
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
      if (server) await new Promise((resolve) => server.close(resolve));
    });

    async function call(method, path, { token, body } = {}) {
      const headers = {};
      if (token) headers.authorization = `Bearer ${token}`;
      if (body !== undefined) headers['content-type'] = 'application/json';
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    }

    async function signup(label, role) {
      const res = await call('POST', '/api/auth/signup', {
        body: { name: label, email: `${label}@example.com`, password: 'password-123', role },
      });
      assert.equal(res.status, 201);
      return res.body.token;
    }

    it('runs the full connected organizer -> attendee -> organizer bookings flow', async () => {
      const orgToken = await signup('org-a', 'organizer');

      const created = await call('POST', '/api/events', {
        token: orgToken,
        body: { title: 'Draft Title', city: 'Lagos', venue: 'Old Venue', startsAt: '2027-05-10T18:00:00Z' },
      });
      assert.equal(created.status, 201);
      const eventId = created.body.id;

      const edited = await call('PATCH', `/api/events/${eventId}`, {
        token: orgToken,
        body: { title: 'Lagos Indie Night', venue: 'Terra Kulture' },
      });
      assert.equal(edited.status, 200);
      assert.equal(edited.body.title, 'Lagos Indie Night');
      assert.equal(edited.body.venue, 'Terra Kulture');
      assert.equal(edited.body.city, 'Lagos');

      const tier = await call('POST', `/api/events/${eventId}/tiers`, {
        token: orgToken,
        body: { name: 'VIP', priceCents: 750000, capacity: 25 },
      });
      assert.equal(tier.status, 201);

      const published = await call('POST', `/api/events/${eventId}/publish`, { token: orgToken });
      assert.equal(published.status, 200);
      assert.equal(published.body.status, 'published');

      const adaToken = await signup('ada', 'attendee');
      const search = await call('GET', '/api/events?q=Indie');
      assert.equal(search.status, 200);
      assert.equal(search.body.events.length, 1);
      assert.equal(search.body.events[0].minPriceCents, 750000);
      assert.equal(search.body.events[0].seatsLeft, 25);

      const booking = await call('POST', '/api/bookings', {
        token: adaToken,
        body: { tierId: tier.body.id, quantity: 2 },
      });
      assert.equal(booking.status, 201);

      const paid = await call('POST', `/api/bookings/${booking.body.reference}/pay`, {
        token: adaToken,
        body: { paymentToken: 'tok_success' },
      });
      assert.equal(paid.status, 200);
      assert.equal(paid.body.status, 'paid');

      const myBookings = await call('GET', '/api/bookings', { token: adaToken });
      assert.equal(myBookings.status, 200);
      assert.equal(myBookings.body.bookings.length, 1);
      assert.equal(myBookings.body.bookings[0].reference, booking.body.reference);

      const eventBookings = await call('GET', `/api/my/events/${eventId}/bookings`, { token: orgToken });
      assert.equal(eventBookings.status, 200);
      assert.equal(eventBookings.body.bookings.length, 1);
      const item = eventBookings.body.bookings[0];
      assert.equal(item.reference, booking.body.reference);
      assert.equal(item.tierName, 'VIP');
      assert.equal(item.quantity, 2);
      assert.equal(item.status, 'paid');
      assert.ok(!('userId' in item));
      assert.ok(!('chargeId' in item));
      assert.ok(!('id' in item));
    });

    it('enforces 401 and 403 isolation across roles and users for PATCH and event bookings', async () => {
      const orgA = await signup('org-a', 'organizer');
      const orgB = await signup('org-b', 'organizer');
      const attendee = await signup('att', 'attendee');
      const staff = await signup('staff', 'staff');

      const created = await call('POST', '/api/events', {
        token: orgA,
        body: { title: 'Org A Event', city: 'Abuja', startsAt: '2027-06-01T18:00:00Z' },
      });
      const eventId = created.body.id;

      // Unauthenticated -> 401
      assert.equal((await call('PATCH', `/api/events/${eventId}`, { body: { title: 'Hack' } })).status, 401);
      assert.equal((await call('GET', `/api/my/events/${eventId}/bookings`)).status, 401);

      // Wrong role -> 403
      assert.equal((await call('PATCH', `/api/events/${eventId}`, { token: attendee, body: { title: 'Hack' } })).status, 403);
      assert.equal((await call('PATCH', `/api/events/${eventId}`, { token: staff, body: { title: 'Hack' } })).status, 403);
      assert.equal((await call('GET', `/api/my/events/${eventId}/bookings`, { token: attendee })).status, 403);
      assert.equal((await call('GET', `/api/my/events/${eventId}/bookings`, { token: staff })).status, 403);

      // Other organizer -> 403 FORBIDDEN
      const patchOther = await call('PATCH', `/api/events/${eventId}`, { token: orgB, body: { title: 'Stolen' } });
      assert.equal(patchOther.status, 403);
      assert.equal(patchOther.body.error.code, 'FORBIDDEN');

      const bookingsOther = await call('GET', `/api/my/events/${eventId}/bookings`, { token: orgB });
      assert.equal(bookingsOther.status, 403);
      assert.equal(bookingsOther.body.error.code, 'FORBIDDEN');
    });
  });
}