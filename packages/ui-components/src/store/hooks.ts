import { useDispatch, useSelector, type TypedUseSelectorHook } from 'react-redux';
import type { ThunkDispatch, UnknownAction } from '@reduxjs/toolkit';

/** The part of the store a shared screen may read. */
export interface SharedRootState {
  sales: ReturnType<typeof import('./salesSlice').default>;
}

export type SharedDispatch = ThunkDispatch<SharedRootState, unknown, UnknownAction>;

export const useSharedSelector: TypedUseSelectorHook<SharedRootState> = useSelector;
export const useSharedDispatch = (): SharedDispatch => useDispatch<SharedDispatch>();
