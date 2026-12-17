import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

// Clubhouse and Workplane check passkeys with the same code. Change one, then: cp app/src/webauthn.js team-console-app/src/
test('webauthn.js is byte-identical in app/ and team-console-app/', async () => {
  const read = (dir) => fs.readFile(new URL(`../../${dir}/src/webauthn.js`, import.meta.url));
  assert.ok((await read('app')).equals(await read('team-console-app')), 'copy the changed webauthn.js to the other app too');
});
