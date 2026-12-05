import { Router } from 'express';

const router = Router();

// Placeholder module router for users
router.get('/health', (_request, response) => {
  response.json({ module: 'users', status: 'ready' });
});

export default router;
