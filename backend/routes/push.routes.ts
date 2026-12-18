import { Router } from 'express';
import { getVapidKey, subscribe, unsubscribe } from '../controllers/push.controller.js';
import { protect } from '../utility/requireAuth.js';

const router = Router();

router.get('/api/push/vapid-key', ...protect, getVapidKey);
router.post('/api/push/subscribe', ...protect, subscribe);
router.delete('/api/push/subscribe', ...protect, unsubscribe);

export default router;