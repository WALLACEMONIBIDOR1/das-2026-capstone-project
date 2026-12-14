import * as api from '../api.js';
import { requireRole } from '../session.js';
import { clear, el, formatDate, formatMoney } from '../ui.js';
import { renderQR } from '../qr.js';

const status = document.querySelector('#status');
const errorBox = document.querySelector('#error');
const list = document.querySelector('#bookings');
const waitlistStatus = document.querySelector('#waitlist-status');
const waitlistList = document.querySelector('#waitlist');

let countdownTimer = null;

function clearCountdowns() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function formatCountdown(targetIso) {
  const remainingMs = Date.parse(targetIso) - Date.now();
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 'Expired';
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function previewRefund(amountCents, startsAt) {
  const remainingMs = Date.parse(startsAt) - Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return { eligible: false, refundedCents: 0, percentage: 0 };
  }
  if (remainingMs >= 7 * dayMs) {
    return { eligible: true, refundedCents: amountCents, percentage: 100 };
  }
  if (remainingMs >= 2 * dayMs) {
    return { eligible: true, refundedCents: Math.floor(amountCents / 2), percentage: 50 };
  }
  return { eligible: true, refundedCents: 0, percentage: 0 };
}

function statusBadge(bookingStatus) {
  return el('span', { class: `badge badge-${bookingStatus}`, text: bookingStatus });
}

function bookingCard(booking, countdownTargets) {
  const cardError = el('p', { role: 'alert', class: 'error', text: '' });
  const actions = [];

  if (booking.status === 'pending') {
    if (booking.holdUntil) {
      const holdEl = el('p', { class: 'meta', text: `Hold expires in ${formatCountdown(booking.holdUntil)}` });
      countdownTargets.push({ el: holdEl, targetIso: booking.holdUntil, prefix: 'Hold expires in ', expiredText: 'Hold expired' });
      actions.push(holdEl);
    }

    const select = el('select', { 'aria-label': 'Payment method' }, [
      el('option', { value: 'tok_success', text: 'Test card that works' }),
      el('option', { value: 'tok_declined', text: 'Test card that is declined' }),
    ]);
    const payButton = el('button', { type: 'submit', class: 'primary', text: `Pay ${formatMoney(booking.amountCents)}` });
    const cancelButton = el('button', {
      type: 'button',
      text: 'Cancel booking',
      onclick: async () => {
        cardError.textContent = '';
        cancelButton.disabled = true;
        payButton.disabled = true;
        try {
          await api.cancelBooking(booking.reference);
          await loadAll();
        } catch (error) {
          cardError.textContent = error.message;
          cancelButton.disabled = false;
          payButton.disabled = false;
        }
      },
    });

    const payForm = el('form', { class: 'pay-form' }, [select, payButton, cancelButton]);
    payForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      cardError.textContent = '';
      payButton.disabled = true;
      cancelButton.disabled = true;
      try {
        await api.pay(booking.reference, select.value);
        await loadAll();
      } catch (error) {
        cardError.textContent =
          error.code === 'PAYMENT_DECLINED' ? 'Your card was declined. You can try again.' : error.message;
        payButton.disabled = false;
        cancelButton.disabled = false;
      }
    });
    actions.push(payForm);
  } else if ((booking.status === 'paid' || booking.status === 'checked_in') && booking.ticketToken) {
    if (booking.status === 'paid' && booking.event?.startsAt) {
      const previewContainer = el('div', { class: 'refund-preview' });
      const cancelTrigger = el('button', {
        type: 'button',
        text: 'Cancel & refund',
        onclick: () => {
          clear(previewContainer);
          const preview = previewRefund(booking.amountCents, booking.event.startsAt);
          if (!preview.eligible) {
            cardError.textContent = 'This event has already started and cannot be cancelled.';
            return;
          }
          const confirmBtn = el('button', {
            type: 'button',
            class: 'primary',
            text: `Confirm cancel (${formatMoney(preview.refundedCents)} refund)`,
            onclick: async () => {
              cardError.textContent = '';
              confirmBtn.disabled = true;
              try {
                await api.cancelBooking(booking.reference);
                await loadAll();
              } catch (error) {
                cardError.textContent = error.message;
                confirmBtn.disabled = false;
              }
            },
          });
          const keepBtn = el('button', {
            type: 'button',
            text: 'Keep booking',
            onclick: () => clear(previewContainer),
          });
          previewContainer.append(
            el('p', {
              class: 'meta',
              text: `Refund policy: ${preview.percentage}% (${formatMoney(preview.refundedCents)} of ${formatMoney(booking.amountCents)}).`,
            }),
            confirmBtn,
            keepBtn,
          );
        },
      });
      actions.push(cancelTrigger, previewContainer);
    }
    const qrContainer = el('div', { class: 'qr-container' }, [
      renderQR(booking.ticketToken, 140),
      el('p', { class: 'meta', text: `Ticket Token: ${booking.ticketToken}` }),
    ]);
    actions.push(qrContainer);
  }

  return el('li', { class: 'card' }, [
    el('h2', {}, [
      booking.event
        ? el('a', { href: `/event?id=${encodeURIComponent(booking.eventId)}`, text: booking.event.title })
        : booking.eventId,
    ]),
    booking.event ? el('p', { class: 'meta', text: `${booking.event.city}${booking.event.venue ? ` · ${booking.event.venue}` : ''}` }) : null,
    booking.event ? el('p', { class: 'meta', text: formatDate(booking.event.startsAt) }) : null,
    el('p', { class: 'meta', text: `${booking.quantity} × ${booking.tierName ?? 'Ticket'} · Ref ${booking.reference}` }),
    el('p', { class: 'price', text: formatMoney(booking.amountCents) }),
    booking.status === 'refunded' && Number.isInteger(booking.refundedCents)
      ? el('p', { class: 'meta', text: `Refunded: ${formatMoney(booking.refundedCents)}` })
      : null,
    statusBadge(booking.status),
    ...actions,
    cardError,
  ]);
}

function waitlistCard(entry, countdownTargets) {
  const cardError = el('p', { role: 'alert', class: 'error', text: '' });
  const actions = [];

  if (entry.status === 'offered') {
    if (entry.offerExpiresAt) {
      const offerEl = el('p', { class: 'meta', text: `Offer expires in ${formatCountdown(entry.offerExpiresAt)}` });
      countdownTargets.push({
        el: offerEl,
        targetIso: entry.offerExpiresAt,
        prefix: 'Offer expires in ',
        expiredText: 'Offer expired',
      });
      actions.push(offerEl);
    }
    const acceptButton = el('button', {
      type: 'button',
      class: 'primary',
      text: 'Accept offer',
      onclick: async () => {
        cardError.textContent = '';
        acceptButton.disabled = true;
        try {
          await api.acceptWaitlistOffer(entry.id);
          await loadAll();
        } catch (error) {
          cardError.textContent = error.message;
          acceptButton.disabled = false;
        }
      },
    });
    actions.push(acceptButton);
  }

  return el('li', { class: 'card' }, [
    el('h3', {}, [
      entry.event
        ? el('a', { href: `/event?id=${encodeURIComponent(entry.eventId)}`, text: entry.event.title })
        : entry.eventId,
    ]),
    el('p', { class: 'meta', text: `${entry.quantity} × ${entry.tierName ?? 'Ticket'}` }),
    statusBadge(entry.status),
    entry.bookingReference ? el('p', { class: 'meta', text: `Booking ref: ${entry.bookingReference}` }) : null,
    ...actions,
    cardError,
  ]);
}

async function loadAll() {
  clearCountdowns();
  status.textContent = 'Loading your bookings…';
  errorBox.textContent = '';
  clear(list);
  clear(waitlistList);
  const countdownTargets = [];

  try {
    const [{ bookings }, { entries }] = await Promise.all([api.listMyBookings(), api.listMyWaitlist()]);
    if (bookings.length === 0) {
      status.textContent = 'You have no bookings yet.';
    } else {
      status.textContent = `${bookings.length} booking(s)`;
      list.append(...bookings.map((booking) => bookingCard(booking, countdownTargets)));
    }

    if (entries.length === 0) {
      waitlistStatus.textContent = 'You are not on any waitlists.';
    } else {
      waitlistStatus.textContent = `${entries.length} waitlist entry(ies)`;
      waitlistList.append(...entries.map((entry) => waitlistCard(entry, countdownTargets)));
    }

    if (countdownTargets.length > 0) {
      countdownTimer = setInterval(() => {
        for (const item of countdownTargets) {
          const text = formatCountdown(item.targetIso);
          item.el.textContent = text === 'Expired' ? item.expiredText : `${item.prefix}${text}`;
        }
      }, 1000);
    }
  } catch (error) {
    status.textContent = '';
    errorBox.textContent = `Could not load bookings: ${error.message}`;
  }
}

const user = await requireRole('attendee');
if (user) {
  await loadAll();
}
