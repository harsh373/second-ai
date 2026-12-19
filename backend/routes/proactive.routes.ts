import express, { Router } from 'express';
import {
  deleteJob,
  executeWebhook,
  listJobs,
  runJobNow,
  runSleepNow,
} from '../controllers/proactive.controller.js';
import { protect } from '../utility/requireAuth.js';

// Mounted BEFORE express.json() in app.ts so the body stays the raw signed text.
export const proactiveWebhookRouter = Router();
proactiveWebhookRouter.post(
  '/api/proactive/execute',
  express.text({ type: '*/*', limit: '100kb' }),
  executeWebhook,
);

// Mounted after express.json() like every other private route.
const router = Router();

router.get('/api/proactive/jobs', ...protect, listJobs);
router.delete('/api/proactive/jobs/:id', ...protect, deleteJob);
router.post('/api/proactive/jobs/:id/run', ...protect, runJobNow);
router.post('/api/proactive/sleep/run', ...protect, runSleepNow);

export default router;