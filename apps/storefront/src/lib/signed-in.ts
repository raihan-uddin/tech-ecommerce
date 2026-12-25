// "A customer is signed in on this browser" (issue 788): a flag cookie the header reads in the
// browser, so cached pages stay the same HTML for every visitor. It holds no name, id or token
// (the session is the httpOnly AUTH_COOKIE) and grants nothing: a forged flag only changes the
// header label, and /account still asks the backend. Set on sign-in, cleared on sign-out and on
// the login page (where every ended or rejected session lands).
export const SIGNED_IN_COOKIE = "tn_signed_in";

/**
 * "An account was just made on this browser" (issue 2111): the page after sign-up says so once and
 * deletes it. The value is "email" when an address was given (a confirmation link is on its way),
 * "1" otherwise; nothing about the customer.
 */
export const SIGNED_UP_COOKIE = "tn_signed_up";
