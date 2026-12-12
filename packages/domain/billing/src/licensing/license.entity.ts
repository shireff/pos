import { Identifier } from '@packages/shared-kernel';
import { LicenseError } from './errors';
import { LicenseNumber } from './license-number';
import { deriveLicenseStatus, type LicenseStatus, type StoredLicenseStatus } from './license-status';

/**
 * A company license.
 *
 * The field list is the contract other surfaces build against: id, companyId,
 * licenseNumber, issuedBy, issuedAt, validFrom, validTo, status, licenseName,
 * pointsOfSaleLimit, allowMultiplePos, approvedAt, approvedBy, notes.
 *
 * Two rules live here rather than in a scheduler:
 *  - `statusAt()` derives `expired` from `validTo`, so expiry is true the moment
 *    the clock passes it, online or offline, with no job required.
 *  - Only the platform moves a license into `active`. A tenant request creates a
 *    `pending` record and nothing else.
 */
export interface LicenseProps {
  id: string;
  companyId: string;
  licenseNumber: string;
  issuedBy: string;
  issuedAt: string;
  validFrom: string;
  validTo: string;
  /** The stored status. `expired` is derived, so it never appears here. */
  status: StoredLicenseStatus;
  licenseName: string | null;
  pointsOfSaleLimit: number;
  allowMultiplePos: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * The last time a client actually fetched its license, and which license it
   * got. This is the "did the shop pick it up" fact the master panel shows;
   * it is never part of the license contract itself.
   */
  lastDeliveredAt?: string | null;
  lastDeliveredFingerprint?: string | null;
  lastDeliveredDeviceId?: string | null;
}

/** What a tenant may influence when it asks for a license. Nothing else. */
export interface RequestLicenseProps {
  companyId: string;
  companyName: string;
  requestedBy: string;
  now: Date;
  validForDays?: number;
  notes?: string | null;
}

/** What the platform supplies when it issues a license directly as active. */
export interface IssueLicenseProps {
  companyId: string;
  licenseName: string;
  issuedBy: string;
  now: Date;
  validFrom?: Date;
  validTo?: Date;
  pointsOfSaleLimit?: number;
  allowMultiplePos?: boolean;
  notes?: string | null;
  licenseNumber?: string;
}

/** The terms the platform may change after issue. */
export interface LicenseTermsPatch {
  pointsOfSaleLimit?: number;
  allowMultiplePos?: boolean;
  validFrom?: string;
  validTo?: string;
  notes?: string | null;
}

export const DEFAULT_POS_LIMIT = 1;
export const DEFAULT_REQUEST_VALIDITY_DAYS = 30;

function toIso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw LicenseError.invalidTerms(`"${String(value)}" is not a valid date.`);
  }
  return date.toISOString();
}

function assertPeriod(validFrom: string, validTo: string): void {
  if (new Date(validFrom).getTime() >= new Date(validTo).getTime()) {
    throw LicenseError.invalidTerms('validTo must be later than validFrom.');
  }
}

function assertPosLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1) {
    throw LicenseError.invalidTerms('pointsOfSaleLimit must be a whole number of at least 1.');
  }
}

export class License {
  public readonly id: string;
  public readonly companyId: string;
  public readonly licenseNumber: string;
  public readonly issuedBy: string;
  public readonly issuedAt: string;
  private _validFrom: string;
  private _validTo: string;
  private _status: StoredLicenseStatus;
  private _licenseName: string | null;
  private _pointsOfSaleLimit: number;
  private _allowMultiplePos: boolean;
  private _approvedAt: string | null;
  private _approvedBy: string | null;
  private _notes: string | null;
  public readonly createdAt: string;
  private _updatedAt: string;
  private _lastDeliveredAt: string | null;
  private _lastDeliveredFingerprint: string | null;
  private _lastDeliveredDeviceId: string | null;

  private constructor(props: LicenseProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this.licenseNumber = props.licenseNumber;
    this.issuedBy = props.issuedBy;
    this.issuedAt = props.issuedAt;
    this._validFrom = props.validFrom;
    this._validTo = props.validTo;
    this._status = props.status;
    this._licenseName = props.licenseName;
    this._pointsOfSaleLimit = props.pointsOfSaleLimit;
    this._allowMultiplePos = props.allowMultiplePos;
    this._approvedAt = props.approvedAt;
    this._approvedBy = props.approvedBy;
    this._notes = props.notes;
    this.createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
    this._lastDeliveredAt = props.lastDeliveredAt ?? null;
    this._lastDeliveredFingerprint = props.lastDeliveredFingerprint ?? null;
    this._lastDeliveredDeviceId = props.lastDeliveredDeviceId ?? null;
  }

  /**
   * A tenant's request: pending, unapproved, and carrying the platform defaults
   * until the platform decides. The proposed name starts as the company's own
   * name so the master panel has something to show and edit.
   */
  public static requestPending(props: RequestLicenseProps): License {
    const now = props.now;
    const nowIso = now.toISOString();
    const validTo = new Date(now);
    validTo.setUTCDate(validTo.getUTCDate() + (props.validForDays ?? DEFAULT_REQUEST_VALIDITY_DAYS));

    return new License({
      id: Identifier.generate(),
      companyId: props.companyId,
      licenseNumber: LicenseNumber.generate(now).value,
      issuedBy: props.requestedBy,
      issuedAt: nowIso,
      validFrom: nowIso,
      validTo: validTo.toISOString(),
      status: 'pending',
      licenseName: props.companyName,
      pointsOfSaleLimit: DEFAULT_POS_LIMIT,
      allowMultiplePos: false,
      approvedAt: null,
      approvedBy: null,
      notes: props.notes ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  /** The platform issuing a license directly: it is active from this call. */
  public static issueActive(props: IssueLicenseProps): License {
    const now = props.now;
    const nowIso = now.toISOString();
    const validFrom = toIso(props.validFrom ?? now);
    const validTo = toIso(props.validTo ?? addDays(now, 365));
    const name = props.licenseName?.trim();

    assertPeriod(validFrom, validTo);
    assertPosLimit(props.pointsOfSaleLimit ?? DEFAULT_POS_LIMIT);
    if (!name) {
      throw LicenseError.invalidTerms('licenseName is required when issuing a license.');
    }

    return new License({
      id: Identifier.generate(),
      companyId: props.companyId,
      licenseNumber: props.licenseNumber
        ? LicenseNumber.parse(props.licenseNumber).value
        : LicenseNumber.generate(now).value,
      issuedBy: props.issuedBy,
      issuedAt: nowIso,
      validFrom,
      validTo,
      status: 'active',
      licenseName: name,
      pointsOfSaleLimit: props.pointsOfSaleLimit ?? DEFAULT_POS_LIMIT,
      allowMultiplePos: props.allowMultiplePos ?? false,
      approvedAt: nowIso,
      approvedBy: props.issuedBy,
      notes: props.notes ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  public static reconstitute(props: LicenseProps): License {
    return new License(props);
  }

  /** The stored status. Use `statusAt()` when the answer must reflect expiry. */
  public get storedStatus(): StoredLicenseStatus {
    return this._status;
  }

  public get validFrom(): string {
    return this._validFrom;
  }
  public get validTo(): string {
    return this._validTo;
  }
  public get licenseName(): string | null {
    return this._licenseName;
  }
  public get pointsOfSaleLimit(): number {
    return this._pointsOfSaleLimit;
  }
  public get allowMultiplePos(): boolean {
    return this._allowMultiplePos;
  }
  public get approvedAt(): string | null {
    return this._approvedAt;
  }
  public get approvedBy(): string | null {
    return this._approvedBy;
  }
  public get notes(): string | null {
    return this._notes;
  }
  public get updatedAt(): string {
    return this._updatedAt;
  }
  public get lastDeliveredAt(): string | null {
    return this._lastDeliveredAt;
  }
  public get lastDeliveredFingerprint(): string | null {
    return this._lastDeliveredFingerprint;
  }
  public get lastDeliveredDeviceId(): string | null {
    return this._lastDeliveredDeviceId;
  }

  /**
   * Records that a client took this license. Kept out of the state machine: it
   * says nothing about the license, only that the shop has it.
   */
  public recordDelivery(params: {
    at: Date;
    fingerprint: string;
    deviceId?: string | null;
  }): void {
    this._lastDeliveredAt = params.at.toISOString();
    this._lastDeliveredFingerprint = params.fingerprint;
    this._lastDeliveredDeviceId = params.deviceId ?? null;
  }

  /**
   * The status as of a moment in time, with expiry derived from `validTo`.
   *
   * Suspension and revocation are administrative and outrank the calendar: a
   * revoked license stays revoked after `validTo`, and a suspended one stays
   * suspended. Everything else that has run out of validity reads `expired`,
   * and a license whose `validFrom` is still in the future reads `pending`.
   */
  public statusAt(asOf: Date = new Date()): LicenseStatus {
    return deriveLicenseStatus(this._status, this._validFrom, this._validTo, asOf);
  }

  public isActiveAt(asOf: Date = new Date()): boolean {
    return this.statusAt(asOf) === 'active';
  }

  /**
   * Platform approval. A pending request becomes active; a suspended license is
   * reinstated the same way. The approved name is the tenant's display name from
   * here on, which is why it may not be blank.
   */
  public approve(params: {
    approvedBy: string;
    at: Date;
    licenseName?: string;
    validFrom?: string;
    validTo?: string;
    pointsOfSaleLimit?: number;
    allowMultiplePos?: boolean;
    notes?: string | null;
  }): void {
    if (this._status === 'revoked') throw LicenseError.alreadyRevoked(this.id);
    if (this._status !== 'pending' && this._status !== 'suspended') {
      throw LicenseError.invalidTransition(this._status, 'approve');
    }

    const name = (params.licenseName ?? this._licenseName ?? '').trim();
    if (!name) {
      throw LicenseError.invalidTerms('A license needs a name before it can be approved.');
    }

    const validFrom = params.validFrom ? toIso(params.validFrom) : this._validFrom;
    const validTo = params.validTo ? toIso(params.validTo) : this._validTo;
    assertPeriod(validFrom, validTo);
    if (params.pointsOfSaleLimit !== undefined) assertPosLimit(params.pointsOfSaleLimit);

    this._status = 'active';
    this._licenseName = name;
    this._validFrom = validFrom;
    this._validTo = validTo;
    if (params.pointsOfSaleLimit !== undefined) this._pointsOfSaleLimit = params.pointsOfSaleLimit;
    if (params.allowMultiplePos !== undefined) this._allowMultiplePos = params.allowMultiplePos;
    if (params.notes !== undefined) this._notes = params.notes;
    this._approvedAt = params.at.toISOString();
    this._approvedBy = params.approvedBy;
    this._updatedAt = this._approvedAt;
  }

  public suspend(params: { by: string; at: Date; reason: string }): void {
    if (this._status === 'revoked') throw LicenseError.alreadyRevoked(this.id);
    if (this._status !== 'active') {
      throw LicenseError.invalidTransition(this._status, 'suspend');
    }
    this._status = 'suspended';
    this._notes = appendNote(this._notes, `suspended by ${params.by}: ${params.reason}`);
    this._updatedAt = params.at.toISOString();
  }

  public revoke(params: { by: string; at: Date; reason: string }): void {
    if (this._status === 'revoked') throw LicenseError.alreadyRevoked(this.id);
    this._status = 'revoked';
    this._notes = appendNote(this._notes, `revoked by ${params.by}: ${params.reason}`);
    this._updatedAt = params.at.toISOString();
  }

  /** The platform changing limits or validity. Revoked licenses stay frozen. */
  public updateTerms(patch: LicenseTermsPatch, at: Date): void {
    if (this._status === 'revoked') throw LicenseError.alreadyRevoked(this.id);

    const validFrom = patch.validFrom ? toIso(patch.validFrom) : this._validFrom;
    const validTo = patch.validTo ? toIso(patch.validTo) : this._validTo;
    assertPeriod(validFrom, validTo);
    if (patch.pointsOfSaleLimit !== undefined) assertPosLimit(patch.pointsOfSaleLimit);

    this._validFrom = validFrom;
    this._validTo = validTo;
    if (patch.pointsOfSaleLimit !== undefined) this._pointsOfSaleLimit = patch.pointsOfSaleLimit;
    if (patch.allowMultiplePos !== undefined) this._allowMultiplePos = patch.allowMultiplePos;
    if (patch.notes !== undefined) this._notes = patch.notes;
    this._updatedAt = at.toISOString();
  }

  public toProps(): LicenseProps {
    return {
      id: this.id,
      companyId: this.companyId,
      licenseNumber: this.licenseNumber,
      issuedBy: this.issuedBy,
      issuedAt: this.issuedAt,
      validFrom: this._validFrom,
      validTo: this._validTo,
      status: this._status,
      licenseName: this._licenseName,
      pointsOfSaleLimit: this._pointsOfSaleLimit,
      allowMultiplePos: this._allowMultiplePos,
      approvedAt: this._approvedAt,
      approvedBy: this._approvedBy,
      notes: this._notes,
      createdAt: this.createdAt,
      updatedAt: this._updatedAt,
      lastDeliveredAt: this._lastDeliveredAt,
      lastDeliveredFingerprint: this._lastDeliveredFingerprint,
      lastDeliveredDeviceId: this._lastDeliveredDeviceId,
    };
  }
}

function addDays(from: Date, days: number): Date {
  const date = new Date(from);
  date.setUTCDate(date.getUTCDate() + days);
  return date;
}

function appendNote(existing: string | null, entry: string): string {
  return existing ? `${existing}\n${entry}` : entry;
}
