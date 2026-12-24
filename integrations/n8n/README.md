# n8n-nodes-platzeo

n8n nodes for [platzeo](https://www.platzeo.de), the reservation system for restaurants.

- **platzeo**: get, create, update and cancel reservations, find a guest by email or phone
- **platzeo Trigger**: starts a workflow when a reservation is made, changed or cancelled, a guest signs up for an event, books an activity or collects a stamp

## Credentials

Create a key in platzeo under *Einstellungen, Verbindungen, API-Schlüssel*. The nodes need these permissions:

- `api.reservations.read` and `api.reservations.write` for reservations
- `api.guests.read` for guests, and to see email and phone on reservations
- `api.webhooks.manage` for the trigger

The trigger sets up its own webhook when you activate the workflow and removes it when you deactivate it. Every call is checked by its signature.

## Reference

https://www.platzeo.de/api-referenz
