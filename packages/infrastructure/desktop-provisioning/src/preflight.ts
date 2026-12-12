import * as fs from 'fs';
import * as path from 'path';
import { ProvisioningError } from './errors';
import { assertDataRootPath, formatBytes } from './paths';

export type PreflightCheckId = 'path' | 'not-a-file' | 'writable' | 'free-space';

export interface PreflightCheck {
  readonly id: PreflightCheckId;
  readonly ok: boolean;
  readonly detail: string;
}

export interface PreflightResult {
  readonly ok: boolean;
  readonly root: string;
  readonly requiredBytes: number;
  readonly availableBytes: number;
  readonly checks: PreflightCheck[];
  /** The message an installer shows verbatim when ok is false. */
  readonly message: string;
}

export interface PreflightInput {
  readonly root: string;
  readonly requiredBytes: number;
  /** Why that number is what it is, e.g. the footprint breakdown. */
  readonly requiredReason?: string;
}

/** The closest directory that already exists, so space and write access can be tested. */
export function nearestExistingAncestor(target: string): string {
  let current = path.resolve(target);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return parent;
    current = parent;
  }
  return current;
}

/** Free bytes on the volume holding `target`. */
export async function freeBytesAt(target: string): Promise<number> {
  const stats = await fs.promises.statfs(target);
  return Number(stats.bavail) * Number(stats.bsize);
}

/** Proves write access by creating and removing one small file. */
export async function probeWritable(dir: string): Promise<{ ok: boolean; detail: string }> {
  const probe = path.join(dir, `.smart-retail-write-test-${process.pid}-${Date.now()}`);
  try {
    await fs.promises.writeFile(probe, 'ok', { encoding: 'utf-8' });
    await fs.promises.unlink(probe);
    return { ok: true, detail: `Writable: ${dir}` };
  } catch (error) {
    return {
      ok: false,
      detail: `Not writable: ${dir} (${error instanceof Error ? error.message : String(error)})`,
    };
  }
}

/**
 * The install gate. Runs before anything is written and reports every failed
 * check at once, so the person installing learns everything they must fix from
 * one message instead of one failure per attempt.
 */
export async function runPreflight(input: PreflightInput): Promise<PreflightResult> {
  const checks: PreflightCheck[] = [];
  const root = path.resolve(input.root);

  try {
    assertDataRootPath(root);
    checks.push({ id: 'path', ok: true, detail: `Data folder: ${root}` });
  } catch (error) {
    checks.push({
      id: 'path',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
    return finish(false, root, input, checks, 0);
  }

  if (fs.existsSync(root) && !fs.statSync(root).isDirectory()) {
    checks.push({
      id: 'not-a-file',
      ok: false,
      detail: `${root} exists and is a file, not a folder.`,
    });
    return finish(false, root, input, checks, 0);
  }
  checks.push({ id: 'not-a-file', ok: true, detail: 'Target is a folder path.' });

  const existing = nearestExistingAncestor(root);
  const writable = await probeWritable(existing);
  checks.push({ id: 'writable', ok: writable.ok, detail: writable.detail });

  let availableBytes = 0;
  try {
    availableBytes = await freeBytesAt(existing);
  } catch (error) {
    checks.push({
      id: 'free-space',
      ok: false,
      detail: `Could not read free space on ${existing} (${error instanceof Error ? error.message : String(error)}).`,
    });
    return finish(false, root, input, checks, 0);
  }

  const enough = availableBytes >= input.requiredBytes;
  checks.push({
    id: 'free-space',
    ok: enough,
    detail: enough
      ? `Free space ${formatBytes(availableBytes)}, required ${formatBytes(input.requiredBytes)}.`
      : `Only ${formatBytes(availableBytes)} free, ${formatBytes(input.requiredBytes)} required.`,
  });

  return finish(
    checks.every((check) => check.ok),
    root,
    input,
    checks,
    availableBytes,
  );
}

function finish(
  ok: boolean,
  root: string,
  input: PreflightInput,
  checks: PreflightCheck[],
  availableBytes: number,
): PreflightResult {
  const failures = checks.filter((check) => !check.ok);
  const message = ok
    ? `Ready to install into ${root}: ${formatBytes(availableBytes)} free, ${formatBytes(input.requiredBytes)} required.`
    : [
        `Smart Retail OS cannot be installed into ${root}. Nothing has been written.`,
        '',
        ...failures.map((check) => `  - ${check.detail}`),
        '',
        `The database needs ${formatBytes(input.requiredBytes)} of free space.`,
        input.requiredReason ? `  (${input.requiredReason})` : '',
        '',
        'Free space on the drive that holds this folder, or make the folder writable, then run the installer again.',
      ]
        .filter((line) => line !== '')
        .join('\n');
  return { ok, root, requiredBytes: input.requiredBytes, availableBytes, checks, message };
}

/** Convenience for callers that only want the gate: throws with the message. */
export async function requirePreflight(input: PreflightInput): Promise<PreflightResult> {
  const result = await runPreflight(input);
  if (!result.ok) {
    throw new ProvisioningError('PREFLIGHT_FAILED', result.message);
  }
  return result;
}
