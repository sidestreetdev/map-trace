import { FirebaseError } from "firebase/app";

const NETWORK_ERROR = "auth/network-request-failed";

const MESSAGES: Record<string, string> = {
  "auth/popup-closed-by-user": "The login window closed before the login was complete. Try again.",
  "auth/popup-blocked": "The browser blocked the login window. Allow pop-ups for this site, then try again.",
  [NETWORK_ERROR]: "The login service did not answer. Check your network connection, then try again.",
  "auth/unauthorized-domain": "Login is not permitted from this web address.",
  "auth/user-disabled": "This account is disabled.",
};

function readCode(err: unknown): string {
  if (!(err instanceof FirebaseError)) return "unknown error";
  // If the popup code does not load from the server, Firebase gives an internal error with the event of the script.
  return err.customData instanceof Event ? NETWORK_ERROR : err.code;
}

/** The message for a failed login. Null if the user only opened a second login window, which replaces the first. */
export function toLoginMessage(err: unknown): string | null {
  const code = readCode(err);
  if (code === "auth/cancelled-popup-request") return null;
  return MESSAGES[code] ?? `The login failed (${code}). Try again.`;
}
