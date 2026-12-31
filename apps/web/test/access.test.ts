import { describe, expect, it } from "vitest";
import { AccessMode, emailOf } from "../../../packages/firestore/test/environment.ts";
import { hasAppAccess, readAccessRole } from "../src/access.ts";
import { AccessRole } from "../src/access-types.ts";
import { useStoreTestContext } from "./environment.ts";

const { openDatabase, seedDocument, disconnect } = useStoreTestContext();

const verified = (email: string) => ({ email, emailVerified: true });

describe("hasAppAccess", () => {
  it("is true for a listed account", async () => {
    expect(await hasAppAccess(openDatabase("owner"), verified(emailOf("owner")))).toBe(true);
  });

  it("finds a listed account by its lowercase address", async () => {
    const email = "Owner@Example.com";
    expect(await hasAppAccess(openDatabase("owner", { email }), verified(email))).toBe(true);
  });

  it("is false for an account that is not listed", async () => {
    expect(await hasAppAccess(openDatabase("visitor"), verified(emailOf("visitor")))).toBe(false);
  });

  it("is true for each account in open mode", async () => {
    await seedDocument("config/access", { mode: AccessMode.Open });
    expect(await hasAppAccess(openDatabase("visitor"), verified(emailOf("visitor")))).toBe(true);
  });

  it("is false for a listed address that is not verified", async () => {
    const identity = { email: emailOf("owner"), emailVerified: false };
    expect(await hasAppAccess(openDatabase("owner"), identity)).toBe(false);
  });

  it("throws the network message if there is no network", async () => {
    const db = openDatabase("owner");
    disconnect();
    await expect(hasAppAccess(db, verified(emailOf("owner")))).rejects.toThrow(
      "Check your network connection",
    );
  });
});

describe("readAccessRole", () => {
  it.each([
    ["admin", AccessRole.Admin],
    ["owner", AccessRole.User],
    ["visitor", null],
  ])("gives the role of the account %s", async (name, role) => {
    expect(await readAccessRole(openDatabase(name), verified(emailOf(name)))).toBe(role);
  });

  it("gives the role user to an account that is not listed in open mode", async () => {
    await seedDocument("config/access", { mode: AccessMode.Open });
    expect(await readAccessRole(openDatabase("visitor"), verified(emailOf("visitor")))).toBe(AccessRole.User);
  });
});
