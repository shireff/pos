import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import { LocaleProvider } from './packages/ui-components/src/i18n/index.tsx';
import { TaxExemptionPicker } from './packages/ui-components/src/catalog/TaxExemptionPicker.tsx';
import { EGYPT_EXEMPTIONS } from './packages/domain-tax/src/exemptions/index.ts';

const css = fs
  .readdirSync('./packages/ui-components/src/styles')
  .filter((f) => f.endsWith('.css'))
  .map((f) => fs.readFileSync(`./packages/ui-components/src/styles/${f}`, 'utf8'))
  .join('\n');

const body = renderToStaticMarkup(
  React.createElement(
    LocaleProvider,
    { locale: 'ar' },
    React.createElement(TaxExemptionPicker, {
      market: 'EG',
      entries: EGYPT_EXEMPTIONS,
      value: 'eg-exempt-19',
      enabled: true,
      onChange: () => {},
    }),
  ),
);

const html = `<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>${css}</style>
<style>body{background:#f6f7f9;margin:0;padding:24px;font-family:system-ui,'Segoe UI',Tahoma,sans-serif}</style>
</head><body><div style="max-width:760px;margin:0 auto">${body}</div></body></html>`;

fs.writeFileSync('/tmp/picker.html', html);
console.log('wrote', html.length);
