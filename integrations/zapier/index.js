const { version: platformVersion } = require('zapier-platform-core');
const { version } = require('./package.json');
const { BASE, addKey, explainErrors } = require('./api');

const byKey = (list) => Object.fromEntries(list.map((item) => [item.key, item]));

module.exports = {
  version,
  platformVersion,
  authentication: {
    type: 'custom',
    fields: [
      {
        key: 'apiKey',
        label: 'API Key',
        type: 'password',
        required: true,
        helpText:
          'In platzeo open Einstellungen, Verbindungen, [API-Schlüssel](https://www.platzeo.de/admin/settings/api-keys) and create a key with the permissions for reservations, guests and webhooks.',
      },
    ],
    test: async (z) => (await z.request({ url: `${BASE}/webhooks` })).data,
    connectionLabel: 'platzeo',
  },
  beforeRequest: [addKey],
  afterResponse: [explainErrors],
  triggers: byKey(require('./triggers/reservations')),
  creates: byKey(require('./creates/reservations')),
  searches: byKey(require('./searches')),
};
