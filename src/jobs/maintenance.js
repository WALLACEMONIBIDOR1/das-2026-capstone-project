import { createClock } from '../lib/clock.js';

export async function runMaintenanceSweep({ repository, waitlistService, clock = createClock() }) {
  const nowIso = clock.toISOString();
  const expiredBookings = [];
  const expiredOffers = [];
  const newOffers = [];

  // 1. Expire unpaid pending bookings past their holdUntil deadline.
  const pendingToExpire = await repository.listExpiredPendingBookings(nowIso);
  for (const booking of pendingToExpire) {
    const updated = await repository.transitionBookingStatus(booking.reference, 'pending', {
      status: 'cancelled',
      cancelledAt: nowIso,
    });
    if (!updated) continue;

    await repository.releaseSeats(booking.tierId, booking.quantity);
    expiredBookings.push(updated);

    if (waitlistService) {
      const offered = await waitlistService.offerFreedSeats(booking.tierId);
      newOffers.push(...offered);
    }
  }

  // 2. Expire timed-out waitlist offers and cascade to the next person in line.
  const offersToExpire = await repository.listExpiredWaitlistOffers(nowIso);
  for (const entry of offersToExpire) {
    const updated = await repository.transitionWaitlistStatus(entry.id, 'offered', {
      status: 'expired',
    });
    if (!updated) continue;

    await repository.releaseSeats(entry.tierId, entry.quantity);
    expiredOffers.push(updated);

    if (waitlistService) {
      const offered = await waitlistService.offerFreedSeats(entry.tierId);
      newOffers.push(...offered);
    }
  }

  return { expiredBookings, expiredOffers, newOffers };
}
