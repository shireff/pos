/**
 * The one database name a Smart Retail OS installation uses.
 *
 * The codebase used to carry three: 'smart_retail_os' in the backend and both
 * desktop bootstraps, 'pos' in the connection default and the login verifier,
 * and 'smart-retail-dev' in the migration and seed CLIs. Two of them on one
 * machine means the app migrates one database and reads another, which looks
 * exactly like a shop whose products and sales vanished.
 *
 * The backend, the reports and the desktop already agree on 'smart_retail_os',
 * so that is the authoritative name. Everything else reads it from here.
 */
export const DEFAULT_DATABASE_NAME = 'smart_retail_os';
