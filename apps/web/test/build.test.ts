import { fileURLToPath } from "node:url";
import { build, type Rolldown } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCAL_ACCOUNTS } from "../src/local-accounts.ts";
import { PROJECT_ID_VARIABLE } from "../src/local-project.ts";

const FIREBASE = {
  VITE_FIREBASE_API_KEY: "test-api-key",
  VITE_FIREBASE_AUTH_DOMAIN: "login.example.com",
  VITE_FIREBASE_PROJECT_ID: "demo-map-trace",
  VITE_FIREBASE_APP_ID: "test-app-id",
};
const EMULATORS = {
  VITE_AUTH_EMULATOR_URL: "http://127.0.0.1:9099",
  VITE_FIRESTORE_EMULATOR_HOST: "127.0.0.1",
  VITE_FIRESTORE_EMULATOR_PORT: "8085",
};
const FAKE_ACCOUNT_TEXTS = LOCAL_ACCOUNTS.flatMap(({ email, googleId }) => [email, googleId]);
/** Part of the address of each Firebase login request. */
const FIREBASE_TEXT = "identitytoolkit.googleapis.com";

/** The JavaScript of a production build with these variables. */
async function buildApp(env: Record<string, string>): Promise<string> {
  vi.stubEnv("NODE_ENV", "production");
  for (const name of Object.keys({ ...FIREBASE, ...EMULATORS })) vi.stubEnv(name, env[name] ?? "");
  const result = (await build({
    root: fileURLToPath(new URL("..", import.meta.url)),
    logLevel: "silent",
    build: { write: false },
  })) as Rolldown.RolldownOutput;
  return result.output.map((file) => (file.type === "chunk" ? file.code : "")).join("\n");
}

const findTexts = (code: string, texts: string[]) => texts.filter((text) => code.includes(text));

describe("the build output", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("has the login and no fake account with the Firebase variables", async () => {
    const code = await buildApp(FIREBASE);
    expect(findTexts(code, [FIREBASE_TEXT, ...Object.values(FIREBASE)])).toHaveLength(5);
    expect(findTexts(code, FAKE_ACCOUNT_TEXTS)).toEqual([]);
  });

  // Proves that the search in the test above can find the fake accounts.
  it("has the fake accounts with the emulator variables", async () => {
    expect(findTexts(await buildApp(EMULATORS), FAKE_ACCOUNT_TEXTS)).toEqual(FAKE_ACCOUNT_TEXTS);
  });

  it("cannot select a project at run time with the Firebase variables", async () => {
    expect(findTexts(await buildApp(FIREBASE), [PROJECT_ID_VARIABLE])).toEqual([]);
  });

  // Proves that the search in the test above can find the code that selects a project.
  it("can select a demo project at run time with the emulator variables", async () => {
    expect(findTexts(await buildApp(EMULATORS), [PROJECT_ID_VARIABLE])).toEqual([PROJECT_ID_VARIABLE]);
  });

  it("does not exist without variables", async () => {
    await expect(buildApp({})).rejects.toThrow("The app needs a login");
  });

  it("does not exist if a Firebase variable is missing", async () => {
    await expect(buildApp({ ...FIREBASE, VITE_FIREBASE_APP_ID: "" })).rejects.toThrow(
      "Set each of these variables",
    );
  });
});
