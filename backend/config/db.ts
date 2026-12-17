import pg from 'pg';
import { env } from './env.js';

export const pool = new pg.Pool({
  connectionString: env.databaseUrl,
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

// Neon closes idle connections; without this listener that can crash the process.
pool.on('error', (err) => {
  console.error('Idle Postgres client error:', err.message);
});