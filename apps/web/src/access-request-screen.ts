import type { Account } from "./session.ts";
import { element, showNoAccess } from "./session-screens.ts";

export interface AccessRequestScreenOptions {
  account: Account;
  isAddressVerified: boolean;
  hasOpenRequest: boolean;
  /** True if the person clicked "Check again" and nothing changed. */
  isRecheck: boolean;
  sendRequest: () => Promise<void>;
}

/** Shows the screen for an account without access. Resolves when the person clicks "Check again". */
export function showAccessRequest(options: AccessRequestScreenOptions): Promise<void> {
  const { account, isAddressVerified, hasOpenRequest, isRecheck, sendRequest } = options;
  if (!isAddressVerified) {
    showNoAccess(account, {
      details: [
        element("p", {
          testId: "address-not-verified",
          textContent:
            "You cannot request access, because Google did not verify the address of this account. Verify the address " +
            "in your Google account. Then sign out and log in again.",
        }),
      ],
      buttons: [],
    });
    return new Promise(() => {});
  }

  return new Promise((resolve) => {
    const error = element("p", { className: "error", role: "alert", testId: "request-error" });
    const checkAgain = element("button", {
      textContent: "Check again",
      testId: "check-again",
      onclick: () => {
        // The next screen replaces this one after the check, so a second click cannot start a second check.
        checkAgain.disabled = true;
        resolve();
      },
    });
    const request = element("button", {
      className: "primary",
      textContent: "Request access",
      testId: "request-access",
      onclick: async () => {
        error.textContent = "";
        request.disabled = checkAgain.disabled = true;
        try {
          await sendRequest();
        } catch (err) {
          error.textContent = (err as Error).message;
          request.disabled = checkAgain.disabled = false;
          return;
        }
        resolve(showAccessRequest({ ...options, hasOpenRequest: true, isRecheck: false }));
      },
    });
    const state = hasOpenRequest
      ? element("p", {
          testId: "request-waiting",
          textContent: "Your request is waiting for an admin. The app sends no email, so come back later.",
        })
      : element("p", { textContent: "You can ask an admin for access." });
    showNoAccess(account, {
      details: [
        state,
        element("p", {
          className: "muted",
          role: "status",
          testId: "recheck-result",
          textContent: isRecheck ? "You do not have access yet." : "",
        }),
        error,
      ],
      buttons: hasOpenRequest ? [checkAgain] : [request, checkAgain],
    });
  });
}
