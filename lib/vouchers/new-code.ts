import { randomBytes } from "node:crypto";
import { CODE_ALPHABET, CODE_LENGTH } from "./code";

/** 5 bits a letter from the random source of the system: as good as the alphabet allows. */
export const newCode = (): string => Array.from(randomBytes(CODE_LENGTH), (byte) => CODE_ALPHABET[byte & 31]).join("");
