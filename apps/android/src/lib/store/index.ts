import { configureStore } from '@reduxjs/toolkit';
import authReducer from './authSlice';
import catalogReducer from '@packages/ui-components/store/catalogSlice';
import systemReducer from '@packages/ui-components/store/systemSlice';
import { salesReducer, settingsReducer, usersReducer } from '@packages/ui-components';
import inventoryReducer from './inventorySlice';
import customersReducer from './customersSlice';
import purchasingReducer from './purchasingSlice';
import { suppliersReducer } from '@packages/ui-components';
import promotionsReducer from './promotionsSlice';
import taxRulesReducer from './taxRulesSlice';
import priceChangesReducer from './priceChangesSlice';
import { reportsReducer } from '@packages/ui-components';
import licenseReducer from './licenseSlice';
import { syncReducer } from '@packages/ui-components';

export const store = configureStore({
  reducer: {
    auth: authReducer,
    catalog: catalogReducer,
    system: systemReducer,
    sales: salesReducer,
    inventory: inventoryReducer,
    customers: customersReducer,
    purchasing: purchasingReducer,
    suppliers: suppliersReducer,
    promotions: promotionsReducer,
    taxRules: taxRulesReducer,
    priceChanges: priceChangesReducer,
    reports: reportsReducer,
    license: licenseReducer,
    settings: settingsReducer,
    users: usersReducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
