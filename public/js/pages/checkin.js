import * as api from '../api.js';
import { requireRole } from '../session.js';
import { el, clear, formatDate } from '../ui.js';

const status = document.querySelector('#status');
const errorBox = document.querySelector('#error');
const form = document.querySelector('#checkin-form');
const eventIdInput = document.querySelector('#event-id');
const ticketTokenInput = document.querySelector('#ticket-token');
const resultSection = document.querySelector('#result-section');
const resultContent = document.querySelector('#result-content');

const user = await requireRole('staff');
if (user) {
  status.textContent = `Welcome staff, ${user.name}. Ready to scan tickets.`;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.textContent = '';
  resultSection.style.display = 'none';
  clear(resultContent);

  const eventId = eventIdInput.value.trim();
  const ticketToken = ticketTokenInput.value.trim();

  if (!eventId || !ticketToken) {
    errorBox.textContent = 'Please provide both event ID and ticket token.';
    return;
  }

  try {
    const booking = await api.checkInTicket({ eventId, ticketToken });
    resultSection.style.display = 'block';
    resultSection.className = 'card success-card';
    resultContent.append(
      el('h3', { style: 'color: green;', text: '✓ Ticket Checked In Successfully' }),
      el('p', { class: 'meta', text: `Reference: ${booking.reference}` }),
      el('p', { class: 'meta', text: `Quantity: ${booking.quantity}` }),
      el('p', { class: 'meta', text: `Status: ${booking.status}` }),
      booking.checkedAt ? el('p', { class: 'meta', text: `Checked in at: ${formatDate(booking.checkedAt)}` }) : null,
    );
    ticketTokenInput.value = '';
  } catch (error) {
    resultSection.style.display = 'block';
    resultSection.className = 'card error-card';
    resultContent.append(
      el('h3', { style: 'color: red;', text: '✗ Check-In Rejected' }),
      el('p', { class: 'error', text: `Error [${error.code || 'ERROR'}]: ${error.message}` }),
    );
  }
});
