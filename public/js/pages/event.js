import * as api from '../api.js';
import { fetchMe, getToken } from '../session.js';
import { el, clear, formatMoney, formatDate } from '../ui.js';

const page = document.querySelector('#page');
const eventId = new URLSearchParams(location.search).get('id');
let currentUser = null;
let holdTimer = null;

function clearHoldTimer() {
  if (holdTimer) {
    clearInterval(holdTimer);
    holdTimer = null;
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

function showError(message) {
  clear(page);
  page.append(
    el('p', { role: 'alert', class: 'error', text: message }),
    el('p', {}, [el('a', { href: '/', text: 'Back to all events' })]),
  );
}

async function showEvent(notice) {
  clearHoldTimer();
  clear(page);
  page.append(el('p', { role: 'status', class: 'status', text: 'Loading…' }));
  currentUser = getToken() ? await fetchMe() : null;
  let event;
  try {
    event = await api.getEvent(eventId);
  } catch (error) {
    showError(error.code === 'NOT_FOUND' ? 'We could not find that event.' : `Could not load the event: ${error.message}`);
    return;
  }
  document.title = `${event.title} | Event Ticketing`;
  clear(page);

  const loginHref = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
  const bookingPrompt =
    currentUser?.role === 'attendee'
      ? null
      : el('p', { class: 'status' }, [
          currentUser
            ? `Logged in as ${currentUser.role}. Only attendee accounts can book tickets.`
            : 'To book tickets, ',
          currentUser ? null : el('a', { href: loginHref, text: 'log in or sign up as an attendee' }),
          currentUser ? null : '.',
        ]);

  page.append(
    el('h1', { text: event.title }),
    el('p', { class: 'meta', text: `${event.city}${event.venue ? ` · ${event.venue}` : ''}` }),
    el('p', { class: 'meta', text: formatDate(event.startsAt) }),
    el('p', { role: 'alert', class: 'error', id: 'notice', text: notice ?? '' }),
    bookingPrompt,
    el('h2', { text: 'Tickets' }),
    el('ul', { class: 'tier-list' }, event.tiers.map((tier) => tierRow(event, tier))),
    el('section', { id: 'checkout', 'aria-live': 'polite' }),
  );
}

function tierRow(event, tier) {
  const soldOut = tier.seatsLeft === 0;
  const max = Math.min(10, tier.seatsLeft);
  const inputId = `qty-${tier.id}`;
  const message = el('p', { role: 'alert', class: 'error', text: '' });

  const canBook = currentUser?.role === 'attendee';
  const input = el('input', { id: inputId, name: 'quantity', type: 'number', min: 1, max: soldOut ? 10 : max, value: 1, disabled: !canBook });
  const button = el('button', {
    type: 'submit',
    class: soldOut ? 'secondary' : 'primary',
    disabled: !canBook,
    text: soldOut ? (canBook ? 'Join waitlist' : 'Sold out') : canBook ? 'Book' : 'Attendee login required',
  });

  const form = el('form', { class: 'tier-form' }, [
    el('label', { for: inputId, text: 'Quantity' }),
    input,
    button,
  ]);
  const waitlistStatus = el('p', { role: 'status', class: 'status', text: '' });

  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    const quantity = Number(input.value);
    const upperBound = soldOut ? 10 : max;
    // Never trust the picker's max: people can type past it.
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > upperBound) {
      message.textContent = `Choose between 1 and ${upperBound} tickets.`;
      return;
    }
    message.textContent = '';
    waitlistStatus.textContent = '';
    button.disabled = true;
    try {
      if (soldOut) {
        await api.joinWaitlist(event.id, { tierId: tier.id, quantity });
        waitlistStatus.textContent = 'You are on the waitlist! Check My Tickets for offers.';
        button.textContent = 'On waitlist';
      } else {
        const booking = await api.createBooking({ tierId: tier.id, quantity });
        showCheckout(event, tier, booking);
      }
    } catch (error) {
      if (error.code === 'SOLD_OUT') {
        // The page was out of date. Reload so it shows the real numbers.
        showEvent(`${error.message}. The page has been refreshed.`);
      } else {
        message.textContent = error.message;
        button.disabled = false;
      }
    }
  });

  return el('li', { class: 'tier' }, [
    el('div', { class: 'tier-info' }, [
      el('h3', { text: tier.name }),
      el('p', { class: 'price', text: formatMoney(tier.priceCents) }),
      soldOut
        ? el('p', { class: 'badge badge-soldout', text: 'Sold out' })
        : el('p', { class: 'meta', text: `${tier.seatsLeft} seats left` }),
    ]),
    form,
    waitlistStatus,
    message,
  ]);
}

function showCheckout(event, tier, booking) {
  clearHoldTimer();
  const checkout = document.querySelector('#checkout');
  clear(checkout);

  const errorBox = el('p', { role: 'alert', class: 'error', text: '' });
  const countdownEl = booking.holdUntil
    ? el('p', { class: 'meta', text: `Seat hold expires in ${formatCountdown(booking.holdUntil)}` })
    : null;
  if (countdownEl && booking.holdUntil) {
    holdTimer = setInterval(() => {
      const text = formatCountdown(booking.holdUntil);
      countdownEl.textContent = text === 'Expired' ? 'Seat hold expired' : `Seat hold expires in ${text}`;
      if (text === 'Expired') clearHoldTimer();
    }, 1000);
  }
  const select = el('select', { id: 'card', name: 'card' }, [
    el('option', { value: 'tok_success', text: 'Test card that works' }),
    el('option', { value: 'tok_declined', text: 'Test card that is declined' }),
  ]);
  const payButton = el('button', { type: 'submit', class: 'primary', text: `Pay ${formatMoney(booking.amountCents)}` });

  const form = el('form', { class: 'pay-form' }, [
    el('label', { for: 'card', text: 'Payment method (test only, no real cards)' }),
    select,
    payButton,
  ]);

  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    errorBox.textContent = '';
    payButton.disabled = true;
    try {
      const paid = await api.pay(booking.reference, select.value);
      clearHoldTimer();
      showConfirmation(event, tier, paid);
    } catch (error) {
      errorBox.textContent =
        error.code === 'PAYMENT_DECLINED' ? 'Your card was declined. You can try again.' : `Payment failed: ${error.message}`;
      payButton.disabled = false; // the booking stays pending, so the user can retry
    }
  });

  checkout.append(
    el('h2', { text: 'Checkout' }),
    el('p', { text: `${booking.quantity} × ${tier.name} for ${event.title}` }),
    el('p', { class: 'price', text: `Total ${formatMoney(booking.amountCents)}` }),
    el('p', { class: 'meta', text: `Booking reference ${booking.reference}` }),
    countdownEl,
    form,
    errorBox,
  );
  checkout.scrollIntoView({ behavior: 'smooth' });
}

function showConfirmation(event, tier, booking) {
  clear(page);
  page.append(
    el('h1', { text: 'You are booked' }),
    el('p', { text: `${booking.quantity} × ${tier.name} for ${event.title}` }),
    el('p', { class: 'price', text: `Paid ${formatMoney(booking.amountCents)}` }),
    el('p', { text: `Reference: ${booking.reference}` }),
    el('p', {}, [el('a', { href: '/', text: 'Back to all events' })]),
  );
}

if (!eventId) {
  showError('No event was chosen.');
} else {
  showEvent();
}
