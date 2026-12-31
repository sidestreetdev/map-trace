import { doc, type Firestore, getDoc } from "firebase/firestore/lite";
import { AccessRole } from "./access-types.ts";
import { isRejection, toUserError } from "./firestore-errors.ts";

export interface LoginIdentity {
  email: string | null;
  emailVerified: boolean;
}

/** The rules use only a verified address, and compare it in lowercase. Null if the account has none. */
export const verifiedAddressOf = ({ email, emailVerified }: LoginIdentity): string | null =>
  email && emailVerified ? email.toLowerCase() : null;

/**
 * The role of this account, or null if the rules do not let it use the app. In `open` mode, an account that is not in
 * the access list is a user. A failure that says nothing about the access, such as no network, throws an error with a
 * message for the user.
 */
export async function readAccessRole(db: Firestore, identity: LoginIdentity): Promise<AccessRole | null> {
  const address = verifiedAddressOf(identity);
  if (!address) return null;
  try {
    const access = await getDoc(doc(db, "access", address));
    if (access.exists()) return access.data().role;
    const isOpenToAll = (await getDoc(doc(db, "config", "access"))).data()?.mode === "open";
    return isOpenToAll ? AccessRole.User : null;
  } catch (err) {
    if (isRejection(err)) return null;
    throw toUserError(err);
  }
}

/** True if the rules let this account use the app. This makes the same test as `hasAccess` in firestore.rules. */
export async function hasAppAccess(db: Firestore, identity: LoginIdentity): Promise<boolean> {
  return (await readAccessRole(db, identity)) !== null;
}
