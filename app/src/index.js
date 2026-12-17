import { logError } from './errors.js';
import { createApp } from './server.js';
import { seedWorkspaceOnBoot } from './storage.js';

process.on('unhandledRejection', (reason) => {
  logError('Unhandled promise rejection', reason instanceof Error ? reason : new Error(String(reason)));
});

const { server, config, storage, deploy } = createApp();

// The studio seeds the starter site on boot, so a fresh deployment's site app (read-only; it never seeds)
// has pages to serve before anyone opens the studio. It also seeds on first use if every retry fails.
if (config.appRole === 'studio') {
  seedWorkspaceOnBoot(storage, {
    onError: (err, attempt) => logError(`Seeding the workspace on startup failed (attempt ${attempt})`, err)
  }).catch((err) => logError('Seeding the workspace on startup failed', err));
  deploy.sealStoredSecret().catch((err) => logError('Encrypting the stored webhook secret failed (it is tried again when it is next needed)', err));
}

server.listen(config.port, '0.0.0.0', () => {
  console.log(
    JSON.stringify({
      msg: 'Enterprise Vibes Clubhouse listening',
      role: config.appRole,
      port: config.port,
      shareMode: config.shareMode,
      siteOriginConfigured: Boolean(config.siteOrigin),
      storageMode: config.storageMode,
      watsonxEnabled: config.watsonxEnabled,
      appIdConfigured: Boolean(config.appIdOauthServerUrl && config.appIdClientId)
    })
  );
});
