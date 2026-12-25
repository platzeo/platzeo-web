/**
 * What a guest reads while doing something themselves: a full time, the
 * waitlist, a request for a group, the calendar entry, a change of the
 * reservation. The words of the booking form itself are in lib/booking-i18n.
 */
import type { BookingLang } from "@/lib/booking-errors";

const dayText = (locale: string, options: Intl.DateTimeFormatOptions) => (date: string) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

const DE = {
  /** "29.12." */
  shortDay: dayText("de-DE", { day: "numeric", month: "numeric" }),
  /** "Sonntag, 27. Dezember 2026": wherever a guest decides about a day. */
  day: dayText("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
  uhr: (time: string) => `${time} Uhr`,
  persons: (n: number) => (n === 1 ? "1 Person" : `${n} Personen`),
  tryAgain: "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.",
  back: "Zurück",
  done: "Fertig",
  sending: "Wird gesendet…",

  area: "Bereich",
  anyArea: "Egal",
  soldOut: "ausgebucht",
  timeFull: (time: string) => `Um ${time} Uhr ist alles ausgebucht.`,
  dayFull: "An diesem Tag ist alles ausgebucht.",
  freeAround: "Noch frei:",
  nextFreeDay: (day: string) => `Nächster freier Tag: ${day}`,
  joinWaitlist: "Auf die Warteliste",

  waitlistTitle: "Auf die Warteliste",
  waitlistIntro: "Wird ein Tisch frei, meldet sich das Restaurant per E-Mail. Reserviert ist damit noch nichts.",
  from: "Frühestens",
  to: "Spätestens",
  waitlistPick: "Bitte wählen Sie, wann Sie kommen könnten",
  waitlistSend: "Eintragen",
  waitlistDoneTitle: "Sie stehen auf der Warteliste",
  waitlistDone: (email: string) => `Sobald ein Tisch frei wird, erhalten Sie eine E-Mail an ${email}. Darin nehmen Sie ihn mit einem Klick an.`,

  groupLink: (max: number) => `Mehr als ${max} Personen?`,
  groupTitle: "Anfrage für eine Gruppe",
  groupIntro: "Das Restaurant prüft Ihre Anfrage und antwortet per E-Mail.",
  message: "Nachricht",
  messagePlaceholder: "Anlass, Menü, Wünsche …",
  groupSend: "Anfrage senden",
  groupDoneTitle: "Ihre Anfrage ist unterwegs",
  groupDone: (email: string) => `Das Restaurant antwortet an ${email}.`,
  groupVerify: (email: string) => `Bitte öffnen Sie die E-Mail an ${email} und bestätigen Sie Ihre Adresse. Erst dann erhält das Restaurant Ihre Anfrage.`,
  pickTime: "Bitte Tag und Uhrzeit wählen",

  calendar: "In den Kalender",

  /** The visit as it is, while the guest chooses another. */
  soFar: (visit: string) => `Bisher: ${visit}`,
  current: "bisherige Uhrzeit",
  change: "Reservierung ändern",
  changeSave: "Änderung speichern",
  changing: "Wird geändert…",
  changeBack: "Nicht ändern",
  changed: "Ihre Reservierung ist geändert. Sie erhalten eine neue Bestätigung per E-Mail.",
  askFull: "Zu dieser Zeit ist kein Tisch frei. Sie können das Restaurant fragen, ob es trotzdem geht.",
  askByHand: "Diese Änderung muss das Restaurant bestätigen.",
  askKeeps: "Ihre jetzige Reservierung bleibt, bis das Restaurant zusagt.",
  askThenPay: (card: boolean, hours: number) =>
    `Sagt es zu, bekommen Sie einen Link per E-Mail und haben ${hours === 1 ? "eine Stunde" : `${hours} Stunden`} Zeit, ${card ? "eine Karte zu hinterlegen" : "die Anzahlung zu zahlen"}, höchstens bis zum Beginn. Sonst verfällt Ihre Reservierung.`,
  askSend: "Restaurant fragen",
  asked: (wish: string) => `Sie haben das Restaurant um eine Änderung gebeten: ${wish}. Bis zur Antwort gilt Ihre jetzige Reservierung.`,
  askWithdraw: "Anfrage zurücknehmen",

  comingQuestion: "Bitte einmal bestätigen",
  comingPersons: "So viele kommen",
  coming: "Wir kommen",
  comingDone: "Danke, das Restaurant weiß Bescheid.",
};

const EN: typeof DE = {
  shortDay: dayText("en-GB", { day: "numeric", month: "short" }),
  day: dayText("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
  uhr: (time) => time,
  persons: (n) => (n === 1 ? "1 guest" : `${n} guests`),
  tryAgain: "That did not work. Please try again.",
  back: "Back",
  done: "Done",
  sending: "Sending…",

  area: "Area",
  anyArea: "No preference",
  soldOut: "fully booked",
  timeFull: (time) => `Everything is booked at ${time}.`,
  dayFull: "Everything is booked on this day.",
  freeAround: "Still available:",
  nextFreeDay: (day) => `Next available day: ${day}`,
  joinWaitlist: "Join the waitlist",

  waitlistTitle: "Join the waitlist",
  waitlistIntro: "If a table becomes available, the restaurant will email you. This does not reserve a table yet.",
  from: "From",
  to: "Until",
  waitlistPick: "Please choose when you could come",
  waitlistSend: "Join",
  waitlistDoneTitle: "You are on the waitlist",
  waitlistDone: (email) => `As soon as a table becomes available, we will email you at ${email}. You can accept it there with one click.`,

  groupLink: (max) => `More than ${max} guests?`,
  groupTitle: "Request for a group",
  groupIntro: "The restaurant will look at your request and reply by email.",
  message: "Message",
  messagePlaceholder: "Occasion, menu, special requests …",
  groupSend: "Send request",
  groupDoneTitle: "Your request is on its way",
  groupDone: (email) => `The restaurant will reply to ${email}.`,
  groupVerify: (email) => `Please open the email sent to ${email} and confirm your address. Only then does the restaurant get your request.`,
  pickTime: "Please choose a day and a time",

  calendar: "Add to calendar",

  soFar: (visit) => `Current reservation: ${visit}`,
  current: "current time",
  change: "Change reservation",
  changeSave: "Save change",
  changing: "Saving…",
  changeBack: "Do not change",
  changed: "Your reservation has been changed. You will get a new confirmation by email.",
  askFull: "No table is available at this time. You can ask the restaurant if it can still fit you in.",
  askByHand: "The restaurant has to confirm this change.",
  askKeeps: "Your current reservation stays until the restaurant agrees.",
  askThenPay: (card, hours) =>
    `If it agrees, you get a link by email and have ${hours === 1 ? "one hour" : `${hours} hours`} to ${card ? "leave a card" : "pay the deposit"}, at the latest until the visit begins. Otherwise your reservation lapses.`,
  askSend: "Ask the restaurant",
  asked: (wish) => `You asked the restaurant for a change: ${wish}. Your current reservation stands until it replies.`,
  askWithdraw: "Withdraw request",

  comingQuestion: "Please confirm",
  comingPersons: "How many are coming",
  coming: "We are coming",
  comingDone: "Thank you, we have let the restaurant know.",
};

export type GuestTexts = typeof DE;

export const guestTexts = (lang: BookingLang): GuestTexts => (lang === "en" ? EN : DE);
