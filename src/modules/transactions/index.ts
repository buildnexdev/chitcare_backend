import { Router } from 'express';

const router = Router();

// Placeholder module router for transactions
router.get('/health', (_request, response) => {
  response.json({ module: 'transactions', status: 'ready' });
});

export default router;
