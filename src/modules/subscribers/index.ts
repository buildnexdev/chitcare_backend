import { Router } from 'express';

const router = Router();

// Placeholder module router for subscribers
router.get('/health', (_request, response) => {
  response.json({ module: 'subscribers', status: 'ready' });
});

export default router;
