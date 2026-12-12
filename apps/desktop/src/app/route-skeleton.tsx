import type { ReactElement } from 'react';
import { useT } from '@packages/ui-components';

/**
 * Suspense fallback for lazily loaded routes.
 *
 * Styled from the design tokens in apps/desktop/src/styles/components.css
 * (`.route-skeleton`), with no inline styles, and announced to assistive
 * technology so a slow chunk does not look like a frozen screen.
 */
export function RouteSkeleton(): ReactElement {
  const t = useT();
  return (
    <div className="route-skeleton" role="status" aria-live="polite" aria-busy="true">
      <span className="route-skeleton__bar route-skeleton__bar--title" />
      <span className="route-skeleton__bar" />
      <span className="route-skeleton__bar route-skeleton__bar--short" />
      <span className="route-skeleton__label">{t('common.loading')}</span>
    </div>
  );
}
