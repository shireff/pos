/**
 * How many points of sale a client is allowed to run.
 *
 * A "point of sale" here is one registered POS terminal — a row in `devices`
 * (desktop or Android) bound to the company's licence, which is what
 * `POST /v1/devices/register` creates. It is not a branch: a branch may hold
 * several terminals, and the plan's `branchLimit` already governs branches.
 *
 * The rule lives here, in the shared kernel, because two very different code
 * paths have to agree on it: the platform console that *sets* the limit, and
 * the tenant-side registration path that *enforces* it. Duplicating it in
 * either place is how a limit ends up displayed as five and enforced as one.
 *
 * `allowMultiplePos` is not redundant with the number. The number is the
 * ceiling the operator is willing to grant; the flag is whether more than one
 * terminal may run at all. A client on a single-terminal licence keeps one
 * terminal even if the ceiling is later raised, until the flag is turned on.
 */
export interface PosLimitsProps {
  allowedPosTerminals: number;
  allowMultiplePos: boolean;
}

export class PosLimits {
  public readonly allowedPosTerminals: number;
  public readonly allowMultiplePos: boolean;

  private constructor(props: PosLimitsProps) {
    // A licence always permits at least one terminal (License.assertPosLimit in
    // the billing domain); this is the same rule, applied once.
    if (!Number.isInteger(props.allowedPosTerminals) || props.allowedPosTerminals < 1) {
      throw new Error('PosLimits: allowedPosTerminals must be a whole number of at least 1');
    }
    this.allowedPosTerminals = props.allowedPosTerminals;
    this.allowMultiplePos = props.allowMultiplePos;
  }

  /**
   * The limit a client has before a licence grants more: a single terminal.
   *
   * Matches `DEFAULT_POS_LIMIT` and `allowMultiplePos: false` in the licence
   * domain, so a client with no licence yet and a client on a fresh licence
   * read the same.
   */
  public static single(): PosLimits {
    return new PosLimits({ allowedPosTerminals: 1, allowMultiplePos: false });
  }

  public static create(props: PosLimitsProps): PosLimits {
    return new PosLimits(props);
  }

  /** The number of terminals actually permitted, after the flag is applied. */
  public get effectivePosTerminals(): number {
    return this.allowMultiplePos ? this.allowedPosTerminals : Math.min(this.allowedPosTerminals, 1);
  }

  /** Whether one more terminal may be registered on top of `registeredCount`. */
  public allowsAnotherTerminal(registeredCount: number): boolean {
    return registeredCount < this.effectivePosTerminals;
  }

  public equals(other: PosLimits): boolean {
    return (
      this.allowedPosTerminals === other.allowedPosTerminals &&
      this.allowMultiplePos === other.allowMultiplePos
    );
  }

  public toJSON(): PosLimitsProps {
    return {
      allowedPosTerminals: this.allowedPosTerminals,
      allowMultiplePos: this.allowMultiplePos,
    };
  }
}
