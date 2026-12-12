import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { RecommendationsPanel } from './RecommendationsPanel';
import { LocaleProvider } from '../i18n';
import type { InsightCardProps } from './InsightCard';

const render = (el: React.ReactElement) =>
  renderToString(React.createElement(LocaleProvider, { locale: 'en' }, el));

const renderArabic = (el: React.ReactElement) =>
  renderToString(React.createElement(LocaleProvider, { locale: 'ar' }, el));

const insight = (id: string, type = 'dead_product'): InsightCardProps => ({
  id,
  type,
  headline: 'Stop restocking this product',
  narrative: 'No sales in 90 days',
  source: 'local',
  generatedAt: '2026-01-01T00:00:00.000Z',
});

describe('RecommendationsPanel', () => {
  it('renders one card per recommendation', () => {
    const html = render(
      React.createElement(RecommendationsPanel, {
        insights: [insight('rec-1'), insight('rec-2', 'price_change')],
        onAccept: async () => undefined,
      }),
    );

    expect(html).toContain('data-testid="insight-card-rec-1"');
    expect(html).toContain('data-testid="insight-card-rec-2"');
    expect(html).toContain('data-testid="recommendations-panel"');
  });

  it('shows a spinner instead of cards while loading', () => {
    const html = render(
      React.createElement(RecommendationsPanel, {
        insights: [insight('rec-1')],
        onAccept: async () => undefined,
        loading: true,
      }),
    );

    expect(html).toContain('data-testid="recommendations-loading"');
    expect(html).not.toContain('data-testid="insight-card-rec-1"');
  });

  it('renders the empty state when there is nothing to show', () => {
    const html = render(
      React.createElement(RecommendationsPanel, {
        insights: [],
        onAccept: async () => undefined,
      }),
    );

    expect(html).toContain('data-testid="recommendations-empty"');
    // ai.insights.empty is now defined in both dictionaries, so English mode
    // renders the copy rather than falling back to the raw key.
    expect(html).toContain('No recommendations yet.');
    expect(html).not.toContain('ai.insights.empty');
  });

  it('renders the Arabic copy in Arabic mode, not the key or the English string', () => {
    const html = renderArabic(
      React.createElement(RecommendationsPanel, {
        insights: [],
        onAccept: async () => undefined,
      }),
    );

    expect(html).toContain('data-testid="recommendations-empty"');
    expect(html).toContain('لا توجد توصيات حالياً.');
    expect(html).not.toContain('No recommendations yet.');
  });

  it('offers accept, reject and modify on every card', () => {
    const html = render(
      React.createElement(RecommendationsPanel, {
        insights: [insight('rec-1')],
        onAccept: async () => undefined,
      }),
    );

    expect(html).toContain('insight-card__actions');
    expect(html).toContain('btn-success');
    expect(html).toContain('btn-danger');
    expect(html).toContain('btn-secondary');
  });
});
