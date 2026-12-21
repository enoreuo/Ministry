function createLoginGuard({ maxFailures = 5, lockMinutes = 15, now = Date.now } = {}) {
  const failures = new Map();
  const lockDuration = lockMinutes * 60 * 1000;

  function key(ip, username) {
    return `${ip}|${String(username).toLowerCase()}`;
  }

  function lockedMinutes(loginKey) {
    const entry = failures.get(loginKey);
    if (!entry || !entry.lockedUntil) return 0;
    const remaining = entry.lockedUntil - now();
    return remaining > 0 ? Math.ceil(remaining / 60000) : 0;
  }

  function recordFailure(loginKey) {
    const timestamp = now();
    let entry = failures.get(loginKey);
    if (!entry || (entry.lockedUntil && entry.lockedUntil <= timestamp)) {
      entry = { count: 0, lockedUntil: 0, lastFailure: timestamp };
    }
    entry.count += 1;
    entry.lastFailure = timestamp;
    if (entry.count >= maxFailures) entry.lockedUntil = timestamp + lockDuration;
    failures.set(loginKey, entry);
  }

  function reset(loginKey) {
    failures.delete(loginKey);
  }

  function cleanup() {
    const timestamp = now();
    for (const [loginKey, entry] of failures) {
      if ((entry.lockedUntil && entry.lockedUntil <= timestamp) ||
          timestamp - entry.lastFailure >= lockDuration) {
        failures.delete(loginKey);
      }
    }
  }

  return { key, lockedMinutes, recordFailure, reset, cleanup };
}

module.exports = { createLoginGuard };
