import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ZatcaSettingsPage } from './ZatcaSettingsPage';

/**
 * The screen renders before it has talked to anything.
 *
 * A settings screen that throws on first paint is the worst version of this
 * feature: the owner opens it to switch on invoicing and gets a blank page. This
 * renders the first frame with no branch known and no API reachable, and checks
 * that what it says is the truth about the switch.
 */
describe('ZatcaSettingsPage, first frame', () => {
  const html = renderToStaticMarkup(<ZatcaSettingsPage branchId="" />);

  it('renders rather than throwing when it knows nothing yet', () => {
    expect(html).toContain('E-invoicing (ZATCA)');
  });

  it('asks which branch it is, because the integration is per branch', () => {
    expect(html).toContain('Which branch is this?');
  });

  it('offers no control that could enable the integration', () => {
    expect(html).not.toContain('Enable e-invoicing');
    expect(html).not.toContain('type="checkbox"');
  });
});
