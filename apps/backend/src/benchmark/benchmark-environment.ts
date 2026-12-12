import { arch, cpus, loadavg, platform, release, totalmem } from 'node:os';

/**
 * The machine a benchmark actually ran on, captured at run time so that a
 * measurement can never be separated from the hardware it describes.
 */
export interface BenchmarkEnvironment {
  nodeVersion: string;
  platform: string;
  cpuModel: string;
  cpuCores: number;
  totalMemoryGiB: number;
  loadAverage1m: number;
}

/**
 * The NFR-1 reference machine (POS sale completion under 300ms).
 *
 * The full specification, its sources and the procedure for running a gate-grade
 * measurement live in `hardware-profile.md` next to this file.
 */
export interface ReferenceMachine {
  cpuClass: string;
  cpuCores: number;
  memoryGiB: number;
  storage: string;
  os: string;
  database: string;
}

export const NFR1_REFERENCE_MACHINE: ReferenceMachine = {
  cpuClass: 'Intel Celeron N4020-class (2 cores / 2 threads)',
  cpuCores: 2,
  memoryGiB: 4,
  storage: '5400 rpm SATA HDD (not SSD)',
  os: 'Windows 10/11 64-bit',
  database: 'Local MongoDB 6.x, single node, default WiredTiger cache',
};

/**
 * Printed with every harness result. A run that does not match the reference
 * machine produces indicative numbers only; it is never NFR-1 evidence.
 */
export const INDICATIVE_ONLY_NOTICE =
  'INDICATIVE ONLY: this run did not execute on the NFR-1 reference hardware profile ' +
  '(apps/backend/src/benchmark/hardware-profile.md). The numbers below describe this machine ' +
  'only and must not be reported as NFR-1 evidence or as a passed performance gate.';

const BYTES_PER_GIB = 1024 ** 3;

/**
 * 4 GB installed leaves roughly 3.5 GiB usable once firmware and OS reservations
 * are taken out, so a machine reporting less than this is not the reference.
 */
const MIN_REFERENCE_MEMORY_GIB = 3.5;

export function captureEnvironment(): BenchmarkEnvironment {
  const cpuList = cpus();
  const firstCpu = cpuList[0];
  return {
    nodeVersion: process.version,
    platform: `${platform()} ${release()} ${arch()}`,
    cpuModel: firstCpu ? firstCpu.model.trim() : 'unknown',
    cpuCores: cpuList.length,
    totalMemoryGiB: Math.round((totalmem() / BYTES_PER_GIB) * 10) / 10,
    loadAverage1m: Math.round(loadavg()[0] * 100) / 100,
  };
}

export interface ReferenceProfileComparison {
  /** True only when every automatically checkable reference property matched. */
  isReferenceMachine: boolean;
  /** Human-readable mismatches against the reference profile. */
  deviations: string[];
  /**
   * Reference properties a process cannot observe about itself. Even a run with
   * no deviations needs these confirmed by hand before it counts as gate-grade.
   */
  undetectable: string[];
}

export function compareToReferenceProfile(env: BenchmarkEnvironment): ReferenceProfileComparison {
  const deviations: string[] = [];

  if (env.cpuCores < NFR1_REFERENCE_MACHINE.cpuCores) {
    deviations.push(
      `cpu: ${env.cpuCores} core(s) available, reference profile has ${NFR1_REFERENCE_MACHINE.cpuCores}`,
    );
  }
  if (env.totalMemoryGiB < MIN_REFERENCE_MEMORY_GIB) {
    deviations.push(
      `memory: ${env.totalMemoryGiB} GiB available, reference profile has ${NFR1_REFERENCE_MACHINE.memoryGiB} GB installed`,
    );
  }

  return {
    isReferenceMachine: deviations.length === 0,
    deviations,
    undetectable: [
      `storage type (${NFR1_REFERENCE_MACHINE.storage})`,
      `operating system (${NFR1_REFERENCE_MACHINE.os})`,
      `database configuration (${NFR1_REFERENCE_MACHINE.database})`,
    ],
  };
}
