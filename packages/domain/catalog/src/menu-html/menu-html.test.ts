import { describe, expect, it } from "vitest";
import { renderMenuHtml } from "./menu-html";
import { buildLocalMenuUrl, MenuLinkError, type MenuDocument } from "./menu-document";

const menu: MenuDocument = {
  shop: { companyName: "El Shark", currencyCode: "EGP" },
  sections: [{ name: "Drinks", items: [{ name: "Tea", pricePiasters: 1500 }] }],
  generatedAt: "2026-12-12T10:00:00.000Z",
  timeZone: "Africa/Cairo",
  locale: "en",
  link: buildLocalMenuUrl({ host: "192.168.1.20", port: 3001, slug: "el-shark" }),
};

describe("the menu page", () => {
  it("carries nothing it would have to fetch", () => {
    const html = renderMenuHtml(menu);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<link/i);
    expect(html).toMatch(/<style>/);
  });
  it("prints the price and the shop own date", () => {
    const html = renderMenuHtml(menu);
    expect(html).toContain("15.00");
    expect(html).toContain("12/12/2026");
  });
  it("escapes what came from the shop", () => {
    const html = renderMenuHtml({ ...menu, shop: { ...menu.shop, companyName: "<script>x</script>" } });
    expect(html).not.toContain("<script>x</script>");
  });
  it("carries the shared encoder QR inline", () => {
    expect(renderMenuHtml(menu)).toContain("<svg");
    expect(renderMenuHtml(menu)).toContain("34mm");
  });
});

describe("the menu link", () => {
  it("refuses loopback instead of printing a card that opens nothing", () => {
    expect(() => buildLocalMenuUrl({ host: "127.0.0.1", port: 3001, slug: "x" })).toThrow(MenuLinkError);
  });
});
