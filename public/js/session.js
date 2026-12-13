// Session persistence in localStorage + /api/auth/me verification.

const TOKEN_KEY = 'ticketing.token';
const USER_KEY = 'ticketing.user';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function getUser() {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    localStorage.removeItem(USER_KEY);
    return null;
  }
}

export function setSession({ token, user }) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export async function fetchMe() {
  const token = getToken();
  if (!token) {
    clearSession();
    return null;
  }
  try {
    const response = await fetch('/api/auth/me', {
      headers: { authorization: `Bearer ${token}` },
    });
    if (response.status === 401) {
      clearSession();
      return null;
    }
    if (!response.ok) return getUser();
    const user = await response.json();
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    return user;
  } catch {
    return getUser();
  }
}

export async function requireRole(...roles) {
  const user = await fetchMe();
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    location.replace(`/login?next=${next}`);
    return null;
  }
  if (!roles.includes(user.role)) {
    location.replace('/');
    return null;
  }
  return user;
}
