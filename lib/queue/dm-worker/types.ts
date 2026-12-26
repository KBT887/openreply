import {
  MetaApiError,
  RateLimitError,
  TokenExpiredError,
} from "@/lib/instagram/provider";
import { ZernioApiError } from "@/lib/zernio/client";

export const BACKOFF_DELAYS = [5 * 60 * 1000, 15 * 60 * 1000, 45 * 60 * 1000];

// How long to wait before re-checking a follow that came back false: one
// delay per re-check, each counted from the previous check.
//
// `is_user_follow_business` does not reflect a brand-new follow right away, and
// the follow gate asks people to follow and tap a button that is sitting in
// front of them — so tapping seconds after following is the normal case, not
// the exception. Rejecting on the first `false` therefore turns away the exact
// people who did what was asked, and they get told to follow an account they
// already follow.
//
// Two checks rather than one long wait: measured, a follow still read `false`
// 17 s after it happened and `true` by ~68 s. An early check catches the fast
// ones sooner; the last still covers the slow ones.
export const FOLLOW_RECHECK_DELAYS_MS = (
  process.env.FOLLOW_RECHECK_DELAYS_MS ?? "20000,40000"
)
  .split(",")
  .map(Number)
  .filter((ms) => ms > 0);

export const FOLLOW_RECHECK_TOTAL_MS = FOLLOW_RECHECK_DELAYS_MS.reduce(
  (total, ms) => total + ms,
  0
);

export const ACCOUNT_BLOCK_HOLD_MESSAGE =
  "Instagram is refusing new conversations from this account (an account-wide block, not this commenter); DM held until it lifts";

// Meta rejections that a plain-text retry cannot fix: the send was refused for
// the conversation, not for the button template. Retrying as text just burns
// the attempt and — worse — overwrites the real error with a misleading one
// ("invalid for a private reply", because the first attempt already used up the
// comment's single allowed private reply).
const NON_TEMPLATE_REJECTIONS = [
  /outside of allowed window/i,
  /invalid for a private reply/i,
  /requested user cannot be found/i,
];

export type WorkerTrackedLink = {
  slug: string;
  label: string | null;
  destinationUrl: string;
};

export type RevealAutomation = {
  dmMessage: string;
  linkButtonLabel: string | null;
  trackedLinks: WorkerTrackedLink[];
  instagramAccount: { instagramId: string };
};

export function formatError(error: unknown): string {
  if (error instanceof MetaApiError) {
    return `${error.name} ${error.code}: ${error.message}`;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Unknown error";
}

// Code 100, subcode 2534001: "the thread owner has archived or deleted this
// conversation". Instagram gives this same answer when one commenter has
// closed their DMs and when it refuses every new conversation from the account
// (observed twice for hours on a busy reel, at about 134 and 85 private replies
// an hour). recordThreadRefusal tells the two apart by counting refusals across
// commenters.
export function isThreadRefusal(error: unknown): boolean {
  return (
    error instanceof MetaApiError &&
    (error.subcode === 2534001 ||
      /thread owner has archived or deleted this conversation/i.test(error.message))
  );
}

export function isTemplateRejection(error: unknown): boolean {
  if (
    error instanceof TokenExpiredError ||
    error instanceof RateLimitError ||
    error instanceof ZernioApiError
  ) {
    return false;
  }
  // Falling back is another send: allow it only for a proven template error.
  return (
    error instanceof MetaApiError &&
    error.code === 100 &&
    /template|button/i.test(error.message) &&
    !NON_TEMPLATE_REJECTIONS.some((pattern) => pattern.test(error.message))
  );
}
