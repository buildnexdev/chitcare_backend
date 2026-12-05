import { Router } from 'express';

const router = Router();

// Placeholder module router for collections
router.get('/health', (_request, response) => {
  response.json({ module: 'collections', status: 'ready' });
});

export default router;
