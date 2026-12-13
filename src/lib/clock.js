// Injectable clock so services and background jobs never call Date.now() directly,
// and tests can control time deterministically without real-time sleeps.

export function createClock({ now = () => new Date() } = {}) {
  return {
    now: () => {
      const value = now();
      return value instanceof Date ? new Date(value.getTime()) : new Date(value);
    },
    nowMs: () => {
      const value = now();
      return value instanceof Date ? value.getTime() : new Date(value).getTime();
    },
    toISOString: () => {
      const value = now();
      return (value instanceof Date ? value : new Date(value)).toISOString();
    },
  };
}

export function createTestClock(initial = '2026-06-01T12:00:00.000Z') {
  let currentMs = initial instanceof Date ? initial.getTime() : Date.parse(initial);
  if (!Number.isFinite(currentMs)) {
    throw new RangeError(`Invalid initial clock time: ${initial}`);
  }

  return {
    now: () => new Date(currentMs),
    nowMs: () => currentMs,
    toISOString: () => new Date(currentMs).toISOString(),
    advance: (ms) => {
      if (!Number.isFinite(ms) || ms < 0) {
        throw new RangeError('advance(ms) requires a non-negative finite number');
      }
      currentMs += ms;
      return new Date(currentMs);
    },
    set: (isoOrDate) => {
      const nextMs = isoOrDate instanceof Date ? isoOrDate.getTime() : Date.parse(isoOrDate);
      if (!Number.isFinite(nextMs)) {
        throw new RangeError(`Invalid clock time: ${isoOrDate}`);
      }
      currentMs = nextMs;
      return new Date(currentMs);
    },
  };
}
