import * as api from '../api.js';
import { setSession } from '../session.js';

const loginForm = document.querySelector('#login-form');
const loginStatus = document.querySelector('#login-status');
const loginError = document.querySelector('#login-error');

const signupForm = document.querySelector('#signup-form');
const signupStatus = document.querySelector('#signup-status');
const signupError = document.querySelector('#signup-error');

function nextDestination(user) {
  const next = new URLSearchParams(location.search).get('next');
  if (next && next.startsWith('/') && !next.startsWith('//')) return next;
  if (user.role === 'organizer') return '/organizer';
  if (user.role === 'attendee') return '/tickets';
  return '/';
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginError.textContent = '';
  loginStatus.textContent = 'Logging in…';
  const button = loginForm.querySelector('button[type="submit"]');
  button.disabled = true;

  const data = new FormData(loginForm);
  try {
    const result = await api.login({
      email: String(data.get('email') ?? ''),
      password: String(data.get('password') ?? ''),
    });
    setSession(result);
    location.href = nextDestination(result.user);
  } catch (error) {
    loginStatus.textContent = '';
    loginError.textContent = error.message;
    button.disabled = false;
  }
});

signupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  signupError.textContent = '';
  signupStatus.textContent = 'Creating account…';
  const button = signupForm.querySelector('button[type="submit"]');
  button.disabled = true;

  const data = new FormData(signupForm);
  try {
    const result = await api.signup({
      name: String(data.get('name') ?? ''),
      email: String(data.get('email') ?? ''),
      password: String(data.get('password') ?? ''),
      role: String(data.get('role') ?? 'attendee'),
    });
    setSession(result);
    location.href = nextDestination(result.user);
  } catch (error) {
    signupStatus.textContent = '';
    signupError.textContent = error.message;
    button.disabled = false;
  }
});
