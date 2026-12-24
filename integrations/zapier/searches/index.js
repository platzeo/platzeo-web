const { BASE, filled } = require('../api');
const { guest, reservation } = require('../samples');

const findGuest = {
  key: 'find_guest',
  noun: 'Guest',
  display: { label: 'Find Guest', description: 'Finds a guest by email or phone number.' },
  operation: {
    inputFields: [
      { key: 'email', label: 'Email' },
      { key: 'phone', label: 'Phone', helpText: 'Used when there is no email. In any notation.' },
    ],
    perform: async (z, { inputData }) => {
      const { email, phone } = inputData;
      const response = await z.request({ url: `${BASE}/guests`, params: filled(email ? { email } : { phone }) });
      return response.data.guests;
    },
    sample: { ...guest, marketingConsent: false, createdAt: '2027-03-02T09:15:00.000Z' },
  },
};

const findReservation = {
  key: 'find_reservation',
  noun: 'Reservation',
  display: { label: 'Find Reservation', description: 'Finds a reservation by its ID.' },
  operation: {
    inputFields: [{ key: 'id', label: 'Reservation ID', required: true }],
    perform: async (z, { inputData }) => {
      const response = await z.request({
        url: `${BASE}/reservations/${encodeURIComponent(inputData.id)}`,
        skipThrowForStatus: true,
      });
      return response.status === 200 ? [response.data] : [];
    },
    sample: reservation,
  },
};

module.exports = [findGuest, findReservation];
