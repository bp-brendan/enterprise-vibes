import { assertSafeRuntimeMode, loadConfig } from './config.js';
import { createTeamConsoleServer } from './server.js';

const config = loadConfig();
assertSafeRuntimeMode(config, process.env);

// The same image runs the self-destruct teardown job (Code Engine job, APP_ROLE=teardown): one pass, then exit.
if (config.appRole === 'teardown') {
  const [{ createIamClient }, { createProjectsService }, { runTeardown }] = await Promise.all([
    import('./iam.js'),
    import('./services/ibmProjects.js'),
    import('./teardown.js')
  ]);
  const iamClient = createIamClient(config, { productLabel: 'Workplane teardown' });
  try {
    await runTeardown({ config, projectsService: createProjectsService(config, { iamClient }) });
    process.exit(0);
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'Self-destruct teardown pass failed', error: String(err?.message || err).slice(0, 300), ...(err?.upstream ? { upstream: err.upstream } : {}) }));
    process.exit(1);
  }
}
const { server, store, repoSync } = createTeamConsoleServer(config);

store
  .ensureInitialized()
  .catch((err) => {
    console.error('Initial seed deferred (will retry on first request):', err?.message || err);
  })
  // Configuration as code: a linked repo is imported on every start, so a fresh deployment pointed at the
  // same repo comes up with the team's whole configuration.
  .then(() => repoSync.importNow({ actor: 'Workplane start-up', reason: 'start' }))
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
      msg: 'Workplane listening',
      port: config.port,
      demoMode: config.demoMode,
      storageMode: config.storageMode
    })
  );
});
