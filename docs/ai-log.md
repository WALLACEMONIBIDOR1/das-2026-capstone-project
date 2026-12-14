# AI Development Log

## Build 1: Domain Core in the Terminal
### Prompt 1 — Initial Project Setup & Build 1 Audit
- **What I asked:** Provided Cline with the master architectural prompt to inspect `docs/milestones.md`, `docs/user-stories.md`, and the starter domain files, and prepare Build 1.
- **What came back:** Verified the complete Build 1 deliverable set:
  - `npm run demo` prints the whole story: an event sells out, a booking is refused (SOLD_OUT), two people join the waitlist, a booking is cancelled, and the next person in line is named.
  - `npm run benchmark` shows Map.get (0.64 ms) vs Array.find (808.93 ms) for 100,000 bookings; the Map is ~1,266x faster (Map is O(1), Array.find is O(n)).
  - `npm test` runs 194 tests and all pass (inventory, queue, mergeSort, router, SQLite, constraints, REST API, OpenAPI, concurrency).
  - Domain files are present: `src/domain/errors.js`, `ids.js`, `inventory.js`, `waitlistQueue.js`, `validation.js`, `sorting.js`, `eventSearch.js`; `src/domain` uses only pure domain code (no I/O, no HTTP, no SQLite imports).
- **What was wrong / What I changed:** Nothing. Build 1 was already complete: branch `build-1` exists locally and on `origin`; all Build 1 "Done when" criteria are satisfied (demo, benchmark, tests). No code modifications were needed.


## Build 7

### Prompt 1: connect the frontend, add organizer event editing & event bookings, and verify isolation
- **What I asked:** Add `GET /api/my/events/:id/bookings` and `PATCH /api/events/:id` across both repositories and OpenAPI, rewrite `public/js/api.js` to use `fetch` with `Bearer` auth, add `session.js`, `nav.js`, `login.html`, `tickets.html`, and `organizer.html`, update `home.js`, `event.js`, and `docs.html`, and add `test/build7-connected.test.js`.
- **What came back:** Implemented `listBookingsForEvent` in `memory.js` and `sqlite.js`, `updateEvent` in `eventService.js`, `listForEvent` in `bookingService.js`, `router.patch`, routes and OpenAPI schemas, the connected frontend pages and session/navigation helpers, and connected/isolation tests on both repositories.
- **What was wrong (or "nothing"):** `test/openapi.test.js` maintains an explicit list of documented routes, so adding the two new endpoints required updating `test/openapi.test.js` alongside `src/http/openapi.js`. Also removed the mock `holdUntil` countdown from `public/js/pages/event.js` because the real API does not issue seat-hold expirations until Build 8.

---  

## Build 8: Refunds, waitlist, expiry, real test suite

### Prompt 1: implement time-based refunds, controllable clock, waitlist offers with cascading expiry, and test suite
- **What I asked:** Implement Build 8 end-to-end across controllable clock (`src/lib/clock.js`), pure domain refund policy (`src/domain/refundPolicy.js`), paid cancellation with CAS idempotency in `bookingService.js`, FIFO waitlist service (`src/services/waitlistService.js`), background maintenance sweep job (`src/jobs/maintenance.js`), frontend pages (`event.js`, `tickets.js`), OpenAPI specifications, and end-to-end lifecycle test suite (`test/build8-lifecycle.test.js`).
- **What came back:** 
  - Created `src/lib/clock.js` providing injectable `createClock()` and deterministic `createTestClock()` (`advance(ms)`, `set(iso)`).
  - Created pure domain `src/domain/refundPolicy.js` calculating whole-cents refunds (`>= 7d -> 100%`, `>= 2d -> 50%` with `Math.floor`, `< 2d -> 0%`, `<= 0 -> EVENT_STARTED`).
  - Added atomic compare-and-set status transitions (`transitionBookingStatus`, `transitionWaitlistStatus`), hold expiration queries, and waitlist management to `src/repositories/memory.js` and `src/repositories/sqlite.js`.
  - Added `holdUntil` to pending bookings and updated `bookingService.js` to enforce hold expiration (`BOOKING_EXPIRED`), calculate policy refunds for paid cancellations, call `paymentGateway.refund`, release seats at most once, and trigger waitlist offers.
  - Implemented `src/services/waitlistService.js` (`join`, `offerFreedSeats`, `acceptOffer`, `listMine`) and `src/jobs/maintenance.js` (sweeps expired unpaid holds and cascading expired waitlist offers).
  - Added waitlist endpoints (`POST /api/events/:id/waitlist`, `POST /api/waitlist/:id/accept`, `GET /api/my/waitlist`) and OpenAPI documentation.
  - Updated frontend pages: `public/js/pages/event.js` displays "Join waitlist" on sold-out tiers and live seat hold countdown during checkout; `public/js/pages/tickets.js` displays refund percentage and amount preview before confirming cancellation, along with a Waitlist & Offers section with active countdowns and acceptance buttons.
  - Added `test/build8-lifecycle.test.js` verifying refund boundaries, double-cancel idempotency, unpaid hold expiration, late payment refusal, FIFO waitlist ordering, and multi-user offer cascades on both `memory` and `sqlite` repositories.
- **What was wrong (or "nothing"):**
  - In `test/api.test.js`, the pre-Build 8 test expected paid cancellation to fail with `INVALID_STATE`. In Build 8, paid cancellations now succeed and refund according to the policy; updated the test to expect 200 `refunded` and subsequent double-cancel rejection (`INVALID_TRANSITION`).
  - In `test/sqliteRepository.test.js`, the booking key shape check needed to expect `holdUntil` alongside the existing booking fields.
  - Synchronized `docs/openapi.json` via `npm run export:openapi`.

## Build 9: Cryptographically Signed QR Tickets, Staff Check-In, & Security Hardening

### Prompt 1: implement Build 9 end-to-end
- **What I asked:** Implement Build 9 end-to-end:
  - Cryptographically signed QR tickets (`src/lib/ticketToken.js`) using `node:crypto` HMAC-SHA256 signing and verification.
  - Staff check-in service (`src/services/checkinService.js`) and `POST /api/checkin` (guarded by `requireRole('staff')` + staff assignment check for that event) enforcing HMAC verification, paid booking state, event matching, atomic transition to `checked_in`, and duplicate scan rejection (`ALREADY_CHECKED_IN`).
  - QR rendering (`public/js/qr.js`) on `public/tickets.html` for paid/checked-in tickets, and `public/checkin.html` + `public/js/pages/checkin.js` linked in `public/js/nav.js` for `staff`.
  - Security hardening: `src/http/securityHeaders.js` (CSP, nosniff, frame options, referrer policy) and `src/lib/rateLimit.js` (in-memory per-IP rate limiter protecting sensitive endpoints with 429 and Retry-After).
  - Environment configuration (`src/config.js`, `.env.example`, `.gitignore`, `docs/security-checklist.md`).
  - OpenAPI updates (`src/http/openapi.js` and `docs/openapi.json`), GitHub Actions CI workflow (`.github/workflows/ci.yml` targeting Node 22), and comprehensive test suite (`test/build9-checkin-security.test.js`).
- **What came back:**
  - Created `src/lib/ticketToken.js` with HMAC-SHA256 sign and verify functions using constant-time `timingSafeEqual`.
  - Added `checked_at` column and `event_staff` table to SQLite schema & migration, plus repository methods (`assignStaff`, `isStaffAssigned`, etc.) across `memory.js` and `sqlite.js`.
  - Created `src/services/checkinService.js` and wired `POST /api/checkin` in `src/http/routes.js` and `src/server.js`.
  - Implemented `public/js/qr.js` (SVG QR generator) and rendered QR codes/tokens on `public/tickets.html`, along with `public/checkin.html` and `public/js/pages/checkin.js` for staff.
  - Created `src/http/securityHeaders.js` and `src/lib/rateLimit.js`, integrating security headers and rate limiting into `src/http/app.js`.
  - Updated `src/config.js`, created `.env.example`, and wrote `docs/security-checklist.md`.
  - Updated OpenAPI docs (`src/http/openapi.js` and `docs/openapi.json`), added `.github/workflows/ci.yml`, and created `test/build9-checkin-security.test.js`.
  - Verified `npm test`: all 221 tests passed with 0 failures across both `memory` and `sqlite` repositories.

