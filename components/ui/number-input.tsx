"use client";

import { useCallback, useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { Input } from "@/components/ui/input";
import { numberToText, parseNumberInput, type NumberRule } from "@/lib/number-input";

/**
 * The number field of the admin. It shows what was typed and nothing else:
 * no character is dropped, no value is moved into the allowed range, an
 * emptied field stays empty. Text that is not a valid number for the field
 * (lib/number-input.ts has the rule) gets a sentence at the field, and the
 * form is told, so that it does not send while a field is wrong.
 *
 * Two ways to hold the value:
 *
 *  - `value` / `onChange` for a form that keeps a number. `onChange` is only
 *    called with a value that passed the rule; while the text is refused the
 *    form keeps its last value and learns the reason through `onProblem`
 *    (see `useNumberProblems`). It must not send then.
 *  - `text` / `onText` for a form that keeps the text and reads it with
 *    `parseNumberInput` and the same rule when it is sent.
 *
 * By default this is the `Input` of components/ui/input.tsx with its label
 * and its message line. `bare` renders only the `<input>` with the given
 * classes, for a field that has its own label and message line (a stepper,
 * the fields of the loyalty pages).
 */

type Passed = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "defaultValue" | "onChange" | "type" | "inputMode" | "min" | "max" | "step" | "required"
>;

interface Common extends Passed, Omit<NumberRule, "required"> {
  label?: string;
  /** A message of the form or the server. The field's own message comes first. */
  error?: string;
  /** Only the `<input>`: no label, no message line. */
  bare?: boolean;
}

type AsNumber = Common & {
  value: number | null;
  /** Why the text is refused, or null when it is fine. Called when that changes. */
  onProblem: (message: string | null) => void;
  text?: undefined;
  onText?: undefined;
} & (
    | { required: true; onChange: (value: number) => void }
    | { required?: false; onChange: (value: number | null) => void }
  );

type AsText = Common & {
  text: string;
  onText: (text: string) => void;
  onProblem?: (message: string | null) => void;
  required?: boolean;
  value?: undefined;
  onChange?: undefined;
};

export type NumberInputProps = AsNumber | AsText;

export function NumberInput(props: NumberInputProps) {
  const {
    label,
    error,
    bare,
    min,
    max,
    decimals = 0,
    step,
    required,
    value,
    onChange,
    text: givenText,
    onText,
    onProblem,
    onBlur,
    ...rest
  } = props;
  const textMode = givenText !== undefined;

  const [ownText, setOwnText] = useState(() => (textMode ? "" : numberToText(value, decimals)));
  // An empty required field says so once somebody was in it, not from the start.
  const [touched, setTouched] = useState(false);
  const rule: NumberRule = { min, max, decimals, step, required };

  // A value that changes from outside (reset, saved answer) replaces the
  // text, unless the text already means that value.
  const [seen, setSeen] = useState(value);
  if (!textMode && seen !== value) {
    setSeen(value);
    const current = parseNumberInput(ownText, rule);
    if (!(current.ok && current.value === (value ?? null))) {
      setOwnText(numberToText(value, decimals));
      setTouched(false);
    }
  }

  const text = textMode ? givenText : ownText;
  const parsed = parseNumberInput(text, rule);
  const problem = parsed.ok || (parsed.problem === "empty" && !touched) ? null : parsed.message;

  // The form hears about the problem when it appears, changes or goes away,
  // also when the field leaves the screen.
  const report = useRef(onProblem);
  useEffect(() => {
    report.current = onProblem;
  });
  useEffect(() => {
    report.current?.(problem);
  }, [problem]);
  useEffect(() => () => report.current?.(null), []);

  function change(next: string) {
    setTouched(true);
    if (textMode) {
      onText?.(next);
      return;
    }
    setOwnText(next);
    const result = parseNumberInput(next, rule);
    if (result.ok) (onChange as ((value: number | null) => void) | undefined)?.(result.value);
  }

  const shared = {
    ...rest,
    type: "text" as const,
    inputMode: decimals > 0 ? ("decimal" as const) : ("numeric" as const),
    autoComplete: rest.autoComplete ?? "off",
    value: text,
    "aria-invalid": problem || error || rest["aria-invalid"] ? true : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => change(e.target.value),
    onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
      setTouched(true);
      onBlur?.(e);
    },
  };

  if (bare) return <input {...shared} />;
  return <Input {...shared} label={label} error={problem ?? error} />;
}

/** What a form says when it is sent while one of its number fields is refused. */
export const NUMBERS_REFUSED = "Nicht gespeichert. Bitte prüfen Sie die markierten Zahlenfelder.";

/**
 * The refused number fields of a form, by name. `report("cost")` is the
 * `onProblem` of the field "cost"; while `invalid` is true the form does not
 * send, and `first` names a field to lead the user to.
 */
export function useNumberProblems() {
  const [problems, setProblems] = useState<Record<string, string>>({});
  const report = useCallback(
    (name: string) => (message: string | null) => {
      setProblems((prev) => {
        if ((prev[name] ?? null) === message) return prev;
        const next = { ...prev };
        if (message === null) delete next[name];
        else next[name] = message;
        return next;
      });
    },
    [],
  );
  const names = Object.keys(problems);
  return { problems, report, invalid: names.length > 0, first: names[0] ?? null };
}
