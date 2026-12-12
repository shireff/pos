import { writeFileSync } from "node:fs";
import { buildLocalMenuUrl, type MenuDocument } from "../src/menu-html";
import { buildMenuCardSheets } from "../src/menu-html/menu-card";

const menu: MenuDocument = {
  shop: { companyName: "El Shark Restaurant", currencyCode: "EGP" },
  sections: [],
  generatedAt: "2026-12-12T10:00:00.000Z",
  timeZone: "Africa/Cairo",
  locale: "en",
  link: buildLocalMenuUrl({ host: "192.168.1.20", port: 3001, slug: "el-shark" }),
};
const sheet = buildMenuCardSheets({ menu, copies: 8, tables: [1,2,3,4,5,6,7,8] });
writeFileSync("/downloads/menu-cards.html", sheet.html);
console.log(sheet.cards);
