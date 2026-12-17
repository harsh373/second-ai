import { Router } from 'express';
import { postThread } from '../controllers/thread.controller.js';
import { protect } from '../utility/requireAuth.js';

const router = Router();

router.post('/api/thread', ...protect, postThread);

export default router;