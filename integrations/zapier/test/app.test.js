/** Against a real platzeo: PLATZEO_API_URL and PLATZEO_API_KEY (see ../../README.md). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const zapier = require('zapier-platform-core');
const App = require('../index');

const run = zapier.createAppTester(App);
const authData = { apiKey: process.env.PLATZEO_API_KEY };
const inTenDays = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);

test('a wrong key is told so', async () => {
  await assert.rejects(run(App.authentication.test, { authData: { apiKey: 'plz_live_falsch' } }), /Nicht angemeldet/);
  await run(App.authentication.test, { authData });
});

test('books, finds, changes and cancels', async () => {
  const visit = {
    date: inTenDays,
    time: '19:00',
    partySize: 2,
    firstName: 'Zoe',
    lastName: 'Zapier',
    email: `zoe-${Date.now()}@platzeo-test.example`,
    phone: '',
    idempotencyKey: `zap-${Date.now()}`,
  };
  const made = await run(App.creates.create_reservation.operation.perform, { authData, inputData: visit });
  assert.equal(made.status, 'confirmed');
  const again = await run(App.creates.create_reservation.operation.perform, { authData, inputData: visit });
  assert.equal(again.id, made.id);

  const [guest] = await run(App.searches.find_guest.operation.perform, { authData, inputData: { email: visit.email } });
  assert.equal(guest.lastName, 'Zapier');
  const moved = await run(App.creates.update_reservation.operation.perform, { authData, inputData: { id: made.id, time: '18:00', notes: '' } });
  assert.equal(moved.time, '18:00');
  const [found] = await run(App.searches.find_reservation.operation.perform, { authData, inputData: { id: made.id } });
  assert.equal(found.time, '18:00');
  const gone = await run(App.creates.cancel_reservation.operation.perform, { authData, inputData: { id: made.id, notifyGuest: false } });
  assert.equal(gone.status, 'cancelled');
  const nothing = { authData, inputData: { id: '00000000-0000-4000-8000-000000000000' } };
  assert.deepEqual(await run(App.searches.find_reservation.operation.perform, nothing), []);
  await assert.rejects(
    run(App.creates.update_reservation.operation.perform, { authData, inputData: { id: made.id, status: 'seated' } }),
    /kann nicht von/,
  );
});

test('a trigger sets up its webhook, shows examples and ends it', async () => {
  const { operation } = App.triggers.reservation_created;
  const subscribeData = await run(operation.performSubscribe, { authData, targetUrl: 'https://example.com/hooks/zapier' });
  assert.ok(subscribeData.id);
  const examples = await run(operation.performList, { authData });
  assert.ok(examples.length > 0 && examples[0].reservationId);
  const [item] = await run(operation.perform, {
    authData,
    cleanedRequest: { id: 'delivery-1', event: 'reservation.created', data: { reservation: { id: 'r-1', time: '19:00' }, guest: null } },
  });
  assert.deepEqual(item, { id: 'delivery-1', reservationId: 'r-1', time: '19:00', guest: null });
  assert.deepEqual(await run(operation.performUnsubscribe, { authData, subscribeData }), { done: true });
  // Gone already, which is what unsubscribing wants.
  assert.deepEqual(await run(operation.performUnsubscribe, { authData, subscribeData }), { done: true });
  await assert.rejects(run(operation.performUnsubscribe, { authData: { apiKey: 'plz_live_falsch' }, subscribeData }), /Nicht angemeldet/);
});
