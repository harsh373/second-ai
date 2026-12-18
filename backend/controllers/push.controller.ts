import type { Request, Response } from 'express';
import { z } from 'zod';
import { pool } from '../config/db.js';
import { getVapidPublicKey } from '../utility/pushService.js';

const subscribeSchema = z.object({
  endpoint: z.url().max(2048),
  keys: z.object({
    p256dh: z.string().min(1).max(512),
    auth: z.string().min(1).max(512),
  }),
});

const unsubscribeSchema = z.object({
  endpoint: z.url().max(2048),
});

export function getVapidKey(_req: Request, res: Response): void {
  res.json({ publicKey: getVapidPublicKey() });
}

export async function subscribe(req: Request, res: Response): Promise<void> {
  const body = subscribeSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: z.prettifyError(body.error) });
    return;
  }

  const { endpoint, keys } = body.data;
  await pool.query(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, endpoint)
     DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
    [req.userId!, endpoint, keys.p256dh, keys.auth],
  );
  res.json({ subscribed: true });
}

export async function unsubscribe(req: Request, res: Response): Promise<void> {
  const body = unsubscribeSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: z.prettifyError(body.error) });
    return;
  }

  await pool.query(`DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2`, [
    req.userId!,
    body.data.endpoint,
  ]);
  res.json({ subscribed: false });
}