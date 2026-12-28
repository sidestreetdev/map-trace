import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { describe, test } from "vitest";
import {
  AccessMode,
  emailOf,
  expectAllowed,
  expectDenied,
  OLD_DATE,
  Role,
  useRulesTestContext,
} from "./environment.ts";

const { loginAs, signedOut, seedDocument } = useRulesTestContext();

const accessPathOf = (name: string) => `access/${emailOf(name)}`;
const requestPathOf = (name: string) => `accessRequests/${emailOf(name)}`;

describe("access list", () => {
  test("an admin adds, changes, lists, and removes an account", async () => {
    const db = loginAs("admin");
    await expectAllowed(setDoc(doc(db, accessPathOf("new")), { role: Role.User }));
    await expectAllowed(updateDoc(doc(db, accessPathOf("new")), { role: Role.Admin }));
    await expectAllowed(getDocs(collection(db, "access")));
    await expectAllowed(deleteDoc(doc(db, accessPathOf("new"))));
  });
  test("an account reads its own access", () =>
    expectAllowed(getDoc(doc(loginAs("reader"), accessPathOf("reader")))));
  test("an unlisted account can see that it has no access", () =>
    expectAllowed(getDoc(doc(loginAs("unlisted"), accessPathOf("unlisted")))));
  test("a user cannot see or change the access of other people", async () => {
    const db = loginAs("reader");
    await expectDenied(getDoc(doc(db, accessPathOf("owner"))));
    await expectDenied(getDocs(collection(db, "access")));
    await expectDenied(setDoc(doc(db, accessPathOf("new")), { role: Role.User }));
    await expectDenied(deleteDoc(doc(db, accessPathOf("owner"))));
  });
  test("a user cannot make themselves an admin", () =>
    expectDenied(updateDoc(doc(loginAs("reader"), accessPathOf("reader")), { role: Role.Admin })));
  test("an unlisted account cannot add itself, also in open mode", async () => {
    await seedDocument("config/access", { mode: AccessMode.Open });
    await expectDenied(setDoc(doc(loginAs("unlisted"), accessPathOf("unlisted")), { role: Role.User }));
  });
  test("an admin cannot remove or decrease their own access", async () => {
    const own = doc(loginAs("admin"), accessPathOf("admin"));
    await expectDenied(deleteDoc(own));
    await expectDenied(updateDoc(own, { role: Role.User }));
  });
  test("an admin with an upper-case login address cannot remove their own access", () =>
    expectDenied(deleteDoc(doc(loginAs("admin", { email: "Admin@Example.com" }), accessPathOf("admin")))));
  test("a signed-out visitor cannot see or change the access list", async () => {
    await expectDenied(getDoc(doc(signedOut(), accessPathOf("reader"))));
    await expectDenied(setDoc(doc(signedOut(), accessPathOf("new")), { role: Role.User }));
    await expectDenied(deleteDoc(doc(signedOut(), accessPathOf("reader"))));
  });
  test("an admin with an unverified address is denied", () =>
    expectDenied(getDocs(collection(loginAs("admin", { isVerified: false }), "access"))));
  test.each(["New@example.com", "new", "new@example.com,b@example.com"])("the id %s is denied", (id) =>
    expectDenied(setDoc(doc(loginAs("admin"), "access", id), { role: Role.User })),
  );
  test.each([{}, { role: "owner" }, { role: 1 }, { role: Role.User, extra: 1 }])(
    "the data %o is denied",
    (data) => expectDenied(setDoc(doc(loginAs("admin"), accessPathOf("new")), data)),
  );
});

describe("access mode", () => {
  test("an admin changes the mode", () =>
    expectAllowed(setDoc(doc(loginAs("admin"), "config/access"), { mode: AccessMode.Open })));
  test("each signed-in account reads the mode", () =>
    expectAllowed(getDoc(doc(loginAs("unlisted"), "config/access"))));
  test("a signed-out visitor cannot read the mode", () =>
    expectDenied(getDoc(doc(signedOut(), "config/access"))));
  test("a user cannot change the mode", () =>
    expectDenied(setDoc(doc(loginAs("reader"), "config/access"), { mode: AccessMode.Open })));
  test("an admin cannot delete the mode", () =>
    expectDenied(deleteDoc(doc(loginAs("admin"), "config/access"))));
  test("an admin cannot store other configuration documents", () =>
    expectDenied(setDoc(doc(loginAs("admin"), "config/other"), { mode: AccessMode.List })));
  test.each([{}, { mode: "closed" }, { mode: true }, { mode: AccessMode.List, extra: 1 }])(
    "the data %o is denied",
    (data) => expectDenied(setDoc(doc(loginAs("admin"), "config/access"), data)),
  );
});

describe("access requests", () => {
  const NOW = { createdAt: serverTimestamp() };

  test("an unlisted account requests access and reads its request", async () => {
    const own = doc(loginAs("unlisted"), requestPathOf("unlisted"));
    await expectAllowed(setDoc(own, NOW));
    await expectAllowed(getDoc(own));
  });
  test("a request uses the lowercase address", async () => {
    const db = loginAs("unlisted", { email: "Unlisted@Example.com" });
    await expectAllowed(setDoc(doc(db, requestPathOf("unlisted")), NOW));
    await expectDenied(setDoc(doc(db, "accessRequests/Unlisted@Example.com"), NOW));
  });
  test("an account cannot request access for a different person", () =>
    expectDenied(setDoc(doc(loginAs("unlisted"), requestPathOf("other")), NOW)));
  test("an unverified address and a signed-out visitor cannot request access", async () => {
    await expectDenied(
      setDoc(doc(loginAs("unlisted", { isVerified: false }), requestPathOf("unlisted")), NOW),
    );
    await expectDenied(setDoc(doc(signedOut(), requestPathOf("unlisted")), NOW));
    await expectDenied(getDoc(doc(signedOut(), requestPathOf("unlisted"))));
  });
  test("an account cannot change its request", async () => {
    await seedDocument(requestPathOf("unlisted"), { createdAt: OLD_DATE });
    await expectDenied(setDoc(doc(loginAs("unlisted"), requestPathOf("unlisted")), NOW));
  });
  test.each([{}, { createdAt: OLD_DATE }, { ...NOW, note: "x" }])("the request %o is denied", (data) =>
    expectDenied(setDoc(doc(loginAs("unlisted"), requestPathOf("unlisted")), data)),
  );
  test("an admin lists a request, grants it, and deletes it", async () => {
    await seedDocument(requestPathOf("unlisted"), { createdAt: OLD_DATE });
    const db = loginAs("admin");
    await expectAllowed(getDocs(collection(db, "accessRequests")));
    await expectAllowed(setDoc(doc(db, accessPathOf("unlisted")), { role: Role.User }));
    await expectAllowed(deleteDoc(doc(db, requestPathOf("unlisted"))));
    await expectAllowed(setDoc(doc(loginAs("unlisted"), "users/unlisted"), { order: [], groupOf: {} }));
  });
  test("a user cannot list, read, or delete the requests of other people", async () => {
    await seedDocument(requestPathOf("unlisted"), { createdAt: OLD_DATE });
    const db = loginAs("reader");
    await expectDenied(getDocs(collection(db, "accessRequests")));
    await expectDenied(getDoc(doc(db, requestPathOf("unlisted"))));
    await expectDenied(deleteDoc(doc(db, requestPathOf("unlisted"))));
  });
});
