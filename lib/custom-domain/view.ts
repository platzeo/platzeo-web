import type { DomainProblem, DomainState, Trouble } from "./state";

/** What /api/admin/custom-domain answers. */
export interface CustomDomainAnswer {
  domain: {
    /** As people write it, with umlauts. */
    name: string;
    /** As DNS has it. */
    host: string;
    state: DomainState;
    problem: DomainProblem | null;
    /** Where the name leads, or what the certificate authority said. */
    detail: string | null;
    checkedAt: string | null;
    /**
     * Why an active name gets no new links. `at`: when a lost name is taken
     * off, since when its DNS servers are silent, when the certificate ends.
     */
    trouble: { kind: Trouble; at: string } | null;
    records: { type: "CNAME" | "A" | "AAAA" | "TXT"; name: string; value: string }[];
  } | null;
}
