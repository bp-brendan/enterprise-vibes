import { assertSafeRuntimeMode, loadConfig } from './config.js';
import { createTeamConsoleServer } from './server.js';

const config = loadConfig();
assertSafeRuntimeMode(config, process.env);
const { server, store, repoSync } = createTeamConsoleServer(config);

store
  .ensureInitialized()
  .catch((err) => {
    console.error('Initial seed deferred (will retry on first request):', err?.message || err);
  })
  // Configuration as code: a linked repo is imported on every start, so a fresh deployment pointed at the
  // same repo comes up with the team's whole configuration.
  .then(() => repoSync.importNow({ actor: 'Teamspace start-up', reason: 'start' }))
  .then((result) => {
    if (result && result.connected !== false) {
      console.log(JSON.stringify({ level: 'info', msg: 'Repo sync on start', ok: result.ok, empty: Boolean(result.empty), commitSha: result.commitSha || null }));
    }
  })
  .catch((err) => {
    console.error('Repo sync on start failed:', err?.message || err);
  });

server.listen(config.port, '0.0.0.0', () => {
  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'Team Console listening',
      port: config.port,
      demoMode: config.demoMode,
      storageMode: config.storageMode
    })
  );
});
