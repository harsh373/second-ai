import { Router } from 'express';
import { getThreadHistory, postThread } from '../controllers/thread.controller.js';
import { protect } from '../utility/requireAuth.js';

const router = Router();

router.post('/api/thread', ...protect, postThread);
router.get('/api/thread/history', ...protect, getThreadHistory);

export default router;