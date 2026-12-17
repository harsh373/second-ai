import { Router } from 'express';
import { getHealth } from '../controllers/health.controller.js';
import { getMe } from '../controllers/me.controller.js';
import { protect } from '../utility/requireAuth.js';

const router = Router();

router.get('/health', getHealth);
router.get('/api/me', ...protect, getMe);

export default router;