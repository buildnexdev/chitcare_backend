import { Router } from 'express';

const router = Router();

// Placeholder module router for notices
router.get('/health', (_request, response) => {
  response.json({ module: 'notices', status: 'ready' });
});

export default router;
