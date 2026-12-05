import { Router } from 'express';

const router = Router();

// Placeholder module router for auctions
router.get('/health', (_request, response) => {
  response.json({ module: 'auctions', status: 'ready' });
});

export default router;
