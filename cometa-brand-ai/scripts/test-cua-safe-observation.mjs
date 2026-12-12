import assert from 'node:assert/strict';
import { observeSensitiveAX } from './cua-safe-observation.mjs';

// Synthetic strings simulate unanticipated secret-bearing AX names and URLs.
const opaque = 'synthetic-private-value';
const ax = [
  '   17 botón Cancel',
  '   18 botón Delete secret',
  `   19 botón ${opaque}`,
  `   20 botón Verify Code ${opaque}`,
  `   21 texto https://example.invalid/access?key=${opaque}`,
  `   22 botón Remove Bypass, Value: ${opaque}`,
  '   23 texto No custom secrets created',
].join('\n');
const observed = observeSensitiveAX(ax);
assert.equal(observed.buttons.cancel, 17);
assert.equal(observed.buttons.deleteSecret, 18);
assert.equal(observed.buttons.verifyCode, null);
assert.equal(observed.buttons.removeBypass, null);
assert.equal(observed.flags.noCustomSecrets, true);
assert.equal(JSON.stringify(observed).includes(opaque), false);
assert.equal(JSON.stringify(observed).includes('example.invalid'), false);
assert.equal(observeSensitiveAX('1 botón Cancel\n2 botón Cancel').buttons.cancel, null);
assert.equal(observeSensitiveAX('1 botón Cancel\n2 botón Cancel\n3 botón Cancel').buttons.cancel, null);
assert.equal(observeSensitiveAX(null).buttons.cancel, null);
assert.equal(observeSensitiveAX('1 botón (disabled) Cancel').buttons.cancel, null);
console.log('Sensitive AX observation: PASS');
