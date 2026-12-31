import { FirebaseError } from "firebase/app";
import { describe, expect, it } from "vitest";
import { toLoginMessage } from "./login-errors.ts";

describe("toLoginMessage", () => {
  it.each([
    ["auth/popup-closed-by-user", "window closed"],
    ["auth/popup-blocked", "Allow pop-ups"],
    ["auth/network-request-failed", "Check your network connection"],
  ])("explains %s", (code, text) => {
    expect(toLoginMessage(new FirebaseError(code, "internal text"))).toContain(text);
  });

  it("explains that the popup code did not load", () => {
    const error = new FirebaseError("auth/internal-error", "");
    // Firebase does the same, although the type does not allow an event.
    Object.assign(error, { customData: new Event("error") });
    expect(toLoginMessage(error)).toContain("Check your network connection");
  });

  it("gives no message if a second login window replaced the first", () => {
    expect(toLoginMessage(new FirebaseError("auth/cancelled-popup-request", ""))).toBeNull();
  });

  it("names the code of an unknown failure", () => {
    expect(toLoginMessage(new FirebaseError("auth/internal-error", ""))).toBe(
      "The login failed (auth/internal-error). Try again.",
    );
  });
});
