import { describe, expect, it } from "vitest";
import { buildLocalMenuUrl, type MenuDocument } from "./menu-document";
import { buildMenuCardSheets, CARDS_PER_SHEET, withTable } from "./menu-card";

const menu: MenuDocument = {
  shop: { companyName: "El Shark", branchName: "Maadi", currencyCode: "EGP" },
  sections: [],
  generatedAt: "2026-12-12T10:00:00.000Z",
  timeZone: "Africa/Cairo",
  locale: "en",
  link: buildLocalMenuUrl({ host: "192.168.1.20", port: 3001, slug: "el-shark" }),
};

describe("the table cards", () => {
  it("deals twenty copies onto three sheets", () => {
    const sheet = buildMenuCardSheets({ menu, copies: 20 });
    expect(sheet.cards).toBe(20);
    expect(sheet.sheets).toBe(3);
    expect(sheet.emptySlots).toBe(4);
  });
  it("carries the table number in the code", () => {
    expect(withTable(menu.link, 7).url).toBe("http://192.168.1.20:3001/menu/el-shark?table=7");
    expect(withTable(menu.link, null).url).toBe(menu.link.url);
  });
  it("refuses a QR below the measured size", () => {
    expect(() => buildMenuCardSheets({ menu, copies: 1, qrSizeMm: 22 })).toThrow();
    expect(buildMenuCardSheets({ menu, copies: 1, qrSizeMm: 30 }).qrSizeMm).toBe(30);
  });
  it("prints a cut guide and the address", () => {
    const sheet = buildMenuCardSheets({ menu, copies: 1 });
    expect(sheet.html).toContain("dashed");
    expect(sheet.html).toContain("http://192.168.1.20:3001/menu/el-shark");
  });
  it("pins the code at its size so the card layout cannot shrink it", () => {
    const sheet = buildMenuCardSheets({ menu, copies: 1, qrSizeMm: 34 });
    expect(sheet.html).toContain('flex: 0 0 auto; width: 34mm');
    expect(sheet.html).toContain('width="34mm" height="34mm"');
  });
});
