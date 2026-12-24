# Make app

A Make app is built in Make's own editor (Make Developer Hub), so there is no
package here, only what goes into each part. JSON below is in the form the
editor takes.

## Connection

Type `API key`. One parameter: `apiKey`, label "API key", type `password`,
required. Communication:

```json
{
  "url": "https://www.platzeo.de/api/v1/webhooks",
  "headers": { "X-API-Key": "{{parameters.apiKey}}" },
  "response": { "error": { "message": "{{body.error}}" } }
}
```

## Base

```json
{
  "baseUrl": "https://www.platzeo.de/api/v1",
  "headers": { "X-API-Key": "{{connection.apiKey}}" },
  "response": {
    "error": { "type": "RuntimeError", "message": "[{{statusCode}}] {{body.error}}" }
  },
  "log": { "sanitize": ["request.headers.x-api-key"] }
}
```

## Webhook "Reservation events"

Type dedicated, attached. Parameter `events`, multiple select, with the event
names of https://www.platzeo.de/api-referenz#webhooks.

Attach: `POST /webhooks` with

```json
{ "name": "Make", "url": "{{webhook.url}}", "events": "{{parameters.events}}" }
```

and `"response": { "data": { "externalHookId": "{{body.id}}" } }`.
Detach: `DELETE /webhooks/{{webhook.externalHookId}}`.
Communication: `"output": "{{body}}"`.

## Modules

| Module | Type | Request | Output |
|---|---|---|---|
| Watch events | instant trigger | webhook above | `event`, `data` |
| Watch changed reservations | polling trigger | `GET /reservations?updatedSince=…`, iterate `body.reservations`, date `item.updatedAt`, id `item.id`, order ascending, page with `cursor={{body.nextCursor}}` | reservation |
| Search reservations | search | `GET /reservations` with `from`, `to`, `status`, page with `cursor` | reservation |
| Get a reservation | action | `GET /reservations/{{parameters.id}}` | reservation |
| Create a reservation | action | `POST /reservations`, header `Idempotency-Key` from an optional field | reservation |
| Update a reservation | action | `PATCH /reservations/{{parameters.id}}`, only the filled fields | reservation |
| Cancel a reservation | action | `POST /reservations/{{parameters.id}}/cancel` | reservation |
| Search guests | search | `GET /guests` with `email` or `phone`, iterate `body.guests` | guest |
| Make an API call | universal | any path below the base | `body`, `headers`, `statusCode` |

The fields of every request and answer, with their types, are in the OpenAPI
file: https://www.platzeo.de/api/v1/openapi.json.

Refused requests answer with `error` (a German sentence) and `code`. 429
carries `Retry-After`; map it to `RateLimitError`, 401 to
`InvalidAccessTokenError`, 409 to `DuplicateDataError` for
`IDEMPOTENCY_KEY_REUSED` and to `DataError` otherwise.
