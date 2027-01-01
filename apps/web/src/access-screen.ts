import type { AccessRequest, AccessRequestPage } from "./access-types.ts";
import { type AccessAccount, type AccessAdmin, AccessConflictError, AccessRole } from "./access-types.ts";
import { element } from "./session-screens.ts";

/** The address of the screen. The app opens it only for an admin. */
export const ACCESS_HASH = "#/access";

enum ConfirmedAction {
  MakeAdmin = "make-admin",
  Remove = "remove",
}

interface ScreenData {
  requests: AccessRequest[];
  /** All open requests, also those that are not loaded. */
  requestCount: number;
  loadNext: AccessRequestPage["loadNext"];
  accounts: AccessAccount[];
}

export interface AccessView {
  /** Shows the screen in `panel`. */
  show(panel: HTMLElement): Promise<void>;
  /** Shows the number of open requests in the link. Reads it one time at most. If the read fails, no number shows. */
  loadRequestCountOnce(): Promise<void>;
}

const CONFIRMATIONS: Record<ConfirmedAction, { toQuestion: (email: string) => string; button: string }> = {
  [ConfirmedAction.MakeAdmin]: {
    toQuestion: (email) =>
      `Make ${email} an admin? An admin controls the access list: they can add and remove accounts, and make ` +
      "other people admins.",
    button: "Make admin",
  },
  [ConfirmedAction.Remove]: {
    toQuestion: (email) =>
      `Remove ${email}? This person then cannot use the app or open their own traces. Their traces stay in the ` +
      "database. If you add the address again, they can open them again.",
    button: "Remove",
  },
};

const button = (textContent: string, testId: string, onclick: () => void, className = "") =>
  element("button", { type: "button", textContent, testId, onclick, className });

/** Adds the link to the account bar. */
export function createAccessView({
  admin,
  onOpen,
  onClose,
}: {
  admin: AccessAdmin;
  onOpen: () => void;
  onClose: () => void;
}): AccessView {
  const link = button("Access", "access-link", onOpen, "link");
  document.querySelector("[data-testid=account-bar] [data-testid=sign-out]")?.before(link);
  let isCountRequested = false;
  let isCountShown = false;

  function showCount(count: number): void {
    isCountShown = true;
    link.textContent = count > 0 ? `Access (${count})` : "Access";
    link.title = count > 0 ? `Open access requests: ${count}` : "";
  }

  return {
    show: (panel) => showAccessScreen({ panel, admin, onClose, onCount: showCount }),
    loadRequestCountOnce: async () => {
      if (isCountRequested || isCountShown) return;
      isCountRequested = true;
      const count = await admin.countRequests().catch(() => 0);
      // The screen can show a newer number during the read.
      if (!isCountShown) showCount(count);
    },
  };
}

async function showAccessScreen({
  panel,
  admin,
  onClose,
  onCount,
}: {
  panel: HTMLElement;
  admin: AccessAdmin;
  onClose: () => void;
  onCount: (count: number) => void;
}): Promise<void> {
  let data: ScreenData | null = null;
  let confirming: { action: ConfirmedAction; email: string } | null = null;

  const status = element("p", { className: "notice", role: "status", testId: "access-status" });
  const error = element("p", { className: "error", role: "alert", testId: "access-error" });
  const lists = element("div", { className: "screen" }, [
    element("p", { className: "muted", textContent: "Loading…" }),
  ]);
  const address = element("input", {
    type: "text",
    inputMode: "email",
    autocomplete: "off",
    spellcheck: false,
    testId: "access-address",
  });
  const form = element(
    "form",
    {
      className: "access-form",
      onsubmit: (e) => {
        e.preventDefault();
        run("Could not add the account", async () => {
          const account = await admin.add(address.value);
          dropRequest(account.email);
          putAccount(account);
          address.value = "";
          return `${account.email} has access now.`;
        });
      },
    },
    [
      element("label", { className: "field" }, [new Text("Add an address"), address]),
      element("button", { type: "submit", textContent: "Add", testId: "access-add" }),
    ],
  );
  // A disabled fieldset disables all controls in it, so two decisions cannot run at the same time.
  const controls = element("fieldset", { className: "screen access" }, [lists, form]);

  panel.replaceChildren(
    element("header", { className: "bar" }, [
      element("h1", { textContent: "Access" }),
      button("Back to traces", "access-back", onClose),
    ]),
    status,
    error,
    controls,
  );

  function dropRequest(email: string): void {
    if (!data?.requests.some((r) => r.email === email)) return;
    data.requests = data.requests.filter((r) => r.email !== email);
    data.requestCount--;
  }

  function putAccount(account: AccessAccount): void {
    if (data) data.accounts = [...data.accounts.filter((a) => a.email !== account.email), account];
  }

  async function load(): Promise<void> {
    const [page, accounts] = await Promise.all([admin.loadRequests(), admin.loadAccounts()]);
    // A page that is not full has all requests, so the count needs a read only for a full page.
    const requestCount = page.loadNext ? await admin.countRequests() : page.requests.length;
    data = { ...page, requestCount, accounts };
  }

  async function loadNextPage(): Promise<string> {
    if (!data?.loadNext) return "";
    const page = await data.loadNext();
    const known = new Set(data.requests.map((r) => r.email));
    data.requests = [...data.requests, ...page.requests.filter((r) => !known.has(r.email))];
    data.loadNext = page.loadNext;
    data.requestCount = page.loadNext
      ? Math.max(data.requestCount, data.requests.length)
      : data.requests.length;
    return "";
  }

  /** Runs one action at a time. `action` gives the message for a success. */
  async function run(failure: string, action: () => Promise<string>): Promise<void> {
    status.textContent = "";
    error.textContent = "";
    confirming = null;
    controls.disabled = true;
    try {
      status.textContent = await action();
    } catch (err) {
      error.textContent = `${failure}: ${(err as Error).message.replace(/\.$/, "")}.`;
      // If this load also fails, the old lists stay, and the next decision finds the conflict again.
      if (err instanceof AccessConflictError) await load().catch(() => {});
    }
    controls.disabled = false;
    render();
  }

  function decide(action: () => Promise<string>): void {
    run("Could not save the decision", action);
  }

  const changeRole = (email: string, role: AccessRole) =>
    decide(async () => {
      putAccount(await admin.changeRole(email, role));
      return `${email} has the role "${role}" now.`;
    });

  const remove = (email: string) =>
    decide(async () => {
      await admin.remove(email);
      if (data) data.accounts = data.accounts.filter((a) => a.email !== email);
      return `${email} has no access now.`;
    });

  function requestRow({ email, createdAt }: AccessRequest): HTMLElement {
    return element("li", { testId: "access-request" }, [
      element("span", { className: "address", textContent: email }),
      element("span", { className: "muted", textContent: `Asked on ${createdAt.toLocaleDateString()}` }),
      element("div", { className: "row" }, [
        button("Approve", "request-approve", () =>
          decide(async () => {
            const account = await admin.approve(email);
            dropRequest(email);
            putAccount(account);
            return `${email} has access now, with the role "${account.role}".`;
          }),
        ),
        button("Decline", "request-decline", () =>
          decide(async () => {
            await admin.decline(email);
            dropRequest(email);
            return `The request of ${email} is declined.`;
          }),
        ),
      ]),
    ]);
  }

  function confirmationBox(action: ConfirmedAction, email: string): HTMLElement {
    const { toQuestion, button: label } = CONFIRMATIONS[action];
    const agree = () =>
      action === ConfirmedAction.Remove ? remove(email) : changeRole(email, AccessRole.Admin);
    return element("div", { className: "confirm", testId: "access-confirm" }, [
      element("p", { textContent: toQuestion(email) }),
      element("div", { className: "row" }, [
        button("Cancel", "access-confirm-cancel", () => confirm(null)),
        button(label, "access-confirm-yes", agree, "danger"),
      ]),
    ]);
  }

  function confirm(next: typeof confirming): void {
    confirming = next;
    render();
  }

  function accountControls({ email, role, isSelf }: AccessAccount): HTMLElement | null {
    if (isSelf) return null;
    if (confirming?.email === email) return confirmationBox(confirming.action, email);
    return element("div", { className: "row" }, [
      role === AccessRole.Admin
        ? button("Make user", "account-make-user", () => changeRole(email, AccessRole.User))
        : button("Make admin", "account-make-admin", () =>
            confirm({ action: ConfirmedAction.MakeAdmin, email }),
          ),
      button("Remove", "account-remove", () => confirm({ action: ConfirmedAction.Remove, email }), "danger"),
    ]);
  }

  function accountRow(account: AccessAccount): HTMLElement {
    const rowControls = accountControls(account);
    return element("li", { testId: "access-account" }, [
      element("span", { className: "address", textContent: account.email }),
      element("span", {
        className: "muted",
        textContent: account.isSelf ? `Role: ${account.role} (you)` : `Role: ${account.role}`,
      }),
      ...(rowControls ? [rowControls] : []),
    ]);
  }

  function moreRequests({ requests, requestCount, loadNext }: ScreenData): HTMLElement[] {
    if (!loadNext || requestCount <= requests.length) return [];
    return [
      element("p", {
        className: "muted",
        testId: "more-requests",
        textContent: `These are the oldest ${requests.length} of ${requestCount} open requests.`,
      }),
      button("Load more requests", "load-more-requests", () =>
        run("Could not load more requests", loadNextPage),
      ),
    ];
  }

  function render(): void {
    if (!data) {
      lists.replaceChildren();
      return;
    }
    onCount(data.requestCount);
    const accounts = data.accounts.toSorted((a, b) => (a.email < b.email ? -1 : 1));
    lists.replaceChildren(
      element("h2", { textContent: "Open requests" }),
      ...(data.requests.length > 0
        ? [element("ul", {}, data.requests.map(requestRow))]
        : [element("p", { className: "muted", testId: "no-requests", textContent: "No open requests." })]),
      ...moreRequests(data),
      element("h2", { textContent: "Accounts with access" }),
      element("ul", {}, accounts.map(accountRow)),
    );
  }

  await run("Could not load the access list", async () => {
    await load();
    return "";
  });
}
