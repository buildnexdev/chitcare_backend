import { Router } from 'express';

const router = Router();

// Placeholder module router for finance
router.get('/health', (_request, response) => {
  response.json({ module: 'finance', status: 'ready' });
});

export default router;
