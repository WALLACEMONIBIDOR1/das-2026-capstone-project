import * as api from '../api.js';
import { requireRole } from '../session.js';
import { clear, el, formatDate, formatMoney } from '../ui.js';

const status = document.querySelector('#status');
const errorBox = document.querySelector('#error');
const list = document.querySelector('#bookings');

function statusBadge(bookingStatus) {
  return el('span', { class: `badge badge-${bookingStatus}`, text: bookingStatus });
}

function bookingCard(booking) {
  const cardError = el('p', { role: 'alert', class: 'error', text: '' });
  const actions = [];

  if (booking.status === 'pending') {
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
          await loadBookings();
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
        await loadBookings();
      } catch (error) {
        cardError.textContent =
          error.code === 'PAYMENT_DECLINED' ? 'Your card was declined. You can try again.' : error.message;
        payButton.disabled = false;
        cancelButton.disabled = false;
      }
    });
    actions.push(payForm);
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
    statusBadge(booking.status),
    ...actions,
    cardError,
  ]);
}

async function loadBookings() {
  status.textContent = 'Loading your bookings…';
  errorBox.textContent = '';
  clear(list);
  try {
    const { bookings } = await api.listMyBookings();
    if (bookings.length === 0) {
      status.textContent = 'You have no bookings yet.';
      return;
    }
    status.textContent = `${bookings.length} booking(s)`;
    list.append(...bookings.map(bookingCard));
  } catch (error) {
    status.textContent = '';
    errorBox.textContent = `Could not load bookings: ${error.message}`;
  }
}

const user = await requireRole('attendee');
if (user) {
  await loadBookings();
}
