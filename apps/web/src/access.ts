import { doc, type Firestore, getDoc } from "firebase/firestore/lite";
import { isRejection, toUserError } from "./firestore-errors.ts";

export interface LoginIdentity {
  email: string | null;
  emailVerified: boolean;
}

/**
 * True if the rules let this account use the app. This makes the same test as `hasAccess` in firestore.rules. A failure
 * that says nothing about the access, such as no network, throws an error with a message for the user.
 */
export async function hasAppAccess(db: Firestore, { email, emailVerified }: LoginIdentity): Promise<boolean> {
  if (!email || !emailVerified) return false;
  try {
    // The rules use the lowercase address as the document id.
    if ((await getDoc(doc(db, "access", email.toLowerCase()))).exists()) return true;
    return (await getDoc(doc(db, "config", "access"))).data()?.mode === "open";
  } catch (err) {
    if (isRejection(err)) return false;
    throw toUserError(err);
  }
}
