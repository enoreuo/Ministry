const test = require('node:test');
const assert = require('node:assert/strict');
const { createLoginGuard } = require('./login-guard');

test('locks after five failures and unlocks after fifteen minutes', () => {
  let timestamp = 0;
  const guard = createLoginGuard({ now: () => timestamp });
  const loginKey = guard.key('127.0.0.1', 'Alice');
  for (let attempt = 0; attempt < 4; attempt++) {
    guard.recordFailure(loginKey);
    assert.equal(guard.lockedMinutes(loginKey), 0);
  }
  guard.recordFailure(loginKey);
  assert.equal(guard.lockedMinutes(loginKey), 15);
  timestamp += 14 * 60 * 1000 + 1;
  assert.equal(guard.lockedMinutes(loginKey), 1);
  timestamp += 60 * 1000;
  assert.equal(guard.lockedMinutes(loginKey), 0);
});

test('reset clears failures and different keys do not affect one another', () => {
  const guard = createLoginGuard();
  const first = guard.key('127.0.0.1', 'Alice');
  const second = guard.key('127.0.0.1', 'Bob');
  for (let attempt = 0; attempt < 5; attempt++) guard.recordFailure(first);
  assert.equal(guard.lockedMinutes(first), 15);
  assert.equal(guard.lockedMinutes(second), 0);
  guard.reset(first);
  assert.equal(guard.lockedMinutes(first), 0);
  assert.equal(guard.key('127.0.0.1', 'ALICE'), first);
});
