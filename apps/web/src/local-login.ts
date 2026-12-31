import { type Auth, connectAuthEmulator, GoogleAuthProvider, signInWithCredential } from "firebase/auth";
import { connectFirestoreEmulator, type Firestore } from "firebase/firestore/lite";
import type { LocalAccount } from "./local-accounts.ts";

export { LOCAL_ACCOUNTS } from "./local-accounts.ts";

/** A project id that starts with `demo-` can never reach real data. */
export const LOCAL_FIREBASE_CONFIG = {
  apiKey: "demo",
  authDomain: "localhost",
  projectId: "demo-map-trace",
};

export function connectToEmulators({ auth, db }: { auth: Auth; db: Firestore }): void {
  const { VITE_AUTH_EMULATOR_URL, VITE_FIRESTORE_EMULATOR_HOST, VITE_FIRESTORE_EMULATOR_PORT } = import.meta
    .env;
  // The warning is a bar that covers the bottom of the page. The login screen says that this is a local copy.
  connectAuthEmulator(auth, VITE_AUTH_EMULATOR_URL, { disableWarnings: true });
  connectFirestoreEmulator(db, VITE_FIRESTORE_EMULATOR_HOST, Number(VITE_FIRESTORE_EMULATOR_PORT));
}

/** The login emulator accepts plain JSON as a Google token. This needs no popup and no internet. */
export async function signInLocally(
  auth: Auth,
  { googleId, email, isVerified }: LocalAccount,
): Promise<void> {
  const token = JSON.stringify({ sub: googleId, email, email_verified: isVerified });
  await signInWithCredential(auth, GoogleAuthProvider.credential(token));
}
