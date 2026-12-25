import { pathToFileURL } from 'node:url';
import express from 'express';
import morgan from 'morgan';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { chatRouter } from './routes/chat.routes.js';
import { messageRouter } from './routes/message.routes.js';

export const app = express();

if (env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
}

app.use(express.json({ limit: '16kb' }));

app.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.status(200).json({ status: 'ok' });
});

app.use(chatRouter);
app.use(messageRouter);

app.use(notFoundHandler);
app.use(errorHandler);

// Start listening only when run directly, not when imported by tests.
const isDirectRun =
  process.argv[1] !== undefined &&
  pathToFileURL(process.argv[1]).href === import.meta.url;

if (isDirectRun) {
  const server = app.listen(env.PORT, () => {
    console.log(`Server listening on http://127.0.0.1:${env.PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down.`);
    const forceExitTimer = setTimeout(() => {
      console.error('Forced shutdown after timeout.');
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    server.close(async () => {
      await pool.end();
      clearTimeout(forceExitTimer);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
