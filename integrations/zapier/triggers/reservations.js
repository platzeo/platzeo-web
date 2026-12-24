const { BASE } = require('../api');
const { reservation } = require('../samples');

const unsubscribe = async (z, bundle) => {
  // 404: gone already. Every other error is thrown (api.js).
  await z.request({ url: `${BASE}/webhooks/${bundle.subscribeData.id}`, method: 'DELETE', skipThrowForStatus: true });
  return { done: true };
};

/** A trigger that sets up its own webhook in platzeo and lists real reservations as examples. */
const trigger = ({ key, noun, label, description, event, statuses }) => ({
  key,
  noun,
  display: { label, description },
  operation: {
    type: 'hook',
    performSubscribe: async (z, bundle) => {
      const response = await z.request({
        url: `${BASE}/webhooks`,
        method: 'POST',
        body: { name: `Zapier: ${label}`, url: bundle.targetUrl, events: [event] },
      });
      return response.data;
    },
    performUnsubscribe: unsubscribe,
    // The shape of the list, so that fields mapped with an example fit the
    // real thing. A changed reservation is a new item for Zapier.
    perform: async (z, bundle) => {
      const { data, id } = bundle.cleanedRequest;
      const { reservation: visit, guest, cancelledBy } = data;
      return [{ ...visit, guest, ...(cancelledBy ? { cancelledBy } : {}), reservationId: visit.id, id }];
    },
    performList: async (z) => {
      const response = await z.request({
        url: `${BASE}/reservations`,
        params: { limit: 3, updatedSince: new Date(Date.now() - 30 * 86400000).toISOString(), ...(statuses ? { status: statuses } : {}) },
      });
      return response.data.reservations.map((visit) => ({ ...visit, reservationId: visit.id }));
    },
    sample: { ...reservation, reservationId: reservation.id },
  },
});

module.exports = [
  trigger({
    key: 'reservation_created',
    noun: 'Reservation',
    label: 'New Reservation',
    description: 'Triggers when a reservation or a request comes in.',
    event: 'reservation.created',
  }),
  trigger({
    key: 'reservation_confirmed',
    noun: 'Reservation',
    label: 'Reservation Confirmed',
    description: 'Triggers when a reservation is confirmed, at once or by the restaurant.',
    event: 'reservation.confirmed',
    statuses: 'confirmed',
  }),
  trigger({
    key: 'reservation_updated',
    noun: 'Reservation',
    label: 'Reservation Changed',
    description: 'Triggers when the day, time, party size, table or notes of a reservation change.',
    event: 'reservation.updated',
  }),
  trigger({
    key: 'reservation_cancelled',
    noun: 'Reservation',
    label: 'Reservation Cancelled',
    description: 'Triggers when a reservation is cancelled or a request is declined.',
    event: 'reservation.cancelled',
    statuses: 'cancelled',
  }),
  trigger({
    key: 'reservation_completed',
    noun: 'Visit',
    label: 'Visit Completed',
    description: 'Triggers when a visit is over.',
    event: 'reservation.completed',
    statuses: 'completed',
  }),
];
