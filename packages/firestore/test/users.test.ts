import {
  collection,
  collectionGroup,
  type DocumentData,
  deleteDoc,
  doc,
  type Firestore,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { beforeEach, describe, test } from "vitest";
import { expectAllowed, expectDenied, futureDate, OLD_DATE, useRulesTestContext } from "./environment.ts";

const { loginAs, signedOut, seedDocument } = useRulesTestContext();

const USER_PATH = "users/owner";
const GROUP_PATH = `${USER_PATH}/groups/g1`;

const makeIds = (count: number) => Array.from({ length: count }, (_, i) => `t${i}`);
const makeGroupOf = (count: number) => Object.fromEntries(makeIds(count).map((id) => [id, "g1"]));

describe("order and groups of traces", () => {
  const savePlacement = (db: Firestore, changes: DocumentData = {}) =>
    setDoc(doc(db, USER_PATH), { order: ["t1", "t2"], groupOf: { t1: "g1" }, ...changes });

  test("a person saves, reads, and deletes their placement", async () => {
    const db = loginAs("owner");
    await expectAllowed(savePlacement(db));
    await expectAllowed(updateDoc(doc(db, USER_PATH), { order: ["t2", "t1"] }));
    await expectAllowed(getDoc(doc(db, USER_PATH)));
    await expectAllowed(deleteDoc(doc(db, USER_PATH)));
  });
  test.each(["stranger", "admin"])("the %s cannot read, save, or delete it", async (name) => {
    const db = loginAs(name);
    await expectDenied(getDoc(doc(db, USER_PATH)));
    await expectDenied(savePlacement(db));
    await expectDenied(deleteDoc(doc(db, USER_PATH)));
  });
  test("an unlisted account cannot save or read a placement", async () => {
    const own = doc(loginAs("unlisted"), "users/unlisted");
    await expectDenied(setDoc(own, { order: [], groupOf: {} }));
    await expectDenied(getDoc(own));
  });
  test("an unverified address and a signed-out visitor are denied", async () => {
    await expectDenied(savePlacement(loginAs("owner", { isVerified: false })));
    await expectDenied(getDoc(doc(signedOut(), USER_PATH)));
  });
  test("nobody lists the users", async () => {
    await expectDenied(getDocs(collection(loginAs("owner"), "users")));
    await expectDenied(getDocs(collection(loginAs("admin"), "users")));
  });

  const accepted: [string, DocumentData][] = [
    ["an empty placement", { order: [], groupOf: {} }],
    ["10,000 entries in order", { order: makeIds(10_000) }],
    ["10,000 entries in groupOf", { groupOf: makeGroupOf(10_000) }],
  ];
  test.each(accepted)("%s is accepted", (_name, changes) =>
    expectAllowed(savePlacement(loginAs("owner"), changes)),
  );

  const rejected: [string, DocumentData][] = [
    ["10,001 entries in order", { order: makeIds(10_001) }],
    ["10,001 entries in groupOf", { groupOf: makeGroupOf(10_001) }],
    ["order that is not a list", { order: "t1" }],
    ["order with a map", { order: [{ id: "t1" }] }],
    ["order with an empty id", { order: ["t1", ""] }],
    ["order with free text", { order: ["not an id"] }],
    ["groupOf that is not a map", { groupOf: ["g1"] }],
    ["groupOf with a map as the group id", { groupOf: { t1: { id: "g1" } } }],
    ["groupOf with free text as the trace id", { groupOf: { "not an id": "g1" } }],
    ["a field that is not in the contract", { extra: 1 }],
  ];
  test.each(rejected)("%s is denied", (_name, changes) =>
    expectDenied(savePlacement(loginAs("owner"), changes)),
  );
  test.each([{ order: [] }, { groupOf: {} }])("a placement with only %o is denied", (data) =>
    expectDenied(setDoc(doc(loginAs("owner"), USER_PATH), data)),
  );
});

describe("groups", () => {
  beforeEach(() => seedDocument(GROUP_PATH, { name: "Farm", createdAt: OLD_DATE }));

  const createGroup = (db: Firestore, changes: DocumentData = {}) =>
    setDoc(doc(db, `${USER_PATH}/groups/new`), { name: "Farm", createdAt: serverTimestamp(), ...changes });

  test("a person creates, renames, lists, and deletes their groups", async () => {
    const db = loginAs("owner");
    await expectAllowed(createGroup(db));
    await expectAllowed(updateDoc(doc(db, GROUP_PATH), { name: "Ranch" }));
    await expectAllowed(getDocs(collection(db, `${USER_PATH}/groups`)));
    await expectAllowed(deleteDoc(doc(db, GROUP_PATH)));
  });
  test.each(["stranger", "admin"])("the %s cannot use them", async (name) => {
    const db = loginAs(name);
    await expectDenied(createGroup(db));
    await expectDenied(getDoc(doc(db, GROUP_PATH)));
    await expectDenied(getDocs(collection(db, `${USER_PATH}/groups`)));
    await expectDenied(updateDoc(doc(db, GROUP_PATH), { name: "Ranch" }));
    await expectDenied(deleteDoc(doc(db, GROUP_PATH)));
  });
  test("nobody lists the groups of all users", () =>
    expectDenied(getDocs(collectionGroup(loginAs("owner"), "groups"))));
  test("an unlisted account cannot create a group", () =>
    expectDenied(
      setDoc(doc(loginAs("unlisted"), "users/unlisted/groups/g1"), {
        name: "Farm",
        createdAt: serverTimestamp(),
      }),
    ));
  test("an import restores a group with an old date", () =>
    expectAllowed(createGroup(loginAs("owner"), { createdAt: OLD_DATE })));
  test("a rename cannot change createdAt", () =>
    expectDenied(updateDoc(doc(loginAs("owner"), GROUP_PATH), { createdAt: serverTimestamp() })));
  test("a rename to an empty name is denied", () =>
    expectDenied(updateDoc(doc(loginAs("owner"), GROUP_PATH), { name: "" })));

  const rejected: [string, DocumentData][] = [
    ["an empty name", { name: "" }],
    ["a name of 201 characters", { name: "x".repeat(201) }],
    ["a name that is not text", { name: 1 }],
    ["a future createdAt", { createdAt: futureDate() }],
    ["createdAt that is not a timestamp", { createdAt: 1 }],
    ["a field that is not in the contract", { extra: 1 }],
  ];
  test.each(rejected)("%s is denied", (_name, changes) =>
    expectDenied(createGroup(loginAs("owner"), changes)),
  );
  test.each([{ name: "Farm" }, { createdAt: OLD_DATE }])("a group with a missing field is denied", (data) =>
    expectDenied(setDoc(doc(loginAs("owner"), `${USER_PATH}/groups/new`), data)),
  );
  test("a person cannot store documents in a different place below their user", () =>
    expectDenied(setDoc(doc(loginAs("owner"), `${USER_PATH}/other/x`), { name: "Farm" })));
});
