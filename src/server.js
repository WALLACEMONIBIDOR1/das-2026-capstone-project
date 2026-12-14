import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createAppServer } from './http/app.js';
import { Router } from './http/router.js';
import { registerApiRoutes } from './http/routes.js';
import { runMaintenanceSweep } from './jobs/maintenance.js';
import { createClock } from './lib/clock.js';
import { createMockPaymentGateway } from './lib/mockPaymentGateway.js';
import { createSqliteRepository } from './repositories/sqlite.js';
import { createBookingService } from './services/bookingService.js';
import { createEventService } from './services/eventService.js';
import { createWaitlistService } from './services/waitlistService.js';
import {
  AUTH_SECRET,
  DATABASE_PATH,
  HOLD_DURATION_MS,
  MAINTENANCE_INTERVAL_MS,
  PORT,
  TICKET_SECRET,
  WAITLIST_OFFER_MS,
} from './config.js';
import { createAuthService } from './services/authService.js';
import { createCheckinService } from './services/checkinService.js';

// The one place where the layers are wired together. Tests call this too, and
// can pass in their own repository or payment gateway. With no repository, it
// uses an empty SQLite database in memory.
export function createTicketingServer({
  repository = createSqliteRepository(),
  paymentGateway = createMockPaymentGateway(),
  clock = createClock(),
  holdDurationMs = HOLD_DURATION_MS,
  offerDurationMs = WAITLIST_OFFER_MS,
  maintenanceIntervalMs = MAINTENANCE_INTERVAL_MS,
  // The secret that signs login tokens. Tests pass their own.
  authSecret = AUTH_SECRET ?? randomBytes(32).toString('hex'),
  ticketSecret = TICKET_SECRET ?? randomBytes(32).toString('hex'),
} = {}) {
  const eventService = createEventService({ repository });
  const waitlistService = createWaitlistService({ repository, clock, offerDurationMs, holdDurationMs });
  const bookingService = createBookingService({
    repository,
    paymentGateway,
    clock,
    holdDurationMs,
    waitlistService,
  });
  const authService = createAuthService({ repository, authSecret });
  const checkinService = createCheckinService({ repository, ticketSecret, clock });
  const router = registerApiRoutes(new Router(), {
    eventService,
    bookingService,
    waitlistService,
    authService,
    checkinService,
    authSecret,
    now: clock.now,
  });
  const server = createAppServer({ router });

  if (maintenanceIntervalMs > 0) {
    const timer = setInterval(() => {
      runMaintenanceSweep({ repository, waitlistService, clock }).catch(() => {});
    }, maintenanceIntervalMs);
    timer.unref();
    server.on('close', () => clearInterval(timer));
  }

  return server;
}

// The real server keeps its data in a SQLite file, so it survives a restart.
export function startServer(port = PORT, databasePath = DATABASE_PATH) {
  const repository = createSqliteRepository({ path: databasePath });
  const server = createTicketingServer({ repository });
  server.on('close', () => repository.close());
  server.listen(port, () => {
    console.log(`Event ticketing server listening on port ${port}`);
    console.log(`Data is stored in ${databasePath}`);
    if (!AUTH_SECRET) console.log('AUTH_SECRET is not set: logins end when the server restarts.');
  });

  const shutDown = () => server.close(() => process.exit(0));
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
