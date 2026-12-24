const guest = {
  id: '0d9c8b7a-6f5e-4d3c-9b2a-1f0e9d8c7b6a',
  firstName: 'Anna',
  lastName: 'Beispiel',
  email: 'anna.beispiel@example.com',
  phone: '+49 30 1234567',
};

const reservation = {
  id: '3a4b5c6d-7e8f-4a1b-9c2d-3e4f5a6b7c8d',
  revision: 1,
  status: 'confirmed',
  date: '2027-04-20',
  time: '19:30',
  partySize: 4,
  durationMinutes: 120,
  tables: [{ id: '5f0c2f6e-9d1b-4c1e-8a57-2b1f0c3d4e5f', name: 'Tisch 4' }],
  source: 'online',
  occasion: 'Geburtstag',
  notes: 'Bitte ein Tisch am Fenster.',
  customFields: [],
  createdAt: '2027-04-15T14:30:00.000Z',
  updatedAt: '2027-04-15T14:30:00.000Z',
  guest,
};

module.exports = { guest, reservation };
