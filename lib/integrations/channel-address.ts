/** The address of a Slack or Teams channel lets whoever has it write there, so it is stored sealed (./sealed.ts). */
import { sealer } from "./sealed";

const address = sealer("platzeo:channel-address:v1", "channel");

export const canStoreAddresses = address.available;
export const sealAddress = address.seal;
export const openAddress = address.open;
