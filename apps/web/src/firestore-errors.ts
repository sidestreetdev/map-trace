import { FirebaseError } from "firebase/app";
import type { FirestoreErrorCode } from "firebase/firestore/lite";
import { NoAccessError, TraceStoreError } from "./store-errors.ts";

const UNREACHABLE_MESSAGE = "The server did not answer. Check your network connection.";

const MESSAGES: Partial<Record<string, string>> = {
  // Firestore Lite gives "unknown" when the browser cannot send the request.
  unknown: UNREACHABLE_MESSAGE,
  unavailable: UNREACHABLE_MESSAGE,
  "deadline-exceeded": UNREACHABLE_MESSAGE,
  // Each request first gets a login token, and an old token needs a refresh.
  "auth/network-request-failed": UNREACHABLE_MESSAGE,
  "resource-exhausted": "The app reached its daily limit. Try again tomorrow.",
  unauthenticated: "Your login expired. Log in again.",
};

export const REJECTED_MESSAGE = "The server did not accept the change.";

/** A Firestore error is no `instanceof FirestoreError`, because its constructor sets the prototype of FirebaseError. */
const isFirestoreError = (err: unknown): err is FirebaseError & { code: FirestoreErrorCode } =>
  err instanceof FirebaseError;

/** The rules reject a change of a missing document with "permission-denied", but the server can also find it first. */
export const isRejection = (err: unknown) =>
  isFirestoreError(err) && (err.code === "permission-denied" || err.code === "not-found");

/** Gives a Firestore error a message for the user. Other errors stay as they are. */
export function toUserError(err: unknown): unknown {
  if (!isFirestoreError(err)) return err;
  if (err.code === "permission-denied") return new NoAccessError({ cause: err });
  return new TraceStoreError(MESSAGES[err.code] ?? REJECTED_MESSAGE, { cause: err });
}
