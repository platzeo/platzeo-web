/** The part of ical.js the tests use. */
type Component = {
  getAllSubcomponents(name: string): Component[];
  getFirstPropertyValue(name: string): unknown;
};
declare const ICAL: {
  parse(text: string): unknown;
  Component: new (parsed: unknown) => Component;
  Event: new (component: Component) => {
    uid: string;
    summary: string;
    description: string | null;
    startDate: { toJSDate(): Date };
    endDate: { toJSDate(): Date };
  };
};
export default ICAL;
