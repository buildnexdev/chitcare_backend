import { Router } from 'express';
import courtRoutes from './court.routes';
import advocateRoutes from './advocate.routes';
import suitCauseRoutes from './suitCause.routes';
import legalHandoverRoutes from './legalHandover.routes';
import suitFileRoutes from './suitFile.routes';

const router = Router();

router.use('/courts', courtRoutes);
router.use('/advocates', advocateRoutes);
router.use('/suit-causes', suitCauseRoutes);
router.use('/legal-handovers', legalHandoverRoutes);
router.use('/suit-files', suitFileRoutes);

export default router;