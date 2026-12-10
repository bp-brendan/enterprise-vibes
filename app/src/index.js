import { createApp } from './server.js';

const { server, config } = createApp();

server.listen(config.port, '0.0.0.0', () => {
  console.log(
    JSON.stringify({
      msg: 'Enterprise Vibes Studio listening',
      port: config.port,
      storageMode: config.storageMode,
      watsonxEnabled: config.watsonxEnabled,
      appIdConfigured: Boolean(config.appIdOauthServerUrl && config.appIdClientId)
    })
  );
});
