/**
 * POST /api/v1/stock/adjustments — the path API.md §4.4 documents.
 *
 * The manual adjustment was implemented as POST /api/v1/stock, which API.md does
 * not name, while both shells posted to /stock/adjustments, so every manual
 * adjustment from the UI got a 404. Serving the documented path from the same
 * handler keeps one implementation and one contract.
 */
export { POST } from '../route';
