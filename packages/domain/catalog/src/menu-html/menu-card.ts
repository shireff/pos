import { renderQrSvg } from "./qr-svg";
import type { MenuDocument, MenuLink } from "./menu-document";

export const CARDS_PER_SHEET = 8;
export const CARD_COLUMNS = 2;
export const CARD_ROWS = 4;
export const MIN_QR_MM = 30;
export const DEFAULT_QR_MM = 34;

/** A link with the table number the card is for. */
export function withTable(link: MenuLink, table: string | number | null | undefined): MenuLink {
  const value = table === null || table === undefined ? "" : String(table).trim();
  if (value === "") return link;
  const separator = link.url.includes("?") ? "&" : "?";
  return { mode: link.mode, url: `${link.url}${separator}table=${encodeURIComponent(value)}` };
}

export interface MenuCardSheetInput {
  readonly menu: MenuDocument;
  readonly copies: number;
  /** One entry per copy; a missing entry prints a card with no table number. */
  readonly tables?: readonly (string | number | null)[];
  readonly qrSizeMm?: number;
}

export interface MenuCardSheet {
  readonly html: string;
  readonly cards: number;
  readonly sheets: number;
  readonly emptySlots: number;
  readonly qrSizeMm: number;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function buildMenuCardSheets(input: MenuCardSheetInput): MenuCardSheet {
  const qrSizeMm = input.qrSizeMm ?? DEFAULT_QR_MM;
  if (qrSizeMm < MIN_QR_MM) {
    throw new Error("A " + qrSizeMm + "mm QR does not decode off a printed sheet; the smallest that did is " + MIN_QR_MM + "mm.");
  }
  if (!Number.isInteger(input.copies) || input.copies < 1) {
    throw new Error("The number of cards must be a whole number of at least one.");
  }

  const locale = input.menu.locale;
  const labels = locale === "ar"
    ? { scan: "امسح الكود لعرض القائمة", local: "يعمل على شبكة المحل بدون إنترنت", online: "يعمل من أي مكان" }
    : { scan: "Scan for the menu", local: "Works on the shop network, no internet", online: "Works from anywhere" };

  const cards: string[] = [];
  for (let index = 0; index < input.copies; index++) {
    const table = input.tables?.[index] ?? null;
    const link = withTable(input.menu.link, table);
    const qr = renderQrSvg(link.url, { sizeMm: qrSizeMm });
    const hasTable = table !== null && String(table).trim() !== "";
    const tableLine = hasTable ? "<p class=\"table\">" + escapeHtml(String(table)) + "</p>" : "";
    const mode = input.menu.link.mode === "local" ? labels.local : labels.online;
    cards.push(
      "<div class=\"card\">" + tableLine +
        "<p class=\"shop\">" + escapeHtml(input.menu.shop.companyName) + "</p>" +
        "<p class=\"branch\">" + escapeHtml(input.menu.shop.branchName ?? "") + "</p>" +
        qr.svg +
        "<p class=\"scan\">" + labels.scan + "</p>" +
        "<p class=\"url\">" + escapeHtml(link.url) + "</p>" +
        "<p class=\"mode\">" + mode + "</p>" +
        "</div>",
    );
  }
  const emptySlots = (CARDS_PER_SHEET - (cards.length % CARDS_PER_SHEET)) % CARDS_PER_SHEET;
  const sheets = Math.ceil(cards.length / CARDS_PER_SHEET);
  return { html: page(cards, locale, qrSizeMm), cards: cards.length, sheets, emptySlots, qrSizeMm };
}

function page(cards: readonly string[], locale: "ar" | "en", qrSizeMm: number): string {
  const direction = locale === "ar" ? "rtl" : "ltr";
  const groups: string[][] = [];
  for (let index = 0; index < cards.length; index += CARDS_PER_SHEET) {
    groups.push(cards.slice(index, index + CARDS_PER_SHEET));
  }
  const sheetsHtml = groups.map((group) => "<div class=\"sheet\">" + group.join("") + "</div>").join("");
  const style =
    "* { box-sizing: border-box; }" +
    "html, body { margin: 0; padding: 0; background: #fff; color: #111; font-family: Segoe UI, Noto Naskh Arabic, Amiri, system-ui, sans-serif; }" +
    ".sheet { display: grid; grid-template-columns: repeat(" + CARD_COLUMNS + ", 90mm); grid-auto-rows: 62mm; gap: 6mm; padding: 8mm; page-break-after: always; }" +
    ".sheet:last-child { page-break-after: auto; }" +
    ".card { width: 90mm; height: 62mm; padding: 3mm; border: 0.3mm dashed #999; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.7mm; text-align: center; break-inside: avoid; }" +
    ".table { margin: 0; font-size: 13pt; font-weight: 700; }" +
    ".shop { margin: 0; font-size: 12pt; font-weight: 700; }" +
    ".branch { margin: 0; font-size: 8.5pt; color: #444; }" +
    ".card p { line-height: 1.05; }" +
    ".card svg { flex: 0 0 auto; width: " + qrSizeMm + "mm; height: " + qrSizeMm + "mm; }" +
    ".scan { margin: 0; font-size: 9pt; }" +
    ".url { margin: 0; font-size: 7.5pt; color: #222; direction: ltr; word-break: break-all; }" +
    ".mode { margin: 0; font-size: 7pt; color: #555; max-width: 100%; overflow-wrap: anywhere; }" +
    "@page { size: A4; margin: 0; }";
  return (
    "<!DOCTYPE html><html dir=" + direction + " lang=" + locale + "><head><meta charset=utf-8>" +
    "<title>Table cards</title><style>" + style + "</style></head><body>" + sheetsHtml + "</body></html>"
  );
}
