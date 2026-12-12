import { useEffect, useState } from 'react';
import type { CompanyProfile } from './PlatformProvider';
import { client, ApiEndpoints } from './index';

/**
 * Reads the company profile the screens follow, from the API that owns the
 * company document.
 *
 * The shell calls this once a session exists and hands the result to the
 * platform context; a later change reaches an open till the next time this
 * runs, so nobody has to restart the app to print the right currency.
 */
export function useCompanyProfile(enabled: boolean, reloadMs = 60_000): CompanyProfile | null {
  const [profile, setProfile] = useState<CompanyProfile | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;

    const load = async () => {
      try {
        const response = await client.get(ApiEndpoints.CompanyProfile);
        const data = response.data?.data ?? null;
        if (!stopped) setProfile(data as CompanyProfile | null);
      } catch {
        // Offline or not signed in yet: keep the last known profile, or none.
      }
    };

    void load();
    const timer = setInterval(() => void load(), reloadMs);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [enabled, reloadMs]);

  return profile;
}
