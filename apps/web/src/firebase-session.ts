import { initializeApp } from "firebase/app";
import {
  type Auth,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import { type Firestore, getFirestore } from "firebase/firestore/lite";
import { hasAppAccess } from "./access.ts";
import { createFirestoreApi } from "./firestore-api.ts";
import { toLoginMessage } from "./login-errors.ts";
import type { Session } from "./session.ts";
import {
  closeScreen,
  type LoginChoice,
  showLoading,
  showLogin,
  showNoAccess,
  showRetry,
} from "./session-screens.ts";

export async function openFirebaseSession(): Promise<Session> {
  showLoading();
  const local = __LOGIN_MODE__ === "emulators" ? await import("./local-login.ts") : null;
  const app = initializeApp(
    local?.LOCAL_FIREBASE_CONFIG ?? {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
    },
  );
  const auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    // Given here and not at the click, because Firebase then loads the popup code early in Safari. Safari blocks a
    // popup that opens too long after the click.
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  const db = getFirestore(app);
  // The connection must be set before the first `await`, because a stored login sends a request at once.
  local?.connectToEmulators({ auth, db });

  const choices: LoginChoice[] = [
    { id: "google", label: "Log in with Google", logIn: () => logInWithGoogle(auth) },
    ...(local?.LOCAL_ACCOUNTS ?? []).map((account) => ({
      id: account.googleId,
      label: `Local: ${account.label}`,
      logIn: () => local?.signInLocally(auth, account) ?? Promise.resolve(),
    })),
  ];
  await auth.authStateReady();
  const user = auth.currentUser ?? (await waitForLogin(auth, choices));
  reloadOnAccountChange(auth, user.uid);
  const email = user.email ?? "";
  const account = { email, signOut: () => signOut(auth) };
  await waitForAccess(db, user, account);
  closeScreen();
  return {
    api: createFirestoreApi({ db, user: { uid: user.uid, email } }),
    account,
    storageKey: (name) => `map-trace.${name}.${user.uid}`,
  };
}

async function logInWithGoogle(auth: Auth): Promise<void> {
  const provider = new GoogleAuthProvider();
  // Without this, Google picks the last account again after a sign-out.
  provider.setCustomParameters({ prompt: "select_account" });
  await signInWithPopup(auth, provider);
}

/** A login in a different tab also counts. */
function waitForLogin(auth: Auth, choices: LoginChoice[]): Promise<User> {
  showLogin({ choices, toMessage: toLoginMessage });
  return new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, (user) => {
      if (!user) return;
      stop();
      showLoading();
      resolve(user);
    });
  });
}

/**
 * Only a reload makes sure that no data of the account stays in memory. A failed token refresh does not end here:
 * Firebase keeps the user, and signs out only if the server rejects the login.
 */
function reloadOnAccountChange(auth: Auth, uid: string): void {
  onAuthStateChanged(auth, (user) => {
    if (user?.uid === uid) return;
    document.body.replaceChildren();
    // The address can hold the id of a trace of the earlier account.
    history.replaceState(null, "", "#/");
    location.reload();
  });
}

/** Never returns for an account without access. The person can only sign out or reload the page. */
async function waitForAccess(
  db: Firestore,
  user: User,
  account: NonNullable<Session["account"]>,
): Promise<void> {
  for (;;) {
    try {
      if (await hasAppAccess(db, user)) return;
    } catch (err) {
      await showRetry({ message: (err as Error).message, account });
      continue;
    }
    showNoAccess(account);
    await new Promise(() => {});
  }
}
