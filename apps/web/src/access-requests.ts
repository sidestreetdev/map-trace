import { doc, type Firestore, getDoc, serverTimestamp, setDoc } from "firebase/firestore/lite";
import { type LoginIdentity, verifiedAddressOf } from "./access.ts";
import { isRejection, REJECTED_MESSAGE, toUserError } from "./firestore-errors.ts";

/** False for an account that cannot ask, because its address is not verified. */
export async function hasOpenAccessRequest(db: Firestore, identity: LoginIdentity): Promise<boolean> {
  const address = verifiedAddressOf(identity);
  if (!address) return false;
  try {
    return (await getDoc(doc(db, "accessRequests", address))).exists();
  } catch (err) {
    throw toUserError(err);
  }
}

/** Does nothing if the account already has an open request. */
export async function requestAccess(db: Firestore, identity: LoginIdentity): Promise<void> {
  const address = verifiedAddressOf(identity);
  if (!address) throw new Error("Only an account with a verified address can request access.");
  try {
    await setDoc(doc(db, "accessRequests", address), { createdAt: serverTimestamp() });
  } catch (err) {
    if (!isRejection(err)) throw toUserError(err);
    // The rules permit no change of a request, so they also reject a second one, for example from a different tab.
    if (!(await hasOpenAccessRequest(db, identity))) throw new Error(REJECTED_MESSAGE, { cause: err });
  }
}
