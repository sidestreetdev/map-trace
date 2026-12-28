import {
  collection,
  type DocumentData,
  deleteDoc,
  deleteField,
  doc,
  type Firestore,
  getDoc,
  getDocs,
  or,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { beforeEach, describe, test } from "vitest";
import {
  AccessMode,
  emailOf,
  expectAllowed,
  expectDenied,
  futureDate,
  NEWER_OLD_DATE,
  OLD_DATE,
  useRulesTestContext,
} from "./environment.ts";

const { loginAs, signedOut, seedDocument } = useRulesTestContext();

const TRACE_PATH = "traces/shared";
const STORED_VERSION = 4;

const OPEN_TRACE: DocumentData = {
  owner: "owner",
  managers: [],
  editors: [],
  readers: [],
  version: 1,
  name: "North field",
  color: "#facc15",
  geometry: '{"paths":[[[-90.1,40.1],[-90.2,40.2]]],"dividers":[]}',
  isClosed: false,
  distanceM: 120.5,
  areaAcres: null,
  sections: [],
  createdAt: OLD_DATE,
  updatedAt: OLD_DATE,
};

const SECTION = {
  id: "s1",
  name: "Section 1",
  anchor: { lng: -90.1, lat: 40.1 },
  areaAcres: 2,
  perimeterM: 300,
};

const createTrace = (db: Firestore, changes: DocumentData = {}) =>
  setDoc(doc(db, "traces/new"), {
    ...OPEN_TRACE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...changes,
  });

const readTrace = (db: Firestore) => getDoc(doc(db, TRACE_PATH));

/** Saves the next version. `updatedAt` is the request time, unless `changes` sets it. */
const saveTrace = (db: Firestore, changes: DocumentData) =>
  updateDoc(doc(db, TRACE_PATH), { version: STORED_VERSION + 1, updatedAt: serverTimestamp(), ...changes });

/** Saves the next version and does not write `updatedAt`. */
const saveTraceWithOldDate = (db: Firestore, changes: DocumentData) =>
  updateDoc(doc(db, TRACE_PATH), { version: STORED_VERSION + 1, ...changes });

beforeEach(() =>
  seedDocument(TRACE_PATH, {
    ...OPEN_TRACE,
    managers: [emailOf("manager")],
    editors: [emailOf("editor")],
    readers: [emailOf("reader")],
    version: STORED_VERSION,
    updatedAt: NEWER_OLD_DATE,
  }),
);

describe("access to the app", () => {
  test("a listed account creates a trace", () => expectAllowed(createTrace(loginAs("owner"))));
  test("an unlisted account cannot create a trace", () =>
    expectDenied(createTrace(loginAs("unlisted"), { owner: "unlisted" })));
  test("an unlisted reader cannot read a shared trace", async () => {
    await seedDocument(TRACE_PATH, { ...OPEN_TRACE, readers: [emailOf("unlisted")] });
    await expectDenied(readTrace(loginAs("unlisted")));
  });
  test("an unlisted owner cannot read, save, or delete their trace", async () => {
    await seedDocument(TRACE_PATH, { ...OPEN_TRACE, owner: "unlisted", version: STORED_VERSION });
    const db = loginAs("unlisted");
    await expectDenied(readTrace(db));
    await expectDenied(saveTrace(db, { name: "x" }));
    await expectDenied(deleteDoc(doc(db, TRACE_PATH)));
  });
  test("an unverified address is denied", async () => {
    const db = loginAs("owner", { isVerified: false });
    await expectDenied(createTrace(db));
    await expectDenied(readTrace(db));
  });
  test("a signed-out visitor cannot read, save, or delete a trace", async () => {
    await expectDenied(readTrace(signedOut()));
    await expectDenied(saveTrace(signedOut(), { name: "x" }));
    await expectDenied(deleteDoc(doc(signedOut(), TRACE_PATH)));
  });
  test("an unlisted account creates a trace in open mode", async () => {
    await seedDocument("config/access", { mode: AccessMode.Open });
    await expectAllowed(createTrace(loginAs("unlisted"), { owner: "unlisted" }));
  });
  test("open mode does not show the traces of other people", async () => {
    await seedDocument("config/access", { mode: AccessMode.Open });
    await expectDenied(readTrace(loginAs("unlisted")));
  });
  test("a login address with upper-case letters gets the access of the lowercase address", async () => {
    await expectAllowed(readTrace(loginAs("other-uid", { email: "Reader@Example.com" })));
  });
});

describe("roles", () => {
  test.each(["owner", "manager", "editor", "reader"])("the %s reads the trace", (name) =>
    expectAllowed(readTrace(loginAs(name))),
  );
  test.each(["stranger", "admin"])("the %s cannot read the trace", (name) =>
    expectDenied(readTrace(loginAs(name))),
  );
  test.each(["owner", "manager", "editor"])("the %s saves the trace", (name) =>
    expectAllowed(saveTrace(loginAs(name), { name: "South field" })),
  );
  test.each(["reader", "stranger", "admin"])("the %s cannot save the trace", (name) =>
    expectDenied(saveTrace(loginAs(name), { name: "South field" })),
  );
  test("the owner deletes the trace", () => expectAllowed(deleteDoc(doc(loginAs("owner"), TRACE_PATH))));
  test.each(["manager", "editor", "reader", "stranger", "admin"])("the %s cannot delete the trace", (name) =>
    expectDenied(deleteDoc(doc(loginAs(name), TRACE_PATH))),
  );
});

describe("sharing", () => {
  test.each(["managers", "editors", "readers"])("the owner and a manager change %s", async (field) => {
    await expectAllowed(saveTrace(loginAs("owner"), { [field]: [emailOf("manager"), emailOf("stranger")] }));
    await expectAllowed(saveTrace(loginAs("manager"), { [field]: [], version: STORED_VERSION + 2 }));
  });
  test.each(["managers", "editors", "readers"])("an editor cannot change %s", (field) =>
    expectDenied(saveTrace(loginAs("editor"), { [field]: [emailOf("editor"), emailOf("stranger")] })),
  );
  test("a removed manager loses access", async () => {
    await expectAllowed(saveTrace(loginAs("owner"), { managers: [] }));
    await expectDenied(readTrace(loginAs("manager")));
  });
  test.each(["owner", "manager", "editor"])("the %s cannot change the owner", (name) =>
    expectDenied(saveTrace(loginAs(name), { owner: "stranger" })),
  );
  test("a manager cannot remove the owner field", () =>
    expectDenied(saveTrace(loginAs("manager"), { owner: deleteField() })));
  test("a person cannot create a trace for a different owner", () =>
    expectDenied(createTrace(loginAs("stranger"), { owner: "owner" })));
});

describe("versions", () => {
  test("a new trace must have version 1", () => expectDenied(createTrace(loginAs("owner"), { version: 2 })));
  test.each([STORED_VERSION - 1, STORED_VERSION, STORED_VERSION + 2])(
    "a save as version %d is denied",
    (version) => expectDenied(saveTrace(loginAs("owner"), { name: "x", version })),
  );
  test("a version that is not an integer is denied", () =>
    expectDenied(saveTrace(loginAs("owner"), { version: "5" })));
});

describe("dates", () => {
  test("an import restores a trace with old dates", () =>
    expectAllowed(createTrace(loginAs("owner"), { createdAt: OLD_DATE, updatedAt: NEWER_OLD_DATE })));
  test("an import can use the same date for both fields", () =>
    expectAllowed(createTrace(loginAs("owner"), { createdAt: OLD_DATE, updatedAt: OLD_DATE })));
  test("a new trace cannot have createdAt after updatedAt", () =>
    expectDenied(createTrace(loginAs("owner"), { createdAt: NEWER_OLD_DATE, updatedAt: OLD_DATE })));
  test("a new trace cannot have a future updatedAt", () =>
    expectDenied(createTrace(loginAs("owner"), { updatedAt: futureDate() })));
  test("a new trace cannot have a future createdAt", () =>
    expectDenied(createTrace(loginAs("owner"), { createdAt: futureDate(), updatedAt: futureDate() })));
  test("a save cannot change createdAt", () =>
    expectDenied(saveTrace(loginAs("owner"), { createdAt: serverTimestamp() })));
  test.each([
    ["an older", OLD_DATE],
    ["a future", futureDate()],
  ])("a save cannot set %s updatedAt", (_name, updatedAt) =>
    expectDenied(saveTrace(loginAs("owner"), { name: "x", updatedAt })),
  );
  test.each([
    ["name", { name: "South field" }],
    ["geometry", { geometry: "{}" }],
    ["distance", { distanceM: 1 }],
    ["area", { isClosed: true, areaAcres: 1 }],
    ["sections", { sections: [SECTION] }],
    ["color and name", { color: "#22d3ee", name: "South field" }],
  ])("a change of the %s cannot keep updatedAt", (_name, changes) =>
    expectDenied(saveTraceWithOldDate(loginAs("owner"), changes)),
  );
  test.each([
    ["color", { color: "#22d3ee" }],
    ["managers", { managers: [] }],
    ["editors", { editors: [] }],
    ["readers", { readers: [] }],
  ])("a change of the %s can keep updatedAt", (_name, changes) =>
    expectAllowed(saveTraceWithOldDate(loginAs("owner"), changes)),
  );
  test("a save can change the color and set updatedAt", () =>
    expectAllowed(saveTrace(loginAs("owner"), { color: "#22d3ee" })));
  test("a color change cannot set an older updatedAt", () =>
    expectDenied(saveTrace(loginAs("owner"), { color: "#22d3ee", updatedAt: OLD_DATE })));
});

describe("stored form", () => {
  test.each(Object.keys(OPEN_TRACE))("a new trace without %s is denied", (field) => {
    const { [field]: _removed, ...rest } = OPEN_TRACE;
    return expectDenied(setDoc(doc(loginAs("owner"), "traces/new"), rest));
  });
  test("a field that is not in the contract is denied", async () => {
    await expectDenied(createTrace(loginAs("owner"), { extra: 1 }));
    await expectDenied(saveTrace(loginAs("owner"), { extra: 1 }));
  });

  const manyEmails = (count: number) => Array.from({ length: count }, (_, i) => emailOf(`p${i}`));

  const accepted: [string, DocumentData][] = [
    ["a name of 200 characters", { name: "x".repeat(200) }],
    ["a closed trace with sections", { isClosed: true, areaAcres: 2, sections: [SECTION] }],
    ["whole numbers", { isClosed: true, areaAcres: 0, distanceM: 0 }],
    ["100 readers", { readers: manyEmails(100) }],
    ["1000 sections", { sections: Array.from({ length: 1000 }, () => SECTION) }],
    ["a geometry of 900,000 characters", { geometry: "x".repeat(900_000) }],
  ];
  test.each(accepted)("%s is accepted", (_name, changes) =>
    expectAllowed(createTrace(loginAs("owner"), changes)),
  );

  const rejected: [string, DocumentData][] = [
    ["an empty name", { name: "" }],
    ["a name of 201 characters", { name: "x".repeat(201) }],
    ["a name that is not text", { name: 1 }],
    ["an upper-case color", { color: "#FACC15" }],
    ["a color name", { color: "red" }],
    ["a color with more text", { color: "#facc15;" }],
    ["a color that is not text", { color: 1 }],
    ["a geometry that is not text", { geometry: { paths: [] } }],
    ["an empty geometry", { geometry: "" }],
    ["a geometry above 900,000 characters", { geometry: "x".repeat(900_001) }],
    ["isClosed that is not a boolean", { isClosed: "false" }],
    ["a distance that is not a number", { distanceM: "1" }],
    ["a negative distance", { distanceM: -1 }],
    ["an area on an open trace", { areaAcres: 1 }],
    ["a closed trace without an area", { isClosed: true, areaAcres: null }],
    ["a negative area", { isClosed: true, areaAcres: -1 }],
    ["an area that is not a number", { isClosed: true, areaAcres: "1" }],
    ["sections that are not a list", { sections: { a: 1 } }],
    ["1001 sections", { sections: Array.from({ length: 1001 }, () => 1) }],
    ["createdAt that is not a timestamp", { createdAt: 1 }],
    ["updatedAt that is not a timestamp", { updatedAt: "2025-01-01" }],
  ];
  test.each(rejected)("%s is denied", (_name, changes) =>
    expectDenied(createTrace(loginAs("owner"), changes)),
  );

  describe.each(["managers", "editors", "readers"])("%s", (field) => {
    const rejectedLists: [string, unknown][] = [
      ["101 addresses", manyEmails(101)],
      ["an upper-case address", ["Reader@example.com"]],
      ["an upper-case address after a valid one", [emailOf("reader"), "Editor@example.com"]],
      ["text that is not an address", ["reader"]],
      ["an empty address", [emailOf("reader"), ""]],
      ["a number", [1]],
      ["a map", [{ email: emailOf("reader") }]],
      ["text in place of a list", emailOf("reader")],
    ];
    test.each(rejectedLists)("%s is denied", (_name, value) =>
      expectDenied(createTrace(loginAs("owner"), { [field]: value })),
    );
  });
});

describe("list queries", () => {
  const traces = (db: Firestore) => collection(db, "traces");

  test("the owner lists their traces", () =>
    expectAllowed(getDocs(query(traces(loginAs("owner")), where("owner", "==", "owner")))));
  test.each([
    ["manager", "managers"],
    ["editor", "editors"],
    ["reader", "readers"],
  ])("the %s lists the traces shared with them", (name, field) =>
    expectAllowed(getDocs(query(traces(loginAs(name)), where(field, "array-contains", emailOf(name))))),
  );
  test("one query lists owned and shared traces", () =>
    expectAllowed(
      getDocs(
        query(
          traces(loginAs("reader")),
          or(
            where("owner", "==", "reader"),
            ...["managers", "editors", "readers"].map((field) =>
              where(field, "array-contains", emailOf("reader")),
            ),
          ),
        ),
      ),
    ));
  test.each(["stranger", "admin", "owner"])("the %s cannot list all traces", async (name) => {
    await seedDocument("traces/other", { ...OPEN_TRACE, owner: "someone" });
    await expectDenied(getDocs(traces(loginAs(name))));
  });
  test("a person cannot list the traces of a different owner", () =>
    expectDenied(getDocs(query(traces(loginAs("stranger")), where("owner", "==", "owner")))));
  test("a person cannot list the traces shared with a different person", () =>
    expectDenied(
      getDocs(query(traces(loginAs("stranger")), where("readers", "array-contains", emailOf("reader")))),
    ));
  test("an unlisted account cannot list its traces", () =>
    expectDenied(getDocs(query(traces(loginAs("unlisted")), where("owner", "==", "unlisted")))));
});
