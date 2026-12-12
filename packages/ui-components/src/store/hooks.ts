import { useDispatch, useSelector, type TypedUseSelectorHook } from 'react-redux';
import type { ThunkDispatch, UnknownAction } from '@reduxjs/toolkit';

/** The part of the store a shared screen may read. */
export interface SharedRootState {
  sales: ReturnType<typeof import('./salesSlice').default>;
  catalog: ReturnType<typeof import('./catalogSlice').default>;
  system: ReturnType<typeof import('./systemSlice').default>;
  reports: ReturnType<typeof import('./reportsSlice').default>;
  sync: ReturnType<typeof import('./syncSlice').default>;
  users: ReturnType<typeof import('./usersSlice').default>;
  settings: ReturnType<typeof import('./settingsSlice').default>;
  suppliers: ReturnType<typeof import('./suppliersSlice').default>;
  /**
   * The session slice stays shell-owned because it reads the platform's secure
   * storage. A shared screen may read the company id and nothing else.
   */
  auth: {
    user?: { id?: string; companyId?: string; branchRoles?: string[] } | null;
    branchRoles: string[];
    /**
     * The access token for this run. The client sends it from the shared
     * in-memory holder, and this is the value that holder is kept in step with.
     */
    token?: string | null;
  };
}

export type SharedDispatch = ThunkDispatch<SharedRootState, unknown, UnknownAction>;

export const useSharedSelector: TypedUseSelectorHook<SharedRootState> = useSelector;
export const useSharedDispatch = (): SharedDispatch => useDispatch<SharedDispatch>();
