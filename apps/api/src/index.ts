import { parseEnv } from './config/env.js';
import { buildServer } from './server.js';

async function main(): Promise<void> {
  const env = parseEnv(process.env);
  const { app } = await buildServer({ env });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info({ signal }, 'Shutting down QFlow API gracefully');
    try {
      await app.close();
      process.exit(0);
    } catch (error) {
      app.log.error({ err: error }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: env.HOST, port: env.PORT });
}

main().catch((error) => {
  console.error('Failed to boot QFlow API:', error);
  process.exit(1);
});
