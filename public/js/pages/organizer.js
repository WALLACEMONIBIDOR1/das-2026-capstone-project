import * as api from '../api.js';
import { requireRole } from '../session.js';
import { clear, el, formatDate, formatMoney } from '../ui.js';

const createForm = document.querySelector('#create-event-form');
const createStatus = document.querySelector('#create-status');
const createError = document.querySelector('#create-error');
const eventsStatus = document.querySelector('#events-status');
const eventsError = document.querySelector('#events-error');
const eventsList = document.querySelector('#my-events');

function toLocalInputValue(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function buildEditForm(event, panelStatus, panelError) {
  const editForm = el('form', { class: 'filters', hidden: true }, [
    el('div', { class: 'field' }, [
      el('label', { for: `edit-title-${event.id}`, text: 'Title' }),
      el('input', { id: `edit-title-${event.id}`, name: 'title', type: 'text', required: true, value: event.title }),
    ]),
    el('div', { class: 'field' }, [
      el('label', { for: `edit-city-${event.id}`, text: 'City' }),
      el('input', { id: `edit-city-${event.id}`, name: 'city', type: 'text', required: true, value: event.city }),
    ]),
    el('div', { class: 'field' }, [
      el('label', { for: `edit-venue-${event.id}`, text: 'Venue' }),
      el('input', { id: `edit-venue-${event.id}`, name: 'venue', type: 'text', value: event.venue ?? '' }),
    ]),
    el('div', { class: 'field' }, [
      el('label', { for: `edit-startsAt-${event.id}`, text: 'Starts at' }),
      el('input', {
        id: `edit-startsAt-${event.id}`,
        name: 'startsAt',
        type: 'datetime-local',
        required: true,
        value: toLocalInputValue(event.startsAt),
      }),
    ]),
    el('button', { type: 'submit', class: 'primary', text: 'Save changes' }),
  ]);

  editForm.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    panelError.textContent = '';
    panelStatus.textContent = 'Saving event…';
    const data = new FormData(editForm);
    try {
      await api.updateEvent(event.id, {
        title: String(data.get('title') ?? ''),
        city: String(data.get('city') ?? ''),
        venue: String(data.get('venue') ?? ''),
        startsAt: new Date(String(data.get('startsAt') ?? '')).toISOString(),
      });
      await loadMyEvents();
    } catch (error) {
      panelStatus.textContent = '';
      panelError.textContent = error.message;
    }
  });
  return editForm;
}

function buildTierForm(event, panelStatus, panelError) {
  const tierForm = el('form', { class: 'filters' }, [
    el('div', { class: 'field' }, [
      el('label', { for: `tier-name-${event.id}`, text: 'Tier name' }),
      el('input', { id: `tier-name-${event.id}`, name: 'name', type: 'text', required: true, placeholder: 'General' }),
    ]),
    el('div', { class: 'field' }, [
      el('label', { for: `tier-price-${event.id}`, text: 'Price (₦)' }),
      el('input', {
        id: `tier-price-${event.id}`,
        name: 'priceNaira',
        type: 'number',
        min: 0,
        step: '0.01',
        required: true,
        placeholder: '5000',
      }),
    ]),
    el('div', { class: 'field' }, [
      el('label', { for: `tier-cap-${event.id}`, text: 'Capacity' }),
      el('input', {
        id: `tier-cap-${event.id}`,
        name: 'capacity',
        type: 'number',
        min: 1,
        step: 1,
        required: true,
        placeholder: '100',
      }),
    ]),
    el('button', { type: 'submit', text: 'Add tier' }),
  ]);

  tierForm.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    panelError.textContent = '';
    panelStatus.textContent = 'Adding tier…';
    const data = new FormData(tierForm);
    // Screen takes Naira; API takes whole kobo/cents. Convert once, here.
    const priceCents = Math.round(Number(data.get('priceNaira')) * 100);
    const capacity = Number(data.get('capacity'));
    try {
      await api.addTier(event.id, {
        name: String(data.get('name') ?? ''),
        priceCents,
        capacity,
      });
      await loadMyEvents();
    } catch (error) {
      panelStatus.textContent = '';
      panelError.textContent = error.message;
    }
  });
  return tierForm;
}

function buildBookingsSection(event) {
  const bookingsBox = el('div', { class: 'bookings-box', hidden: true });
  const bookingsButton = el('button', {
    type: 'button',
    text: 'View bookings',
    onclick: async () => {
      if (!bookingsBox.hidden) {
        bookingsBox.hidden = true;
        bookingsButton.textContent = 'View bookings';
        return;
      }
      bookingsBox.hidden = false;
      bookingsButton.textContent = 'Hide bookings';
      clear(bookingsBox);
      bookingsBox.append(el('p', { class: 'status', text: 'Loading bookings…' }));
      try {
        const { bookings } = await api.listEventBookings(event.id);
        clear(bookingsBox);
        if (bookings.length === 0) {
          bookingsBox.append(el('p', { class: 'meta', text: 'No bookings for this event yet.' }));
          return;
        }
        bookingsBox.append(
          el('h4', { text: `Bookings (${bookings.length})` }),
          el(
            'ul',
            { class: 'compact-list' },
            bookings.map((b) =>
              el('li', {
                text: `${b.reference} · ${b.quantity} × ${b.tierName ?? 'Tier'} · ${formatMoney(b.amountCents)} · ${b.status}`,
              }),
            ),
          ),
        );
      } catch (error) {
        clear(bookingsBox);
        bookingsBox.append(el('p', { role: 'alert', class: 'error', text: error.message }));
      }
    },
  });
  return { bookingsBox, bookingsButton };
}

function eventPanel(event) {
  const panelError = el('p', { role: 'alert', class: 'error', text: '' });
  const panelStatus = el('p', { role: 'status', class: 'status', text: '' });
  const isPublished = event.status === 'published';

  const toggleButton = el('button', {
    type: 'button',
    class: isPublished ? '' : 'primary',
    text: isPublished ? 'Unpublish' : 'Publish',
    onclick: async () => {
      panelError.textContent = '';
      panelStatus.textContent = isPublished ? 'Unpublishing…' : 'Publishing…';
      toggleButton.disabled = true;
      try {
        if (isPublished) await api.unpublishEvent(event.id);
        else await api.publishEvent(event.id);
        await loadMyEvents();
      } catch (error) {
        panelStatus.textContent = '';
        panelError.textContent = error.message;
        toggleButton.disabled = false;
      }
    },
  });

  const editForm = buildEditForm(event, panelStatus, panelError);
  const editToggle = el('button', {
    type: 'button',
    text: 'Edit event',
    onclick: () => {
      editForm.hidden = !editForm.hidden;
    },
  });

  const { bookingsBox, bookingsButton } = buildBookingsSection(event);
  const tierForm = buildTierForm(event, panelStatus, panelError);

  const tiersSection =
    event.tiers.length === 0
      ? el('p', { class: 'meta', text: 'No ticket tiers yet. Add at least one before publishing.' })
      : el(
          'ul',
          { class: 'compact-list' },
          event.tiers.map((tier) =>
            el('li', {
              text: `${tier.name} — ${formatMoney(tier.priceCents)} (${tier.seatsLeft} / ${tier.capacity} seats left)`,
            }),
          ),
        );

  return el('li', { class: 'card' }, [
    el('div', { class: 'card-head' }, [
      el('div', {}, [
        el('h3', {}, [el('a', { href: `/event?id=${encodeURIComponent(event.id)}`, text: event.title })]),
        el('p', { class: 'meta', text: `${event.city}${event.venue ? ` · ${event.venue}` : ''} · ${formatDate(event.startsAt)}` }),
      ]),
      el('span', { class: `badge badge-${event.status}`, text: event.status }),
    ]),
    el('div', { class: 'actions' }, [toggleButton, editToggle, bookingsButton]),
    panelStatus,
    panelError,
    editForm,
    el('h4', { text: 'Ticket tiers' }),
    tiersSection,
    tierForm,
    bookingsBox,
  ]);
}

async function loadMyEvents() {
  eventsStatus.textContent = 'Loading your events…';
  eventsError.textContent = '';
  clear(eventsList);
  try {
    const { events } = await api.listMyEvents();
    if (events.length === 0) {
      eventsStatus.textContent = 'You have not created any events yet.';
      return;
    }
    eventsStatus.textContent = `${events.length} event(s)`;
    eventsList.append(...events.map(eventPanel));
  } catch (error) {
    eventsStatus.textContent = '';
    eventsError.textContent = `Could not load events: ${error.message}`;
  }
}

createForm.addEventListener('submit', async (submitEvent) => {
  submitEvent.preventDefault();
  createError.textContent = '';
  createStatus.textContent = 'Creating draft event…';
  const button = createForm.querySelector('button[type="submit"]');
  button.disabled = true;

  const data = new FormData(createForm);
  try {
    await api.createEvent({
      title: String(data.get('title') ?? ''),
      city: String(data.get('city') ?? ''),
      venue: String(data.get('venue') ?? ''),
      startsAt: new Date(String(data.get('startsAt') ?? '')).toISOString(),
    });
    createForm.reset();
    createStatus.textContent = 'Draft created.';
    await loadMyEvents();
  } catch (error) {
    createStatus.textContent = '';
    createError.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

const user = await requireRole('organizer');
if (user) {
  await loadMyEvents();
}
