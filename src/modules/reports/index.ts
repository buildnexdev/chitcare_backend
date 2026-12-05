import { Router } from 'express';

const router = Router();

// Placeholder module router for reports
router.get('/health', (_request, response) => {
  response.json({ module: 'reports', status: 'ready' });
});

export default router;
