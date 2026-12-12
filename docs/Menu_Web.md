# The menu a customer scans

A customer at a table points a phone at a card and reads the menu. That is the
whole product. Everything here serves it.

## Two addresses, one document

The same menu is served at two addresses, and the difference between them is the
point:

| Address | Where it comes from | Who can open it |
|---|---|---|
| `/menu/<shop>` | the shop's own machine on the shop network | anyone on that network, always |
| `/m/<shop>` | the platform, on the public internet | anyone, but only once the feature is live for that shop |

Offline is the default case, not a fallback. The shops this is sold to open in the
morning whether or not the internet does, and a card whose code points at a public
site stops working the moment the connection does. So the local address is the
ordinary one, it needs no permission from anyone, and it is what the cards print
by default.

## The local address

The shop enters the address of its own machine once, in the setting
`catalog.menu.localAddress`, as `host:port` (for example `192.168.1.20:3001`).
Nothing probes the network to guess it: a guessed address prints a code that does
not work, and the customer is the one who finds out, at the table, in front of the
waiter. A phone cannot reach `127.0.0.1` or `localhost`, so the setting refuses
those and says why.

If the setting is empty, the local address answers `503` with the one sentence an
owner needs to fix it, rather than printing a page with a dead code on it.

## The public address

Two separate things must be true, and they are separate on purpose:

1. the platform grants the public menu to this client
   (`catalog.menu.public.enabled` at the platform layer);
2. the owner switches it on (`catalog.menu.public.enabled` at the company layer).

The platform's grant is a permission, never the value. Allowing a feature does not
switch it on for every client, and a company that stores `true` without the grant
resolves to off: the settings resolver ignores a tenant value for a gated setting
while the grant is absent, so a hand-written API call cannot buy the feature.

While either is missing, `/m/<shop>` answers `404` with the same body a shop that
does not exist gets. That is deliberate: the address should not be usable to find
out which clients the platform has sold the feature to.

The address itself comes from `PUBLIC_MENU_BASE_URL`. If it is unset the route
answers `503`, because that is a deployment fault rather than a missing menu.

## What the page is

One file. No script, no external stylesheet, no font, no CDN, no tracking pixel.
The pictures are data URIs the catalogue already holds, and an image that is only a
remote URL is left out rather than making the page depend on a network. The QR is
inline SVG, generated here, not a picture fetched from a QR service.

`cache-control: no-store` and `x-robots-tag: noindex`: a menu is generated from the
catalogue on every request, so a cached copy is a stale price list waiting to
happen, and a price list is not something to index.

The page carries the address of the mode it was served in, never the other one. A
customer who scanned a local card sees the local address; the online page shows the
public one.

## The card

Eight cards per A4 sheet: 2 by 4, 90 by 62 mm, 6 mm gutters, dashed cut guides, a
3 mm safe margin. Each card carries the table number, the shop name, the code, the
address as typeable text, and a line saying which mode the code needs.

The code prints at 34 mm with its four-module quiet zone. The floor is 30 mm
because it was measured, not chosen: a rendered sheet decoded at 30 mm and failed
at 22 mm. The builder refuses anything below the floor, and the code is pinned in
the layout (`flex: 0 0 auto`) so a tight card cannot shrink it back under the
floor. That second part was a real defect: the first render printed 20 mm codes
because the card was a flex column that shrank the code to fit its text.

The table number travels in the code as `?table=N`, so one sheet serves every
table. The number also prints on the card, because a customer should be able to
tell which card is on which table without scanning it.

On the web layer there is no local mode: the web app prints the online card only,
and only once the public menu is live for that shop.

## What is audited

Turning the public menu on or off, changing the numbering mode, and changing the
till's input mode all record a `settings.changed` audit entry: which setting, at
which branch, the value before and after, and who changed it. The trail records
what the setting changed from, not only what it became, because "numbering is now
manual" without "it used to be automatic" cannot answer the question anyone
actually asks.
