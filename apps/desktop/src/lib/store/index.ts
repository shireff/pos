import { configureStore } from '@reduxjs/toolkit';
import authReducer from './authSlice';
import catalogReducer from '@packages/ui-components/store/catalogSlice';
import systemReducer from '@packages/ui-components/store/systemSlice';
import { salesReducer } from '@packages/ui-components';
import inventoryReducer from './inventorySlice';
import purchasingReducer from './purchasingSlice';
import customersReducer from './customersSlice';
import suppliersReducer from './suppliersSlice';
import reportsReducer from './reportsSlice';
import aiReducer from './aiSlice';
import syncReducer from './syncSlice';
import promotionsReducer from './promotionsSlice';
import taxRulesReducer from './taxRulesSlice';
import priceChangesReducer from './priceChangesSlice';
import licenseReducer from './licenseSlice';
import settingsReducer from './settingsSlice';
import usersReducer from './usersSlice';

export const store = configureStore({
  reducer: {
    auth: authReducer,
    catalog: catalogReducer,
    system: systemReducer,
    sales: salesReducer,
    inventory: inventoryReducer,
    purchasing: purchasingReducer,
    customers: customersReducer,
    suppliers: suppliersReducer,
    reports: reportsReducer,
    ai: aiReducer,
    sync: syncReducer,
    promotions: promotionsReducer,
    taxRules: taxRulesReducer,
    priceChanges: priceChangesReducer,
    license: licenseReducer,
    settings: settingsReducer,
    users: usersReducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
