import { useSharedSelector } from '../store/hooks';
import { setSessionToken } from './session-token';

/**
 * Keeps the API client's session in step with the person who is signed in.
 *
 * Every shell renders this once, near the top of its tree, so that neither shell
 * has to remember to wire a token by hand. A shell that forgot would sign a
 * person in and then send every request without their token; both shells did
 * exactly that, and it read as "the register is broken" rather than "the token
 * never reached the client".
 */
export function usePlatformSession(): void {
  const token = useSharedSelector((state) => state.auth?.token ?? null);

  // Written during render on purpose: the client reads it at request time, so it
  // must already be current when an effect in this same commit calls the API.
  // The call is idempotent and changes no React state, so it cannot loop.
  setSessionToken(token);
}
