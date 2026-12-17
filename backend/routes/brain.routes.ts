import { Router } from 'express';
import { getBrain, postFeedback } from '../controllers/brain.controller.js';
import { protect } from '../utility/requireAuth.js';

const router = Router();

router.get('/api/brain', ...protect, getBrain);
router.post('/api/brain/feedback', ...protect, postFeedback);

export default router;