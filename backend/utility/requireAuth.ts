import type { NextFunction, Request, Response } from 'express';
import { clerkMiddleware, getAuth } from '@clerk/express';
import { env } from '../config/env.js';

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

// The bypass exists for local development only. It can never run on Vercel or in production.
function devBypassAllowed(): boolean {
  if (process.env.VERCEL === '1' || process.env.NODE_ENV === 'production') return false;
  return env.nodeEnv === 'development' && Boolean(env.devBypassUserId);
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (devBypassAllowed() && !req.headers.authorization) {
    req.userId = env.devBypassUserId;
    next();
    return;
  }

  const { userId } = getAuth(req);

  if (!userId) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  req.userId = userId;
  next();
}

// Put `...protect` in front of every private route.
export const protect = [
  clerkMiddleware({
    publishableKey: env.clerkPublishableKey,
    secretKey: env.clerkSecretKey,
  }),
  requireAuth,
];