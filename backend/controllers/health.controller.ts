import type { Request, Response } from 'express';
import { pool } from '../config/db.js';

export async function getHealth(_req: Request, res: Response): Promise<void> {
  try {
    const result = await pool.query<{ pgvector: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS pgvector`,
    );
    const pgvector = result.rows[0]?.pgvector === true;
    res.status(pgvector ? 200 : 503).json({ ok: pgvector, db: 'connected', pgvector });
  } catch (err) {
    console.error('Health check failed:', err);
    res.status(503).json({ ok: false, db: 'disconnected', pgvector: false });
  }
}