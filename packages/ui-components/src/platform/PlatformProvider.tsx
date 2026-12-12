import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { HardwareAdapter, ShellRuntime } from './hardware';
import type { PrintPort } from './printing';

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
  /** The shell's composed print service; screens choose documents, not transports. */
  print: PrintPort;
  /** Re-reads the signed-in user from the API; the session slice is shell-owned. */
  refreshSession: () => void;
  /** The company's ISO currency code, from the company profile the shell loaded. */
  currencyCode: string;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

export interface PlatformProviderProps {
  value: PlatformContextValue;
  children: ReactNode;
}

export function PlatformProvider({ value, children }: PlatformProviderProps) {
  const memoized = useMemo(() => value, [value.runtime, value.hardware, value.print, value.refreshSession]);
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
