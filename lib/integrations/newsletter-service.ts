import type { NewsletterKind } from "./services";
import { brevo } from "./brevo";
import { cleverreach } from "./cleverreach";
import { mailchimp } from "./mailchimp";

/** What the restaurant enters, by field name. */
export type Credentials = Record<string, string>;
export type Choice = { id: string; name: string };

/** What can be chosen after the key was checked. `problem`: why nobody can be sent there yet. */
export type Choices = { lists: Choice[]; templates?: Choice[]; problem?: string };

export type NewsletterPerson = { email: string; firstName: string; lastName: string };

/** Somebody who gets the newsletter no more. `email` in small letters; `listId` null: whatever list they were on. */
export type Unsubscribed = { email: string; at: Date; listId: string | null };

export interface NewsletterService {
  /** The fields of the key, all required. */
  fields: readonly string[];
  /** Throws a ServiceError when the key does not work. */
  check(credentials: Credentials): Promise<void>;
  choices(credentials: Credentials): Promise<Choices>;
  /**
   * Asks the service for its double opt-in mail to this person. Somebody who
   * gets the newsletter already is left alone. Returns the list.
   */
  send(credentials: Credentials, settings: Record<string, string>, person: NewsletterPerson, returnUrl: string): Promise<string>;
  /**
   * Off the list; `erased`: the person's data there goes too. Fine when the
   * service does not know the address. `listId` is what `send` returned, null
   * when it never did.
   */
  takeBack(
    credentials: Credentials,
    settings: Record<string, string>,
    contact: { email: string; listId: string | null },
    erased: boolean,
  ): Promise<void>;
  /**
   * Who unsubscribed after `since`, null: ever. Asks for the chosen list and
   * for `lists`, the ones `send` returned earlier. Throws when the answer is
   * not complete.
   */
  unsubscribed(credentials: Credentials, settings: Record<string, string>, lists: string[], since: Date | null): Promise<Unsubscribed[]>;
}

export const NEWSLETTER_SERVICES: Record<NewsletterKind, NewsletterService> = { brevo, mailchimp, cleverreach };
