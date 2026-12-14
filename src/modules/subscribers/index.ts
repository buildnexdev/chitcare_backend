/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the subscribers.
 */
import { Router } from 'express';

const router = Router();

// Placeholder module router for subscribers
router.get('/health', (_request, response) => {
  response.json({ module: 'subscribers', status: 'ready' });
});

export default router;
