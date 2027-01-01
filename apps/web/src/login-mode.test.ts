import { describe, expect, it } from "vitest";
import { resolveLoginMode } from "./login-mode.ts";

const FIREBASE = {
  VITE_FIREBASE_API_KEY: "key",
  VITE_FIREBASE_AUTH_DOMAIN: "demo-map-trace.example.com",
  VITE_FIREBASE_PROJECT_ID: "demo-map-trace",
  VITE_FIREBASE_APP_ID: "app",
};
const EMULATORS = {
  VITE_AUTH_EMULATOR_URL: "http://127.0.0.1:9099",
  VITE_FIRESTORE_EMULATOR_HOST: "127.0.0.1",
  VITE_FIRESTORE_EMULATOR_PORT: "8085",
};

describe("resolveLoginMode", () => {
  it("rejects a build without variables", () => {
    expect(() => resolveLoginMode({})).toThrow("The app needs a login");
  });

  it("rejects a build if each variable is empty", () => {
    const empty = Object.fromEntries(Object.keys(FIREBASE).map((name) => [name, ""]));
    expect(() => resolveLoginMode(empty)).toThrow("The app needs a login");
  });

  it("gives the Firebase login with the four variables", () => {
    expect(resolveLoginMode(FIREBASE)).toBe("firebase");
  });

  it("gives the local login with the emulator variables", () => {
    expect(resolveLoginMode(EMULATORS)).toBe("emulators");
  });

  it.each(Object.keys(FIREBASE))("rejects a set without %s", (name) => {
    expect(() => resolveLoginMode({ ...FIREBASE, [name]: "" })).toThrow("Set each of these variables");
  });

  it("rejects an incomplete set of emulator variables", () => {
    expect(() => resolveLoginMode({ ...EMULATORS, VITE_AUTH_EMULATOR_URL: "" })).toThrow(
      "Set each of these variables",
    );
  });

  it("rejects the Firebase variables together with the emulator variables", () => {
    expect(() => resolveLoginMode({ ...FIREBASE, ...EMULATORS })).toThrow("but not both");
  });
});
