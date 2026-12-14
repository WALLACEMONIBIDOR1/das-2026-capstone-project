// Role-aware site navigation rendered into <header class="site-header">.

import { clearSession, fetchMe, getToken, getUser } from './session.js';
import { clear, el } from './ui.js';

function renderNav(header, user) {
  clear(header);

  const links = [
    el('a', { href: '/', text: 'Events' }),
    user?.role === 'attendee' ? el('a', { href: '/tickets', text: 'My tickets' }) : null,
    user?.role === 'organizer' ? el('a', { href: '/organizer', text: 'Organizer' }) : null,
    user?.role === 'staff' ? el('a', { href: '/checkin', text: 'Check-in' }) : null,
    el('a', { href: '/docs', text: 'API docs' }),
  ];

  const authControls = user
    ? [
        el('span', { class: 'nav-user', text: `${user.name} (${user.role})` }),
        el('button', {
          type: 'button',
          class: 'nav-logout',
          text: 'Log out',
          onclick: () => {
            clearSession();
            location.href = '/';
          },
        }),
      ]
    : [el('a', { href: '/login', text: 'Log in / Sign up' })];

  header.append(
    el('a', { class: 'brand', href: '/', text: 'Event Ticketing' }),
    el('nav', { class: 'site-nav', 'aria-label': 'Main navigation' }, [...links, ...authControls]),
  );
}

export async function initNav() {
  const header = document.querySelector('.site-header');
  if (!header) return null;

  const cachedUser = getUser();
  renderNav(header, cachedUser);

  if (getToken()) {
    const freshUser = await fetchMe();
    renderNav(header, freshUser);
    return freshUser;
  }
  return null;
}

initNav();
