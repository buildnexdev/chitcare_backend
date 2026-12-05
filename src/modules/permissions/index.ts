import { Router } from 'express';

const router = Router();

// Placeholder module router for permissions
router.get('/health', (_request, response) => {
  response.json({ module: 'permissions', status: 'ready' });
});

export default router;
