// Gives `npm run dev` the same API as the real server (see kitchen.mjs)

import { fileURLToPath } from 'node:url';
import { createKitchen, kitchenOptions } from './kitchen.mjs';

export function kitchenServer() {
  return {
    name: 'recipe-runner-kitchen',
    apply: (_config, { command, mode }) => command === 'serve' && mode !== 'test',
    configureServer(server) {
      let kitchen = null;
      // Wait for a real dev server: tools that only load the config (tests,
      // scripts) must not start scanning for probes
      server.httpServer?.once('listening', () => {
        kitchen = createKitchen({
          ...kitchenOptions([]),
          port: server.httpServer.address().port,
          file: fileURLToPath(new URL('../data/probes.json', import.meta.url)),
        });
      });
      server.httpServer?.on('close', () => kitchen?.close());
      server.middlewares.use(async (req, res, next) => {
        if (!(await kitchen?.handle(req, res))) next();
      });
    },
  };
}
