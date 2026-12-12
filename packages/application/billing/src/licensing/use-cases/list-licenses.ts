import type { License } from '@packages/domain-billing';
import type { LicenseListFilter, LicenseRepository } from '../ports';

/** The master panel's list. Filtering by status uses the derived status. */
export class ListLicenses {
  public constructor(private readonly licenses: LicenseRepository) {}

  public async execute(filter: LicenseListFilter = {}): Promise<License[]> {
    return this.licenses.list(filter);
  }
}
