import type { LoyaltyAccess } from "@/lib/billing/gate";
import type { StaffCardView } from "@/lib/loyalty/staff-view";

export type { LoyaltyAccess };

/** JSON of a card as the scan and the single-card route send it (dates are strings). */
type Jsonify<T> = T extends Date
  ? string
  : T extends (infer U)[]
    ? Jsonify<U>[]
    : T extends object
      ? { [K in keyof T]: Jsonify<T[K]> }
      : T;

export type CardView = Jsonify<StaffCardView>;
export type RewardOption = CardView["rewards"][number];

export interface ProgramMeta {
  /** What the add-on allows right now. */
  access: LoyaltyAccess;
  /** Whether this server can produce wallet passes. */
  wallet: { apple: boolean; google: boolean };
  /** Address of the public sign-up page. */
  signupUrl: string;
}

export interface Program {
  id: string;
  slug: string;
  active: boolean;
  mode: "stamp" | "points";
  stampsRequired: number;
  pointsPerVisit: number;
  rewardTitle: string;
  rewardDescription: string | null;
  terms: string | null;
  expiryMonths: number | null;
  primaryColor: string | null;
  logoUrl: string | null;
  heroUrl: string | null;
  cardSequence: number;

  earnMode: "manual" | "auto_on_reservation" | "auto_on_completed";
  earnCooldownMinutes: number;
  minSpendCents: number;
  pointsPerEuro: string | null;
  maxEarnPerDay: number;
  welcomeBonus: number;
  birthdayBonus: number;

  rewardAutoRedeem: boolean;
  rewardResetsProgress: boolean;
  rewardPointsCost: number;

  signupPublic: boolean;
  signupRequirePhone: boolean;
  signupRequireBirthday: boolean;
  signupConsentText: string | null;
  signupWelcomeMessage: string | null;

  inactivityMonths: number | null;
  remindBeforeExpiryDays: number;
  notifyOnReward: boolean;
  notifyOnEarn: boolean;

  cardHeroMessage: string | null;
  passTextColor: string | null;
  passBackPhone: boolean;
  passBackWebsite: boolean;
  passBackInstagram: boolean;
  passExtraInfo: string | null;

  unitNameSingular: string | null;
  unitNamePlural: string | null;

  meta: ProgramMeta;
}

export interface Reward {
  id: string;
  title: string;
  description: string | null;
  kind: "threshold" | "points_cost" | "coupon";
  cost: number;
  couponCode: string | null;
  couponType: "percent" | "fixed_cents" | "free_item" | "custom" | null;
  couponValue: number;
  maxRedemptions: number | null;
  maxPerCard: number;
  validFrom: string | null;
  validUntil: string | null;
  active: boolean;
  sortOrder: number;
  imageUrl: string | null;
}

export type CardStatus = "active" | "blocked" | "expired";

/** A row of the card list. Contact data and the QR token are null without `loyalty.export`. */
export interface CardRow {
  id: string;
  cardNumber: string;
  qrToken: string | null;
  stampCount: number;
  pointsBalance: number;
  redeemedCount: number;
  status: CardStatus;
  effectiveStatus: CardStatus;
  issuedAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  adminNotes: string | null;
  guestId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  hasAccount: boolean;
}

export const STATUS_LABEL: Record<CardStatus, string> = {
  active: "Aktiv",
  blocked: "Gesperrt",
  expired: "Abgelaufen",
};

/** Numbers about the whole programme, whatever the list is filtered by. */
export interface CardCounts {
  all: number;
  active: number;
  blocked: number;
  expired: number;
  /** Cards with a balance above 0 in the programme's current mode. */
  withBalance: number;
}

/** One page of the card list (GET /api/admin/loyalty/cards). */
export interface CardList {
  cards: CardRow[];
  /** Cards that match search and status. */
  total: number;
  limit: number;
  offset: number;
  counts: CardCounts;
}
