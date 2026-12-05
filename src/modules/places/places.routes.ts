import { Router } from 'express';
import countryRoutes from './country.routes';
import stateRoutes from './state.routes';
import districtRoutes from './district.routes';
import cityRoutes from './city.routes';
import placeRouteRoutes from './placeRoute.routes';
import placeAreaRoutes from './placeArea.routes';

const router = Router();

router.use('/countries', countryRoutes);
router.use('/states', stateRoutes);
router.use('/districts', districtRoutes);
router.use('/cities', cityRoutes);
router.use('/routes', placeRouteRoutes);
router.use('/areas', placeAreaRoutes);

export default router;