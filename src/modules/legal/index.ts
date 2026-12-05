import { Router } from 'express';

const router = Router();

// Placeholder module router for legal
router.get('/health', (_request, response) => {
  response.json({ module: 'legal', status: 'ready' });
});

export default router;
