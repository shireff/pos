import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { HardwareAdapter, ShellRuntime } from './hardware';

/**
 * What every screen may assume about the machine it is drawn on.
 *
 * Screens reach hardware and runtime facts through this context, never through
 * a shell-local import, so moving a screen into the shared package does not
 * move the shell's hardware wiring with it.
 */
export interface PlatformContextValue {
  runtime: ShellRuntime;
  hardware: HardwareAdapter;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

export interface PlatformProviderProps {
  value: PlatformContextValue;
  children: ReactNode;
}

export function PlatformProvider({ value, children }: PlatformProviderProps) {
  const memoized = useMemo(() => value, [value.runtime, value.hardware]);
  return <PlatformContext.Provider value={memoized}>{children}</PlatformContext.Provider>;
}

export function usePlatform(): PlatformContextValue {
  const value = useContext(PlatformContext);
  if (!value) {
    throw new Error('usePlatform must be used inside <PlatformProvider>');
  }
  return value;
}

export function useHardware(): HardwareAdapter {
  return usePlatform().hardware;
}
