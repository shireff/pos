import { spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { MongoClient } from 'mongodb';
import { ProvisioningError } from './errors';
import { MONGOD_BIN_ENV, type DataLayout } from './paths';
import type { DesktopConfig } from './config';

export type InstanceMode = 'process' | 'service';

export interface StartOptions {
  readonly layout: DataLayout;
  readonly config: DesktopConfig;
  readonly mongodPath: string;
  readonly mode: InstanceMode;
  /** WiredTiger cache. 1 GB is a sensible shop default; smaller in CI. */
  readonly cacheSizeGB?: number;
  readonly readyTimeoutMs?: number;
}

/** The mongod executable: explicit path, then env, then PATH. */
export function resolveMongodPath(explicit?: string, env: NodeJS.ProcessEnv = process.env): string {
  const candidate = explicit?.trim() || env[MONGOD_BIN_ENV]?.trim();
  if (candidate) {
    if (!fs.existsSync(candidate)) {
      throw new ProvisioningError(
        'MONGOD_MISSING',
        `The bundled database engine was not found at ${candidate}. The installation package is incomplete; reinstall it.`,
      );
    }
    return candidate;
  }
  const fromPath = spawnSync('mongod', ['--version'], { encoding: 'utf-8' });
  if (fromPath.status === 0) return 'mongod';
  throw new ProvisioningError(
    'MONGOD_MISSING',
    'The database engine (mongod) was not found. The installation package is incomplete; reinstall it.',
  );
}

/** The mongod configuration written at install time. */
export function writeMongodConfig(layout: DataLayout, config: DesktopConfig, cacheSizeGB = 1): string {
  const lines = [
    'storage:',
    `  dbPath: ${layout.dataDir}`,
    '  # Journaling is always on in MongoDB 7; storage.journal.enabled was removed',
    '  # and a config that still sets it makes mongod refuse to start.',
    '  wiredTiger:',
    '    engineConfig:',
    `      cacheSizeGB: ${cacheSizeGB}`,
    'systemLog:',
    '  destination: file',
    `  path: ${layout.mongodLogFile}`,
    '  logAppend: true',
    'net:',
    '  bindIp: 127.0.0.1',
    `  port: ${config.database.port}`,
  ];
  if (process.platform === 'win32') {
    lines.push(
      'processManagement:',
      '  windowsService:',
      `    serviceName: ${config.database.serviceName}`,
      '    displayName: Smart Retail OS Database',
      '    description: Local database for Smart Retail OS',
    );
  }
  const content = `${lines.join('\n')}\n`;
  fs.writeFileSync(layout.mongodConfigFile, content, 'utf-8');
  return layout.mongodConfigFile;
}

/** Waits until the instance answers a ping. */
export async function waitForServer(uri: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no attempt made';
  while (Date.now() < deadline) {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 1_000 });
    try {
      await client.connect();
      await client.db('admin').command({ ping: 1 });
      await client.close();
      return;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      await client.close().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new ProvisioningError(
    'INSTANCE_UNREACHABLE',
    `The local database did not start within ${Math.round(timeoutMs / 1000)}s.`,
    lastError,
  );
}

function runServiceCommand(command: string, args: string[]): { ok: boolean; output: string } {
  const result = spawnSync(command, args, { encoding: 'utf-8' });
  return {
    ok: result.status === 0,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim(),
  };
}

/**
 * Starts the local database.
 *
 * On Windows the instance is registered as a service so the shop keeps working
 * after a reboot without anyone logging in. Everywhere else (and in the
 * verification harness) it runs as a child process with its pid recorded.
 */
export async function startInstance(options: StartOptions): Promise<{ mode: InstanceMode; pid?: number }> {
  const { layout, config, mongodPath, mode } = options;
  fs.mkdirSync(layout.dataDir, { recursive: true });
  fs.mkdirSync(layout.logDir, { recursive: true });
  writeMongodConfig(layout, config, options.cacheSizeGB ?? 1);

  const uri = config.database.uri;

  if (mode === 'service') {
    if (process.platform !== 'win32') {
      throw new ProvisioningError(
        'SERVICE_INSTALL_FAILED',
        'Service mode is only available on Windows.',
      );
    }
    const installed = runServiceCommand(mongodPath, [
      '--config',
      layout.mongodConfigFile,
      '--install',
      '--serviceName',
      config.database.serviceName,
      '--serviceDisplayName',
      'Smart Retail OS Database',
      '--serviceDescription',
      'Local database for Smart Retail OS',
    ]);
    // A second install of an existing service fails; starting it is what matters.
    const started = runServiceCommand('net', ['start', config.database.serviceName]);
    if (!started.ok && !installed.ok && !started.output.includes('already been started')) {
      throw new ProvisioningError(
        'SERVICE_INSTALL_FAILED',
        `The database service ${config.database.serviceName} could not be installed or started.`,
        `${installed.output}\n${started.output}`,
      );
    }
    await waitForServer(uri, options.readyTimeoutMs);
    return { mode: 'service' };
  }

  // Startup errors go to stderr, which the config's systemLog does not capture.
  // Keep them in a file so a failed start can be explained instead of timing out.
  const startupLog = fs.openSync(path.join(layout.logDir, 'mongod-start.log'), 'a');
  const child = spawn(mongodPath, ['--config', layout.mongodConfigFile], {
    detached: true,
    stdio: ['ignore', startupLog, startupLog],
  });
  fs.closeSync(startupLog);
  child.unref();
  if (child.pid) fs.writeFileSync(layout.mongodPidFile, String(child.pid), 'utf-8');
  try {
    await waitForServer(uri, options.readyTimeoutMs);
  } catch (error) {
    const startupLogPath = path.join(layout.logDir, 'mongod-start.log');
    const detail = fs.existsSync(startupLogPath)
      ? fs.readFileSync(startupLogPath, 'utf-8').split('\n').slice(-8).join('\n')
      : 'no startup log was written';
    throw new ProvisioningError(
      'INSTANCE_UNREACHABLE',
      'The local database did not start.',
      `${error instanceof Error ? error.message : String(error)}\n${detail}`,
    );
  }
  return { mode: 'process', pid: child.pid };
}

/** Stops a child-process instance started by startInstance. */
export async function stopInstance(layout: DataLayout, mode: InstanceMode, serviceName?: string): Promise<void> {
  if (mode === 'service' && process.platform === 'win32' && serviceName) {
    runServiceCommand('net', ['stop', serviceName]);
    return;
  }
  if (!fs.existsSync(layout.mongodPidFile)) return;
  const pid = Number(fs.readFileSync(layout.mongodPidFile, 'utf-8').trim());
  if (Number.isFinite(pid) && pid > 0) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
  }
  fs.rmSync(layout.mongodPidFile, { force: true });
}
