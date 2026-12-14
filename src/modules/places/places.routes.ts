/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the places routes.
 */
import { Router } from 'express';
import countryRoutes from './country.routes';
import stateRoutes from './state.routes';
import districtRoutes from './district.routes';
import cityRoutes from './city.routes';
import placeRouteRoutes from './placeRoute.routes';
import placeAreaRoutes from './placeArea.routes';
import placeBankRoutes from './placeBank.routes';

const router = Router();

router.use('/countries', countryRoutes);
router.use('/states', stateRoutes);
router.use('/districts', districtRoutes);
router.use('/cities', cityRoutes);
router.use('/routes', placeRouteRoutes);
router.use('/areas', placeAreaRoutes);
router.use('/banks', placeBankRoutes);

export default router;