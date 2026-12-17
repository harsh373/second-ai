import app from './app.js';
import { env } from './config/env.js';
import { pool } from './config/db.js';

async function start(): Promise<void> {
  await pool.query('SELECT 1');
  console.log('Database connected');

  app.listen(env.port, (error?: Error) => {
    if (error) {
      console.error('Server failed to start:', error.message);
      process.exit(1);
    }
    console.log(`API listening on http://localhost:${env.port}`);
  });
}

// On Vercel the platform runs the app itself. Only listen on your own machine.
if (process.env.VERCEL !== '1') {
  start().catch((err) => {
    console.error('Startup failed:', err);
    process.exit(1);
  });
}

export default app;