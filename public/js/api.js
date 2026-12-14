// The API seam. Pages call only these functions and never call fetch directly.
// Sends Authorization: Bearer <token> when logged in, and clears the session on 401.

import { clearSession, getToken } from './session.js';

function apiError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

async function request(method, path, body) {
  const headers = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (response.status === 401) {
    clearSession();
  }

  if (!response.ok) {
    const code = data?.error?.code ?? 'HTTP_ERROR';
    const message = data?.error?.message ?? (response.statusText || 'Request failed');
    throw apiError(response.status, code, message);
  }

  return data;
}

// --- Auth ---
export function signup({ name, email, password, role }) {
  return request('POST', '/api/auth/signup', { name, email, password, role });
}

export function login({ email, password }) {
  return request('POST', '/api/auth/login', { email, password });
}

export function me() {
  return request('GET', '/api/auth/me');
}

// --- Events ---
export function listEvents({ q = '', city = '', maxPriceCents, onlyAvailable = false, sort = 'date', limit, offset } = {}) {
  const params = new URLSearchParams();
  if (q && q.trim()) params.set('q', q.trim());
  if (city) params.set('city', city);
  if (Number.isFinite(maxPriceCents)) params.set('maxPriceCents', String(maxPriceCents));
  if (onlyAvailable) params.set('onlyAvailable', 'true');
  if (sort) params.set('sort', sort);
  if (Number.isInteger(limit)) params.set('limit', String(limit));
  if (Number.isInteger(offset)) params.set('offset', String(offset));
  const query = params.toString();
  return request('GET', query ? `/api/events?${query}` : '/api/events');
}

export function getEvent(id) {
  return request('GET', `/api/events/${encodeURIComponent(id)}`);
}

export function listMyEvents() {
  return request('GET', '/api/my/events');
}

export function createEvent(input) {
  return request('POST', '/api/events', input);
}

export function updateEvent(id, input) {
  return request('PATCH', `/api/events/${encodeURIComponent(id)}`, input);
}

export function addTier(eventId, input) {
  return request('POST', `/api/events/${encodeURIComponent(eventId)}/tiers`, input);
}

export function publishEvent(id) {
  return request('POST', `/api/events/${encodeURIComponent(id)}/publish`);
}

export function unpublishEvent(id) {
  return request('POST', `/api/events/${encodeURIComponent(id)}/unpublish`);
}

export function listEventBookings(eventId) {
  return request('GET', `/api/my/events/${encodeURIComponent(eventId)}/bookings`);
}

// --- Bookings ---
export function createBooking({ tierId, quantity }) {
  return request('POST', '/api/bookings', { tierId, quantity });
}

export function listMyBookings() {
  return request('GET', '/api/bookings');
}

export function getBooking(reference) {
  return request('GET', `/api/bookings/${encodeURIComponent(reference)}`);
}

export function pay(reference, paymentToken) {
  return request('POST', `/api/bookings/${encodeURIComponent(reference)}/pay`, { paymentToken });
}

export function cancelBooking(reference) {
  return request('POST', `/api/bookings/${encodeURIComponent(reference)}/cancel`);
}

// --- Waitlist ---
export function joinWaitlist(eventId, { tierId, quantity = 1 }) {
  return request('POST', `/api/events/${encodeURIComponent(eventId)}/waitlist`, { tierId, quantity });
}

export function acceptWaitlistOffer(id) {
  return request('POST', `/api/waitlist/${encodeURIComponent(id)}/accept`);
}

export function listMyWaitlist() {
  return request('GET', '/api/my/waitlist');
}

// --- Check-in ---
export function checkInTicket({ eventId, ticketToken }) {
  return request('POST', '/api/checkin', { eventId, ticketToken });
}

