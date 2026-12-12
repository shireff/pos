/**
 * GET /api/v1/reports/profit-loss — the path API.md §4.6 documents.
 *
 * The report was implemented at /reports/pnl, which API.md never names, while
 * both shells asked for /reports/profit-loss, so the screen that shows the
 * profit-and-loss report got a 404. Serving the documented path from the same
 * handler keeps one implementation and one contract.
 */
export { GET } from '../pnl/route';
