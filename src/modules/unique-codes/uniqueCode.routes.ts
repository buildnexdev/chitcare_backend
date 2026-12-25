/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 23/12/2026
 * @description Preview the next unique entry code.
 */
import { Router } from 'express';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { sendSuccess } from '../../shared/apiResponse';
import { peekNextUniqueCode, readStoredUniqueCode } from '../../shared/uniqueCode';
import { AppError } from '../../shared/AppError';

const router = Router();
router.use(requireAuthentication);

router.get(
  '/next',
  asyncHandler(async (request, response) => {
    const entity = typeof request.query.entity === 'string' ? request.query.entity.trim() : '';
    const next = await peekNextUniqueCode(entity);
    sendSuccess(response, next);
  })
);

router.get(
  '/record',
  asyncHandler(async (request, response) => {
    const entity = typeof request.query.entity === 'string' ? request.query.entity.trim() : '';
    const id = Number(request.query.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid unique code record.');
    const stored = await readStoredUniqueCode(entity, id);
    sendSuccess(response, stored);
  })
);

export default router;
