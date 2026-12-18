import * as webpush from 'web-push';
import { pool } from '../config/db.js';
import { env } from '../config/env.js';

export interface PushPayload {
  title: string;
  body: string;
  url: string;
}

let configured = false;

if (env.vapidPublicKey && env.vapidPrivateKey && env.vapidSubject) {
  try {
    webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);
    configured = true;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`push: VAPID keys are invalid, push is disabled: ${reason}`);
  }
}

export function getVapidPublicKey(): string | null {
  return configured ? (env.vapidPublicKey ?? null) : null;
}

interface SubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  if (!configured) {
    console.info('push: skipped, VAPID keys are not configured');
    return;
  }

  try {
    const { rows } = await pool.query<SubscriptionRow>(
      `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1`,
      [userId],
    );
    const body = JSON.stringify(payload);

    await Promise.all(
      rows.map(async (row) => {
        try {
          await webpush.sendNotification(
            { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
            body,
            { TTL: 3600 },
          );
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await pool.query(`DELETE FROM push_subscriptions WHERE id = $1`, [row.id]);
          } else {
            const reason = err instanceof Error ? err.message : String(err);
            console.warn(`push: send failed (${status ?? 'no status'}): ${reason}`);
          }
        }
      }),
    );
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`push: could not send: ${reason}`);
  }
}