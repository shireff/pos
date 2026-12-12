import * as fs from 'fs';
import { readDesktopConfig, type DesktopConfig } from './config';
import { layoutFor, resolveDataRoot, type DataLayout } from './paths';

export type DataRootProblem =
  | 'missing'
  | 'not-a-directory'
  | 'not-provisioned'
  | 'database-missing'
  | 'unwritable';

/**
 * Raised when the app must not start.
 *
 * The shop's data lives in one place. If that place is gone, the app says so and
 * stops; it never quietly creates an empty database somewhere else, because a
 * till that shows zero sales and no products looks like a working shop that lost
 * a year of takings.
 */
export class DataRootUnavailableError extends Error {
  public readonly code = 'DATA_ROOT_UNAVAILABLE';

  public constructor(
    public readonly dataRoot: string,
    public readonly problem: DataRootProblem,
    public readonly detail: string,
  ) {
    super(`Smart Retail OS cannot start: ${detail}`);
    this.name = 'DataRootUnavailableError';
  }

  /** The message shown to the person at the till. */
  public get userMessage(): string {
    const action =
      this.problem === 'missing'
        ? 'Reconnect the drive or restore the folder from a backup, then start the app again.'
        : this.problem === 'database-missing'
          ? 'The database files are not in the data folder. Restore them from a backup before starting the app.'
          : this.problem === 'not-provisioned'
            ? 'This copy has never been installed on this machine. Run the installer again.'
            : 'Fix the folder permissions, or move the data folder back, then start the app again.';
    return [
      `Smart Retail OS cannot start.`,
      ``,
      `${this.detail}`,
      ``,
      action,
      ``,
      `The app will not create a second, empty database.`,
      `Data folder: ${this.dataRoot}`,
    ].join('\n');
  }
}

export interface StartupCheck {
  readonly layout: DataLayout;
  readonly config: DesktopConfig;
}

/** Verifies the install is intact. Never creates or repairs anything. */
export function assertDataRootReady(root: string = resolveDataRoot()): StartupCheck {
  const layout = layoutFor(root);

  if (!fs.existsSync(layout.root)) {
    throw new DataRootUnavailableError(
      layout.root,
      'missing',
      `The data folder ${layout.root} does not exist.`,
    );
  }
  if (!fs.statSync(layout.root).isDirectory()) {
    throw new DataRootUnavailableError(
      layout.root,
      'not-a-directory',
      `${layout.root} is not a folder.`,
    );
  }

  const config = readDesktopConfig(layout);
  if (!config || !fs.existsSync(layout.stateFile)) {
    throw new DataRootUnavailableError(
      layout.root,
      'not-provisioned',
      `The data folder ${layout.root} exists but the database has not been provisioned.`,
    );
  }

  if (!fs.existsSync(layout.dataDir)) {
    throw new DataRootUnavailableError(
      layout.root,
      'database-missing',
      `The database folder ${layout.dataDir} is missing.`,
    );
  }
  const databaseFiles = fs.readdirSync(layout.dataDir);
  if (databaseFiles.length === 0) {
    throw new DataRootUnavailableError(
      layout.root,
      'database-missing',
      `The database folder ${layout.dataDir} is empty.`,
    );
  }

  try {
    fs.accessSync(layout.dataDir, fs.constants.W_OK | fs.constants.R_OK);
  } catch {
    throw new DataRootUnavailableError(
      layout.root,
      'unwritable',
      `The database folder ${layout.dataDir} is not writable by this user.`,
    );
  }

  return { layout, config };
}
