const { BASE, filled } = require('../api');
const { reservation } = require('../samples');

const ID = { key: 'id', label: 'Reservation ID', required: true };
const NOTIFY = { key: 'notifyGuest', label: 'Email the Guest', type: 'boolean', default: 'true', helpText: 'No: the guest hears nothing about this from platzeo.' };

const create = {
  key: 'create_reservation',
  noun: 'Reservation',
  display: { label: 'Create Reservation', description: 'Books a table by the rules of the booking page. The guest gets the usual emails.' },
  operation: {
    inputFields: [
      { key: 'date', label: 'Date', required: true, helpText: 'YYYY-MM-DD' },
      { key: 'time', label: 'Time', required: true, helpText: 'HH:MM, in the time of the restaurant' },
      { key: 'partySize', label: 'Guests', type: 'integer', required: true },
      { key: 'firstName', label: 'First Name', required: true },
      { key: 'lastName', label: 'Last Name', required: true },
      { key: 'email', label: 'Email', required: true },
      { key: 'phone', label: 'Phone' },
      { key: 'occasion', label: 'Occasion' },
      { key: 'notes', label: 'Notes', type: 'text' },
      { key: 'lang', label: 'Language of the Emails', choices: { de: 'German', en: 'English' } },
      {
        key: 'idempotencyKey',
        label: 'Your Booking ID',
        helpText: 'An ID of the booking in the other system. The same ID never books twice within 24 hours.',
      },
    ],
    perform: async (z, { inputData }) => {
      const { firstName, lastName, email, phone, idempotencyKey, ...visit } = inputData;
      const response = await z.request({
        url: `${BASE}/reservations`,
        method: 'POST',
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
        body: { ...filled(visit), guest: filled({ firstName, lastName, email, phone }) },
      });
      return response.data;
    },
    sample: reservation,
  },
};

const update = {
  key: 'update_reservation',
  noun: 'Reservation',
  display: { label: 'Update Reservation', description: 'Changes the fields you fill in, and nothing else.' },
  operation: {
    inputFields: [
      ID,
      { key: 'date', label: 'Date', helpText: 'YYYY-MM-DD' },
      { key: 'time', label: 'Time', helpText: 'HH:MM' },
      { key: 'partySize', label: 'Guests', type: 'integer' },
      { key: 'status', label: 'Status', choices: { confirmed: 'Confirmed', seated: 'Seated', completed: 'Completed', no_show: 'No-show' } },
      { key: 'occasion', label: 'Occasion' },
      { key: 'notes', label: 'Notes', type: 'text' },
      NOTIFY,
    ],
    perform: async (z, { inputData }) => {
      const { id, ...changes } = inputData;
      const response = await z.request({ url: `${BASE}/reservations/${encodeURIComponent(id)}`, method: 'PATCH', body: filled(changes) });
      return response.data;
    },
    sample: reservation,
  },
};

const cancel = {
  key: 'cancel_reservation',
  noun: 'Reservation',
  display: { label: 'Cancel Reservation', description: 'Cancels a reservation, or declines a request.' },
  operation: {
    inputFields: [ID, NOTIFY],
    perform: async (z, { inputData }) => {
      const { id, notifyGuest } = inputData;
      const response = await z.request({
        url: `${BASE}/reservations/${encodeURIComponent(id)}/cancel`,
        method: 'POST',
        body: filled({ notifyGuest }),
      });
      return response.data;
    },
    sample: { ...reservation, status: 'cancelled' },
  },
};

module.exports = [create, update, cancel];
