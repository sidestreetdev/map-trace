import type { AccessAdmin } from "./access-types.ts";
import { api, type TraceApi } from "./api.ts";
import { showLoadFailure } from "./session-screens.ts";

export interface Account {
  email: string;
  /** Also reloads the page, so no data of the account stays in memory. */
  signOut(): Promise<void>;
  /** Asks the server again. Throws an error with a message for the user if the server does not answer. */
  hasAccess(): Promise<boolean>;
}

/** Where the traces are, and who uses them. */
export interface Session {
  api: TraceApi;
  /** Null in a build without login. */
  account: Account | null;
  /** Null for each person who is not an admin. */
  accessAdmin: AccessAdmin | null;
  /** The `localStorage` key for a view choice that belongs to one account, such as the selection. */
  storageKey(name: string): string;
}

/** With login, this waits until the user logs in with an account that has access. */
export async function openSession(): Promise<Session> {
  if (__LOGIN_MODE__ === "none") {
    return { api, account: null, accessAdmin: null, storageKey: (name) => `map-trace.${name}` };
  }
  // The version without login must not load the Firebase code.
  const { openFirebaseSession } = await import("./firebase-session.ts").catch((err) => {
    showLoadFailure();
    throw err;
  });
  return openFirebaseSession();
}
