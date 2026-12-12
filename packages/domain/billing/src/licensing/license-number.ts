import { Identifier } from '@packages/shared-kernel';

/**
 * The license number: `LIC-<year>-<8 chars>`, e.g. `LIC-2026-7F3K9Q2M`.
 *
 * It is platform-owned. A tenant never supplies it; the platform generates it
 * when a license is requested and may replace it when issuing directly. The
 * `licenses.license_number` unique index is the real guarantee — this value
 * object only keeps the shape consistent so two surfaces never mint different
 * looking numbers.
 */
const LICENSE_NUMBER_PATTERN = /^LIC-\d{4}-[A-Z0-9]{8}$/;

export class LicenseNumber {
  private constructor(public readonly value: string) {}

  public static isValid(value: string): boolean {
    return LICENSE_NUMBER_PATTERN.test(value);
  }

  /** Builds a number from a caller-supplied string, rejecting anything malformed. */
  public static parse(value: string): LicenseNumber {
    if (!LicenseNumber.isValid(value)) {
      throw new Error(`Invalid license number: ${value}`);
    }
    return new LicenseNumber(value);
  }

  /**
   * Mints a new number. Time comes from `issuedAt` so the year in the number is
   * the year of issue, and the random part comes from the shared Identifier
   * generator rather than Math.random.
   */
  public static generate(issuedAt: Date = new Date()): LicenseNumber {
    const random = Identifier.generate().replace(/-/g, '').slice(-8).toUpperCase();
    return new LicenseNumber(`LIC-${issuedAt.getUTCFullYear()}-${random}`);
  }

  public toString(): string {
    return this.value;
  }
}
