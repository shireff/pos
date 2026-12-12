import { Identifier } from '@packages/shared-kernel';

/**
 * The printer fonts an ESC/POS thermal printer actually has. `A` is the printer's
 * default face; `B` is the condensed second face most 58mm and 80mm units carry.
 * Naming them A and B (rather than by typeface) is deliberate: the receipt is
 * printed by the hardware, not by a CSS stack, and promising a typeface the
 * printer does not have would be a lie the print service cannot keep.
 */
export type ReceiptFontFamily = 'A' | 'B';

/**
 * Character height multiplier, applied by ESC/POS `GS ! n` with the width
 * multiplier left at 1. Scaling width as well is what makes a receipt unreadable
 * on narrow paper, so only the height is exposed.
 */
export type ReceiptFontSize = 1 | 2 | 3;

export interface ReceiptSettingsProps {
  id: string;
  companyId: string;
  fontFamily: ReceiptFontFamily;
  fontSize: ReceiptFontSize;
  updatedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * ReceiptSettings — the tenant's receipt font and size.
 *
 * These are the Owner's settings: they change how every till in that one tenant
 * prints, and nothing outside that tenant may change them. The print service
 * reads them (the client fetches the tenant's settings and passes them into the
 * receipt payload), and the master console reads the tenant's own record to show
 * them — it reads, it does not hold a copy, so an Owner's change is visible there
 * on the next read with no synchronisation step in between.
 */
export class ReceiptSettings {
  public static readonly FONT_FAMILIES: readonly ReceiptFontFamily[] = ['A', 'B'];
  public static readonly FONT_SIZES: readonly ReceiptFontSize[] = [1, 2, 3];

  public readonly id: string;
  public readonly companyId: string;
  private _fontFamily: ReceiptFontFamily;
  private _fontSize: ReceiptFontSize;
  private _updatedByUserId: string | null;
  public readonly createdAt: string;
  private _updatedAt: string;

  private constructor(props: ReceiptSettingsProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this._fontFamily = props.fontFamily;
    this._fontSize = props.fontSize;
    this._updatedByUserId = props.updatedByUserId;
    this.createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
  }

  /**
   * The settings a tenant starts with: the printer's default face at normal size,
   * which is what every receipt printed before these settings existed looked like.
   */
  public static defaults(companyId: string): ReceiptSettings {
    const now = new Date().toISOString();
    return new ReceiptSettings({
      id: Identifier.generate(),
      companyId,
      fontFamily: 'A',
      fontSize: 1,
      updatedByUserId: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  public static create(props: {
    companyId: string;
    fontFamily: ReceiptFontFamily;
    fontSize: ReceiptFontSize;
    updatedByUserId: string | null;
  }): ReceiptSettings {
    const settings = ReceiptSettings.defaults(props.companyId);
    settings.change(props.fontFamily, props.fontSize, props.updatedByUserId);
    return settings;
  }

  public static reconstitute(props: ReceiptSettingsProps): ReceiptSettings {
    return new ReceiptSettings(props);
  }

  public get fontFamily(): ReceiptFontFamily {
    return this._fontFamily;
  }

  public get fontSize(): ReceiptFontSize {
    return this._fontSize;
  }

  public get updatedByUserId(): string | null {
    return this._updatedByUserId;
  }

  public get updatedAt(): string {
    return this._updatedAt;
  }

  /**
   * Applies a font and size. Values are checked here rather than trusted from the
   * caller: a size the printer cannot render is a setting that fails at the till,
   * in front of a customer.
   */
  public change(
    fontFamily: ReceiptFontFamily,
    fontSize: ReceiptFontSize,
    updatedByUserId: string | null,
  ): void {
    if (!ReceiptSettings.FONT_FAMILIES.includes(fontFamily)) {
      throw new Error(`ReceiptSettings: unsupported font family "${String(fontFamily)}"`);
    }
    if (!ReceiptSettings.FONT_SIZES.includes(fontSize)) {
      throw new Error(`ReceiptSettings: unsupported font size "${String(fontSize)}"`);
    }

    this._fontFamily = fontFamily;
    this._fontSize = fontSize;
    this._updatedByUserId = updatedByUserId;
    this._updatedAt = new Date().toISOString();
  }

  /**
   * The ESC/POS values this setting means, for the print service.
   * `fontByte` is the `ESC !` n value (bit 0 selects font B); `sizeByte` is the
   * `GS !` n value with width multiplier 1 and the height multiplier encoded in
   * the low nibble.
   */
  public toEscPosFormat(): { fontByte: 0 | 1; sizeByte: number } {
    return {
      fontByte: this._fontFamily === 'B' ? 1 : 0,
      sizeByte: this._fontSize - 1,
    };
  }
}
