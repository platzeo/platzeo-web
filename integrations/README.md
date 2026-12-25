# Integrations

Packages for other systems. The automation tools (`n8n`, `zapier`, `make`) use
the public API (`/api/v1`) with an API key and its webhooks. `joomla` and
`typo3` put the booking form into a website. None of them is in a public
directory yet, and none is part of the app: they are left out of its
TypeScript project and its lint.

| Folder | What it is | Check |
|---|---|---|
| `n8n` | Community node `n8n-nodes-platzeo` | `npm install && npm run lint && npm run build` |
| `zapier` | Zapier app definition | `npm install && npm test && npx zapier-platform validate --without-style` |
| `joomla` | Content plugin for Joomla 6: `{platzeo}` becomes the booking form | Install the zip, see below |
| `typo3` | Extension for TYPO3 13.4 and 14.3 with the content element "platzeo Reservierung" | Install it, see below |
| `make` | Description of the Make app, built by hand in Make's editor | |

`listing.md` in each folder has the texts for the directory, in German and
English.

The key needs `api.reservations.read`, `api.reservations.write`,
`api.guests.read` and `api.webhooks.manage`.

`npm test` in `zapier` talks to a real server. It needs `PLATZEO_API_URL`
(for example `http://localhost:3200/api/v1`, the test server) and
`PLATZEO_API_KEY` of a restaurant that can be booked.

## Joomla and TYPO3

Both are under GPL-2.0-or-later, as the two systems ask for. The help articles
offer them as downloads from `public/`. After a change raise the version
(`platzeo.xml` and `public/platzeo-joomla.xml`, where Joomla sites look for
updates, or `ext_emconf.php` and the file name, which TYPO3 reads the version
from), commit, and build the files from the commit:

```sh
git archive --format=zip -o public/platzeo-joomla.zip HEAD:integrations/joomla/plg_content_platzeo
git archive --format=zip -o public/platzeo_booking_1.0.0.zip HEAD:integrations/typo3/platzeo_booking
```
