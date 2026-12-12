import { writeFileSync } from "node:fs";
import { buildLocalMenuUrl, renderMenuHtml } from "../src/menu-html";

const html = renderMenuHtml({
  shop: { companyName: "El Shark Restaurant", branchName: "Maadi", phone: "01012345678", currencyCode: "EGP" },
  sections: [
    { name: "Hot drinks", items: [
      { name: "Tea", description: "Egyptian tea, fresh mint", pricePiasters: 1500 },
      { name: "Turkish coffee", pricePiasters: 2500 },
    ] },
  ],
  generatedAt: "2026-12-12T10:00:00.000Z",
  timeZone: "Africa/Cairo",
  locale: "en",
  link: buildLocalMenuUrl({ host: "192.168.1.20", port: 3001, slug: "el-shark" }),
  footerNote: "Thank you",
});

writeFileSync("/downloads/menu.html", html);
console.log(`wrote /downloads/menu.html ${html.length} chars`);
