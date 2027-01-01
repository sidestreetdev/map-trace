/** Which login a build has. A plain text type, because the bundler can then remove the code of the other modes. */
export type LoginMode = "firebase" | "emulators";

const FIREBASE_VARIABLES = [
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_APP_ID",
];
const EMULATOR_VARIABLES = [
  "VITE_AUTH_EMULATOR_URL",
  "VITE_FIRESTORE_EMULATOR_HOST",
  "VITE_FIRESTORE_EMULATOR_PORT",
];

/** Reads the build variables. An empty variable counts as missing. Each error stops the build. */
export function resolveLoginMode(env: Record<string, string | undefined>): LoginMode {
  const isEachSet = (names: string[]) => names.every((name) => env[name]);
  const isAnySet = (names: string[]) => names.some((name) => env[name]);
  for (const names of [FIREBASE_VARIABLES, EMULATOR_VARIABLES]) {
    if (isAnySet(names) && !isEachSet(names)) {
      throw new Error(`Set each of these variables: ${names.join(", ")}.`);
    }
  }
  // Without this check, a mistake can publish a site with the fake accounts.
  if (isAnySet(FIREBASE_VARIABLES) && isAnySet(EMULATOR_VARIABLES)) {
    throw new Error("Set the VITE_FIREBASE_ variables or the emulator variables, but not both.");
  }
  if (isAnySet(FIREBASE_VARIABLES)) return "firebase";
  if (isAnySet(EMULATOR_VARIABLES)) return "emulators";
  throw new Error(
    `The app needs a login. Set each of these variables: ${FIREBASE_VARIABLES.join(", ")}. To run the app on your computer, use \`make dev\`.`,
  );
}
