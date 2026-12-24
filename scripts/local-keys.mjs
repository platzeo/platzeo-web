/**
 * TWO_FACTOR_KEY of local development and of the test server. The same one
 * for both, because the seed encrypts the platform admin's secret for either
 * database. Public, so never use it anywhere else.
 */
export const LOCAL_TWO_FACTOR_KEY = Buffer.from("local-only-two-factor-key-0-32-b").toString("base64");
