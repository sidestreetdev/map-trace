import type { Account } from "./session.ts";

export interface LoginChoice {
  id: string;
  label: string;
  logIn(): Promise<void>;
}

const content = () => document.querySelector("#panel-content") as HTMLElement;

/** The parts of a screen. Text goes in as text, so an address cannot add HTML. */
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<HTMLElementTagNameMap[K]> & { testId?: string },
  children: Node[] = [],
): HTMLElementTagNameMap[K] {
  const { testId, ...rest } = properties;
  const node = Object.assign(document.createElement(tag), rest);
  if (testId) node.dataset.testid = testId;
  node.append(...children);
  return node;
}

/** Shows a screen in place of the map and the trace list. */
function showScreen(testId: string, children: Node[]): void {
  document.body.dataset.screen = testId;
  content().replaceChildren(element("div", { className: "screen", testId }, children));
}

/** Gives the page back to the map and the trace list. */
export function closeScreen(): void {
  delete document.body.dataset.screen;
  content().replaceChildren(element("p", { className: "muted", textContent: "Loading map…" }));
}

export function showLoading(): void {
  showScreen("loading-screen", [element("p", { className: "muted", textContent: "Loading…" })]);
}

export function showLogin({
  choices,
  toMessage,
}: {
  choices: LoginChoice[];
  /** Null if the failure needs no message. */
  toMessage: (err: unknown) => string | null;
}): void {
  const error = element("p", { className: "error", testId: "login-error", role: "alert" });
  const buttons = choices.map(({ id, label, logIn }, index) =>
    element("button", {
      className: index === 0 ? "primary" : "",
      textContent: label,
      testId: `login-${id}`,
      onclick: async () => {
        error.textContent = "";
        try {
          await logIn();
        } catch (err) {
          error.textContent = toMessage(err) ?? error.textContent;
        }
      },
    }),
  );
  showScreen("login-screen", [
    element("h1", { textContent: "map-trace" }),
    element("p", { textContent: "Log in to see and save your traces." }),
    ...buttons,
    error,
  ]);
}

function signOutButton(account: Account): HTMLButtonElement {
  return element("button", { textContent: "Sign out", testId: "sign-out", onclick: () => account.signOut() });
}

export function showNoAccess(account: Account): void {
  showScreen("no-access-screen", [
    element("h1", { textContent: "No access" }),
    element("p", {}, [
      new Text("You are logged in as "),
      element("strong", {
        textContent: account.email || "an account without an address",
        testId: "account-email",
      }),
      new Text(". This account does not have access to map-trace."),
    ]),
    element("p", { className: "muted", textContent: "If you get access later, reload this page." }),
    // The button to request access goes in this row.
    element("div", { className: "row" }, [signOutButton(account)]),
  ]);
}

/** Resolves when the user clicks "Try again". */
export function showRetry({ message, account }: { message: string; account: Account }): Promise<void> {
  return new Promise((resolve) => {
    showScreen("retry-screen", [
      element("h1", { textContent: "map-trace could not load" }),
      element("p", { className: "error", role: "alert", textContent: message }),
      element("div", { className: "row" }, [
        element("button", {
          className: "primary",
          textContent: "Try again",
          testId: "retry",
          onclick: () => {
            showLoading();
            resolve();
          },
        }),
        signOutButton(account),
      ]),
    ]);
  });
}

/** A part of the app did not load. Only a reload can load it. */
export function showLoadFailure(): void {
  showScreen("load-failure-screen", [
    element("h1", { textContent: "map-trace could not load" }),
    element("p", { className: "error", role: "alert", textContent: "Check your network connection." }),
    element("button", { className: "primary", textContent: "Reload", onclick: () => location.reload() }),
  ]);
}

/** Shows who is logged in, above the trace list and the editor. */
export function showAccountBar({ email, onSignOut }: { email: string; onSignOut: () => void }): void {
  content().before(
    element("div", { className: "bar account", testId: "account-bar" }, [
      element("span", {
        className: "muted account-email",
        textContent: email,
        title: email,
        testId: "account-email",
      }),
      element("button", {
        className: "link",
        textContent: "Sign out",
        testId: "sign-out",
        onclick: onSignOut,
      }),
    ]),
  );
}
