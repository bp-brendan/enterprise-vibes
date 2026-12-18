import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

// Clubhouse and Workplane check passkeys and sessions with the same code. Change one in app/src, then:
//   cp app/src/{webauthn,sessionGuard,request,seen-list,signInLimits}.js team-console-app/src/
for (const file of ['webauthn.js', 'sessionGuard.js', 'request.js', 'seen-list.js', 'signInLimits.js']) {
  test(`${file} is byte-identical in app/ and team-console-app/`, async () => {
    const read = (dir) => fs.readFile(new URL(`../../${dir}/src/${file}`, import.meta.url));
    assert.ok((await read('app')).equals(await read('team-console-app')), `copy the changed ${file} to the other app too`);
  });
}
