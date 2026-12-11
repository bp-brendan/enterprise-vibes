import { assertSafeRuntimeMode, loadConfig } from './config.js';
import { createTeamConsoleServer } from './server.js';

const config = loadConfig();
assertSafeRuntimeMode(config, process.env);
const { server, store } = createTeamConsoleServer(config);

store.ensureInitialized().catch((err) => {
  console.error('Initial seed deferred (will retry on first request):', err?.message || err);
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
