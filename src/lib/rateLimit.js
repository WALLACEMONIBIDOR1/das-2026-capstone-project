// In-memory per-IP rate limiter protecting sensitive endpoints (auth, check-in, bookings).

export function createRateLimiter({ windowMs = 60 * 1000, maxRequests = 120 } = {}) {
  const hits = new Map(); // ip -> { count, resetTime }

  return function checkRateLimit(request) {
    const forwarded = request.headers['x-forwarded-for'];
    const ip = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : (request.socket?.remoteAddress || '127.0.0.1');
    const now = Date.now();
    let record = hits.get(ip);

    if (!record || now > record.resetTime) {
      record = { count: 1, resetTime: now + windowMs };
      hits.set(ip, record);
      return { allowed: true };
    }

    record.count++;
    if (record.count > maxRequests) {
      const retryAfterSeconds = Math.ceil((record.resetTime - now) / 1000);
      return { allowed: false, retryAfter: Math.max(1, retryAfterSeconds) };
    }

    return { allowed: true };
  };
}
