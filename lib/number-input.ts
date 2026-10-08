/**
 * The one rule for a number typed into a field of the admin
 * (components/ui/number-input.tsx shows it, forms check with it before they
 * send).
 *
 * What was typed is read as it stands: nothing is cut, rounded or moved into
 * the allowed range. Text that is not a valid number for the field is refused
 * with a German sentence for the field.
 *
 * Accepted:
 *  - digits ("120"), with blanks around them,
 *  - German grouping points in the whole part ("1.000", "1.000.000"),
 *  - in a field with decimals the German comma ("12,5", "1.250,50") and a
 *    single point when it cannot be a grouping point ("12.5", "12.50"),
 *  - a minus in front only where the field allows numbers below zero.
 *
 * Refused: a sign where none is allowed, a decimal in a whole-number field,
 * more decimals than the field takes, anything that is not a number
 * ("1e3", "12a", "1,2,3"), a number below the minimum or above the maximum,
 * and an empty field where a value is required. "1.500" in a field with
 * decimals can mean 1500 or 1,5 and is refused with both spellings offered.
 */

export interface NumberRule {
  /** Smallest value the field takes. Below zero allows a minus sign. */
  min?: number;
  /** Largest value the field takes. */
  max?: number;
  /** Digits after the comma the field takes; 0 or missing: whole numbers. */
  decimals?: number;
  /** An empty field is refused. Without it an empty field means "no value". */
  required?: boolean;
  /** The value has to be a multiple of this (whole-number fields). */
  step?: number;
}

export type NumberProblem =
  | "empty"
  | "sign"
  | "decimal"
  | "decimals"
  | "ambiguous"
  | "format"
  | "min"
  | "max"
  | "step";

export type NumberParse =
  /** `value` is null for an empty field that may stay empty. */
  | { ok: true; value: number | null }
  | { ok: false; problem: NumberProblem; message: string };

const DE = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 6 });

/** A number as the admin writes it: "1.000.000", "12,5". */
export function formatNumberDe(n: number): string {
  return DE.format(n);
}

/** The text a field shows for a stored value: plain digits, a comma for decimals, no grouping. */
export function numberToText(value: number | null | undefined, decimals = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  if (decimals > 0) return value.toFixed(decimals).replace(".", ",");
  return String(value);
}

// "0.500" is not a grouped number.
const GROUPED = /^[1-9]\d{0,2}(\.\d{3})+$/;
const DIGITS = /^\d+$/;

function refuse(problem: NumberProblem, message: string): NumberParse {
  return { ok: false, problem, message };
}

function rangeMessage(rule: NumberRule): string {
  const { min, max } = rule;
  if (min !== undefined && max !== undefined) {
    return `Bitte eine Zahl von ${formatNumberDe(min)} bis ${formatNumberDe(max)} eingeben.`;
  }
  if (min !== undefined) return `Bitte mindestens ${formatNumberDe(min)} eingeben.`;
  return `Bitte höchstens ${formatNumberDe(max ?? 0)} eingeben.`;
}

/** Reads the text of a number field under the field's rule. */
export function parseNumberInput(text: string, rule: NumberRule = {}): NumberParse {
  const decimals = rule.decimals ?? 0;
  const raw = text.trim();

  if (raw === "") {
    return rule.required ? refuse("empty", "Bitte eine Zahl eingeben.") : { ok: true, value: null };
  }

  let body = raw;
  let negative = false;
  const sign = /^[+\-−–]/.exec(body)?.[0];
  if (sign) {
    const mayBeNegative = rule.min !== undefined && rule.min < 0;
    if (sign === "+" || !mayBeNegative) {
      return refuse(
        "sign",
        mayBeNegative
          ? "Bitte die Zahl ohne Pluszeichen eingeben."
          : "Bitte eine Zahl ohne Vorzeichen eingeben. Negative Werte sind hier nicht möglich.",
      );
    }
    negative = true;
    body = body.slice(1).trim();
  }

  const notANumber = () =>
    refuse(
      "format",
      decimals > 0
        ? "Bitte eine Zahl eingeben, zum Beispiel 12,50."
        : "Bitte eine ganze Zahl nur aus Ziffern eingeben.",
    );

  if (!/^[\d.,]+$/.test(body) || !/\d/.test(body)) return notANumber();

  const commas = body.split(",").length - 1;
  const points = body.split(".").length - 1;
  let whole: string;
  let fraction = "";

  if (commas > 1) return notANumber();
  if (commas === 1) {
    // German spelling: the comma is the decimal sign, points group thousands.
    const [left, right] = body.split(",");
    if (!(DIGITS.test(left) || GROUPED.test(left)) || !DIGITS.test(right)) return notANumber();
    whole = left.replace(/\./g, "");
    fraction = right;
  } else if (points === 0) {
    whole = body;
  } else if (GROUPED.test(body)) {
    // "1.500": one thousand five hundred in German. Where the field takes
    // decimals, one point may as well be meant as the decimal sign.
    if (decimals > 0 && points === 1) {
      const [left, right] = body.split(".");
      const asThousands = `${left}${right}`;
      const asDecimal = `${left},${right.replace(/0+$/, "") || "0"}`;
      return refuse(
        "ambiguous",
        `„${body}“ ist nicht eindeutig. Bitte schreiben Sie ${asThousands} oder ${asDecimal}.`,
      );
    }
    whole = body.replace(/\./g, "");
  } else if (points === 1) {
    const [left, right] = body.split(".");
    if (!DIGITS.test(left) || !DIGITS.test(right)) return notANumber();
    whole = left;
    fraction = right;
  } else {
    return notANumber();
  }

  if (fraction !== "") {
    if (decimals === 0) return refuse("decimal", "Bitte eine ganze Zahl eingeben, ohne Komma.");
    if (fraction.length > decimals) {
      return refuse(
        "decimals",
        decimals === 1
          ? "Bitte höchstens eine Stelle nach dem Komma eingeben."
          : `Bitte höchstens ${decimals} Stellen nach dem Komma eingeben.`,
      );
    }
  }

  const magnitude = Number(fraction === "" ? whole : `${whole}.${fraction}`);
  if (!Number.isFinite(magnitude) || magnitude > Number.MAX_SAFE_INTEGER) {
    return rule.max !== undefined ? refuse("max", rangeMessage(rule)) : refuse("max", "Diese Zahl ist zu groß.");
  }
  // "-0" is 0.
  const value = negative && magnitude !== 0 ? -magnitude : magnitude;

  if (rule.min !== undefined && value < rule.min) return refuse("min", rangeMessage(rule));
  if (rule.max !== undefined && value > rule.max) return refuse("max", rangeMessage(rule));
  if (rule.step !== undefined && rule.step > 0 && decimals === 0) {
    const base = rule.min !== undefined && rule.min % rule.step !== 0 ? rule.min : 0;
    if ((value - base) % rule.step !== 0) {
      return refuse("step", `Bitte in Schritten von ${formatNumberDe(rule.step)} eingeben.`);
    }
  }
  return { ok: true, value };
}

/** The sentence for the field, or null when the text is fine. */
export function numberProblem(text: string, rule: NumberRule = {}): string | null {
  const parsed = parseNumberInput(text, rule);
  return parsed.ok ? null : parsed.message;
}

/**
 * The value of a field that passed the rule, or null: for a form that reads
 * its number fields when it is sent (`ok` tells an empty optional field from
 * a refused one).
 */
export function numberValue(text: string, rule: NumberRule = {}): number | null {
  const parsed = parseNumberInput(text, rule);
  return parsed.ok ? parsed.value : null;
}
