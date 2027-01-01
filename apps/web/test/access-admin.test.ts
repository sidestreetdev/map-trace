import { Timestamp } from "firebase/firestore";
import { describe, expect, it } from "vitest";
import { emailOf, OLD_DATE } from "../../../packages/firestore/test/environment.ts";
import { createAccessAdmin, REQUEST_PAGE_SIZE } from "../src/access-admin.ts";
import { type AccessAdmin, AccessConflictError, AccessRole } from "../src/access-types.ts";
import { useStoreTestContext } from "./environment.ts";

const { openDatabase, seedDocument, readDocument, countRequests, disconnect, beforeNextRequest } =
  useStoreTestContext();

const VISITOR = emailOf("visitor");
const accessPathOf = (email: string) => `access/${email}`;
const requestPathOf = (email: string) => `accessRequests/${email}`;

const openAdminTab = (name = "admin", email = emailOf(name)): AccessAdmin =>
  createAccessAdmin({ db: openDatabase(name, { email }), adminEmail: email });

const seedRequest = (email = VISITOR, createdAt = OLD_DATE) =>
  seedDocument(requestPathOf(email), { createdAt });

const readRole = async (email: string) => (await readDocument(accessPathOf(email)))?.role;
const hasRequest = async (email: string) => (await readDocument(requestPathOf(email))) !== undefined;

/** Two admins decide at the same time: `other` finishes after `work` read the state and before it commits. */
async function interruptCommit<T>(work: () => Promise<T>, other: () => Promise<unknown>): Promise<T> {
  beforeNextRequest(":commit", other);
  return work();
}

describe("the lists", () => {
  it("gives the requests with the oldest first", async () => {
    await seedRequest(emailOf("newer"), Timestamp.fromDate(new Date("2025-02-01T12:00:00Z")));
    await seedRequest(emailOf("older"), Timestamp.fromDate(new Date("2025-01-01T12:00:00Z")));
    const page = await openAdminTab().loadRequests();
    expect(page.requests).toEqual([
      { email: emailOf("older"), createdAt: new Date("2025-01-01T12:00:00Z") },
      { email: emailOf("newer"), createdAt: new Date("2025-02-01T12:00:00Z") },
    ]);
    expect(page.loadNext).toBeNull();
  });

  it("loads the requests in pages, also if they have the same date", async () => {
    const emails = Array.from({ length: REQUEST_PAGE_SIZE + 2 }, (_, i) => emailOf(`visitor${1000 + i}`));
    await Promise.all(emails.map((email) => seedRequest(email)));
    const first = await openAdminTab().loadRequests();
    expect(first.requests).toHaveLength(REQUEST_PAGE_SIZE);
    const second = await first.loadNext?.();
    expect(second?.loadNext).toBeNull();
    expect([...first.requests, ...(second?.requests ?? [])].map((r) => r.email)).toEqual(emails);
  });

  it("counts the requests with one call", async () => {
    await seedRequest(emailOf("one"));
    await seedRequest(emailOf("two"));
    const admin = openAdminTab();
    let count = 0;
    const calls = await countRequests(async () => {
      count = await admin.countRequests();
    });
    expect({ count, calls }).toEqual({ count: 2, calls: 1 });
  });

  it("gives the accounts and marks the own entry, also for an upper-case login address", async () => {
    const accounts = await openAdminTab("admin", "Admin@Example.com").loadAccounts();
    expect(accounts).toContainEqual({ email: emailOf("admin"), role: AccessRole.Admin, isSelf: true });
    expect(accounts).toContainEqual({ email: emailOf("owner"), role: AccessRole.User, isSelf: false });
    expect(accounts.filter((a) => a.isSelf)).toHaveLength(1);
  });
});

describe("a decision about a request", () => {
  it("approve gives the role user and deletes the request in one commit", async () => {
    await seedRequest();
    const admin = openAdminTab();
    const calls = await countRequests(async () => {
      expect(await admin.approve(VISITOR)).toEqual({ email: VISITOR, role: AccessRole.User, isSelf: false });
    });
    const READS_AND_ONE_COMMIT = 3;
    expect(calls).toBeLessThanOrEqual(READS_AND_ONE_COMMIT);
    expect(await readRole(VISITOR)).toBe(AccessRole.User);
    expect(await hasRequest(VISITOR)).toBe(false);
  });

  it("decline deletes the request and gives no access", async () => {
    await seedRequest();
    await openAdminTab().decline(VISITOR);
    expect(await hasRequest(VISITOR)).toBe(false);
    expect(await readRole(VISITOR)).toBeUndefined();
  });

  it("approve keeps the role of an account that is already an admin", async () => {
    await seedDocument(accessPathOf(VISITOR), { role: AccessRole.Admin });
    await seedRequest();
    expect((await openAdminTab().approve(VISITOR)).role).toBe(AccessRole.Admin);
    expect(await readRole(VISITOR)).toBe(AccessRole.Admin);
    expect(await hasRequest(VISITOR)).toBe(false);
  });

  it("approve of the own request only deletes it", async () => {
    await seedRequest(emailOf("admin"));
    await openAdminTab().approve(emailOf("admin"));
    expect(await readRole(emailOf("admin"))).toBe(AccessRole.Admin);
    expect(await hasRequest(emailOf("admin"))).toBe(false);
  });
});

describe("two admins at the same time", () => {
  const openBothTabs = async () => {
    await seedDocument(accessPathOf(emailOf("admin2")), { role: AccessRole.Admin });
    return [openAdminTab(), openAdminTab("admin2")] as const;
  };

  it("an approve after a decline gives no access", async () => {
    await seedRequest();
    const [first, second] = await openBothTabs();
    const approval = interruptCommit(
      () => first.approve(VISITOR),
      () => second.decline(VISITOR),
    );
    await expect(approval).rejects.toThrow(AccessConflictError);
    expect(await readRole(VISITOR)).toBeUndefined();
  });

  it("a decline after an approve says that the request is decided", async () => {
    await seedRequest();
    const [first, second] = await openBothTabs();
    const decline = interruptCommit(
      () => first.decline(VISITOR),
      () => second.approve(VISITOR),
    );
    await expect(decline).rejects.toThrow(AccessConflictError);
    expect(await readRole(VISITOR)).toBe(AccessRole.User);
  });

  it("an approve does not replace a role that the other admin gives at the same time", async () => {
    await seedRequest();
    const [first, second] = await openBothTabs();
    const approval = interruptCommit(
      () => first.approve(VISITOR),
      async () => {
        await second.add(VISITOR);
        await second.changeRole(VISITOR, AccessRole.Admin);
      },
    );
    await expect(approval).rejects.toThrow(AccessConflictError);
    expect(await readRole(VISITOR)).toBe(AccessRole.Admin);
  });

  it("a role change does not bring back a removed account", async () => {
    const [first, second] = await openBothTabs();
    const change = interruptCommit(
      () => first.changeRole(emailOf("reader"), AccessRole.Admin),
      () => second.remove(emailOf("reader")),
    );
    await expect(change).rejects.toThrow(AccessConflictError);
    expect(await readRole(emailOf("reader"))).toBeUndefined();
  });
});

describe("changes of the access list", () => {
  it("add stores the lowercase address without spaces, and deletes its open request", async () => {
    await seedRequest();
    expect((await openAdminTab().add("  Visitor@Example.com ")).email).toBe(VISITOR);
    expect(await readRole(VISITOR)).toBe(AccessRole.User);
    expect(await hasRequest(VISITOR)).toBe(false);
  });

  it("add works without an open request", async () => {
    await openAdminTab().add(VISITOR);
    expect(await readRole(VISITOR)).toBe(AccessRole.User);
  });

  it("add does not change the role of an account in the list", async () => {
    await expect(openAdminTab().add(emailOf("admin"))).rejects.toThrow(
      'already has access with the role "admin"',
    );
    expect(await readRole(emailOf("admin"))).toBe(AccessRole.Admin);
  });

  it.each(["", "visitor", "a@example.com, b@example.com", "a/b@example.com"])(
    "add rejects the text %j without a call to the server",
    async (text) => {
      const admin = openAdminTab();
      const calls = await countRequests(() =>
        expect(admin.add(text)).rejects.toThrow("Type one complete email address"),
      );
      expect(calls).toBe(0);
    },
  );

  it("changes a role in both directions", async () => {
    const admin = openAdminTab();
    await admin.changeRole(emailOf("reader"), AccessRole.Admin);
    expect(await readRole(emailOf("reader"))).toBe(AccessRole.Admin);
    await admin.changeRole(emailOf("reader"), AccessRole.User);
    expect(await readRole(emailOf("reader"))).toBe(AccessRole.User);
  });

  it("removes an account, also if it is already gone", async () => {
    const admin = openAdminTab();
    await admin.remove(emailOf("reader"));
    await admin.remove(emailOf("reader"));
    expect(await readRole(emailOf("reader"))).toBeUndefined();
  });

  it("the rules reject a change of the own entry", async () => {
    const admin = openAdminTab();
    await expect(admin.remove(emailOf("admin"))).rejects.toThrow("The server denied this");
    await expect(admin.changeRole(emailOf("admin"), AccessRole.User)).rejects.toThrow(
      "The server denied this",
    );
    expect(await readRole(emailOf("admin"))).toBe(AccessRole.Admin);
  });

  it("gives the network message if there is no network", async () => {
    const admin = openAdminTab();
    disconnect();
    await expect(admin.loadAccounts()).rejects.toThrow("Check your network connection");
  });
});

describe.each(["reader", "visitor"])("the account %s, which is not an admin", (name) => {
  const OPERATIONS: [string, (admin: AccessAdmin) => Promise<unknown>][] = [
    ["count the requests", (admin) => admin.countRequests()],
    ["load the requests", (admin) => admin.loadRequests()],
    ["load the accounts", (admin) => admin.loadAccounts()],
    ["approve", (admin) => admin.approve(emailOf("asking"))],
    ["decline", (admin) => admin.decline(emailOf("asking"))],
    ["add", (admin) => admin.add(emailOf("new"))],
    ["change a role", (admin) => admin.changeRole(emailOf("owner"), AccessRole.Admin)],
    ["remove", (admin) => admin.remove(emailOf("owner"))],
  ];

  it.each(OPERATIONS)("cannot %s", async (_, operation) => {
    await seedRequest(emailOf("asking"));
    await expect(operation(openAdminTab(name))).rejects.toThrow("The server denied this");
    expect(await hasRequest(emailOf("asking"))).toBe(true);
    expect(await readRole(emailOf("asking"))).toBeUndefined();
    expect(await readRole(emailOf("new"))).toBeUndefined();
    expect(await readRole(emailOf("owner"))).toBe(AccessRole.User);
  });
});
