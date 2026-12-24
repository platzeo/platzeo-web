# Integrations

Packages that connect platzeo with other automation tools. All of them use
the public API (`/api/v1`) with an API key and its webhooks. None of them is
published yet, and none is part of the app: they are left out of its
TypeScript project and its lint.

| Folder | What it is | Check |
|---|---|---|
| `n8n` | Community node `n8n-nodes-platzeo` | `npm install && npm run lint && npm run build` |
| `zapier` | Zapier app definition | `npm install && npm test && npx zapier-platform validate --without-style` |
| `make` | Description of the Make app, built by hand in Make's editor | |

`listing.md` in each folder has the texts for the directory, in German and
English.

The key needs `api.reservations.read`, `api.reservations.write`,
`api.guests.read` and `api.webhooks.manage`.

`npm test` in `zapier` talks to a real server. It needs `PLATZEO_API_URL`
(for example `http://localhost:3200/api/v1`, the test server) and
`PLATZEO_API_KEY` of a restaurant that can be booked.
