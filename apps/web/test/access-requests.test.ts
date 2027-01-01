import { Timestamp } from "firebase/firestore";
import { describe, expect, it } from "vitest";
import { emailOf, OLD_DATE } from "../../../packages/firestore/test/environment.ts";
import { hasOpenAccessRequest, requestAccess } from "../src/access-requests.ts";
import { useStoreTestContext } from "./environment.ts";

const { openDatabase, seedDocument, readDocument, disconnect } = useStoreTestContext();

const REQUEST_PATH = `accessRequests/${emailOf("visitor")}`;
const visitor = { email: emailOf("visitor"), emailVerified: true };

describe("requestAccess", () => {
  it("stores a request that the person can find", async () => {
    const db = openDatabase("visitor");
    expect(await hasOpenAccessRequest(db, visitor)).toBe(false);
    await requestAccess(db, visitor);
    expect(await hasOpenAccessRequest(db, visitor)).toBe(true);
    expect(await readDocument(REQUEST_PATH)).toEqual({ createdAt: expect.any(Timestamp) });
  });

  it("uses the lowercase address", async () => {
    const email = "Visitor@Example.com";
    await requestAccess(openDatabase("visitor", { email }), { email, emailVerified: true });
    expect(await readDocument(REQUEST_PATH)).toBeDefined();
  });

  it("keeps an open request and does not fail", async () => {
    await seedDocument(REQUEST_PATH, { createdAt: OLD_DATE });
    await requestAccess(openDatabase("visitor"), visitor);
    expect(await readDocument(REQUEST_PATH)).toEqual({ createdAt: OLD_DATE });
  });

  it("fails for an address that is not verified", async () => {
    const db = openDatabase("visitor", { isVerified: false });
    const identity = { ...visitor, emailVerified: false };
    await expect(requestAccess(db, identity)).rejects.toThrow("verified address");
    expect(await hasOpenAccessRequest(db, identity)).toBe(false);
    expect(await readDocument(REQUEST_PATH)).toBeUndefined();
  });

  it("fails for the address of a different person", async () => {
    const other = { email: emailOf("other"), emailVerified: true };
    await expect(requestAccess(openDatabase("visitor"), other)).rejects.toThrow();
    expect(await readDocument(`accessRequests/${emailOf("other")}`)).toBeUndefined();
  });

  it("gives the network message if there is no network", async () => {
    const db = openDatabase("visitor");
    disconnect();
    await expect(requestAccess(db, visitor)).rejects.toThrow("Check your network connection");
    await expect(hasOpenAccessRequest(db, visitor)).rejects.toThrow("Check your network connection");
  });
});
