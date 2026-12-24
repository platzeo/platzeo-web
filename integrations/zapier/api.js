// The base is only another one in the tests.
const BASE = process.env.PLATZEO_API_URL || 'https://www.platzeo.de/api/v1';

/** Fields that were left empty are not sent. */
const filled = (fields) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== null && value !== ''));

const addKey = (request, z, bundle) => {
  if (bundle.authData.apiKey) request.headers['X-API-Key'] = bundle.authData.apiKey;
  return request;
};

/** platzeo explains every refusal in one sentence; that is what the user of the Zap sees. */
const explainErrors = (response, z) => {
  // A 404 that the request wants to see for itself; other errors still count.
  if (response.status < 400 || (response.status === 404 && response.skipThrowForStatus)) return response;
  const { error, code } = response.json || {};
  if (response.status === 401) throw new z.errors.Error(error || 'The API key is not valid any more.', 'AuthenticationError', 401);
  if (response.status === 429) throw new z.errors.ThrottledError(error || 'Too many requests', Number(response.getHeader('retry-after')) || 60);
  throw new z.errors.Error(error || `platzeo answered with ${response.status}`, code || 'ApiError', response.status);
};

module.exports = { BASE, filled, addKey, explainErrors };
