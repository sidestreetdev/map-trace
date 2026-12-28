import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  type DocumentData,
  doc,
  type Firestore,
  getDoc,
  setDoc,
  setLogLevel,
  Timestamp,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach } from "vitest";
import testConfig from "../firebase.test.json" with { type: "json" };

export enum Role {
  User = "user",
  Admin = "admin",
}

export enum AccessMode {
  List = "list",
  Open = "open",
}

/** The accounts in the access list. Each other name is an account without access. */
const LISTED_ACCOUNTS: Record<string, Role> = {
  admin: Role.Admin,
  owner: Role.User,
  manager: Role.User,
  editor: Role.User,
  reader: Role.User,
  stranger: Role.User,
};

export const OLD_DATE = Timestamp.fromDate(new Date("2024-05-01T12:00:00Z"));
export const NEWER_OLD_DATE = Timestamp.fromDate(new Date("2025-06-01T12:00:00Z"));

export const emailOf = (name: string) => `${name}@example.com`;

export function futureDate(): Timestamp {
  const ONE_HOUR_MS = 3_600_000;
  return Timestamp.fromMillis(Date.now() + ONE_HOUR_MS);
}

export async function expectDenied(request: Promise<unknown>): Promise<void> {
  await assertFails(request);
}

export async function expectAllowed(request: Promise<unknown>): Promise<void> {
  await assertSucceeds(request);
}

interface LoginOptions {
  email?: string;
  isVerified?: boolean;
}

export interface RulesTestContext {
  /** The database as the account `name` sees it. The user id is `name`. */
  loginAs: (name: string, options?: LoginOptions) => Firestore;
  signedOut: () => Firestore;
  /** Writes a document without the rules. */
  seedDocument: (path: string, data: DocumentData) => Promise<void>;
  /** Reads a document without the rules. */
  readDocument: (path: string) => Promise<DocumentData | undefined>;
}

/** Starts each test with only the access list and `list` mode in the database. */
export function useRulesTestContext(): RulesTestContext {
  let environment: RulesTestEnvironment;

  const seedDocument = (path: string, data: DocumentData) =>
    environment.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore(), path), data));

  const readDocument = async (path: string) => {
    let data: DocumentData | undefined;
    await environment.withSecurityRulesDisabled(async (context) => {
      data = (await getDoc(doc(context.firestore(), path))).data();
    });
    return data;
  };

  beforeAll(async () => {
    setLogLevel("silent"); // The client logs a warning for each denied request.
    const { host, port } = testConfig.emulators.firestore;
    environment = await initializeTestEnvironment({
      projectId: "demo-map-trace",
      firestore: { host, port, rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") },
    });
  });

  beforeEach(async () => {
    await environment.clearFirestore();
    await Promise.all([
      seedDocument("config/access", { mode: AccessMode.List }),
      ...Object.entries(LISTED_ACCOUNTS).map(([name, role]) =>
        seedDocument(`access/${emailOf(name)}`, { role }),
      ),
    ]);
  });

  afterAll(() => environment.cleanup());

  // The testing library returns the older Firestore type. The modular functions accept the object.
  return {
    loginAs: (name, { email = emailOf(name), isVerified = true } = {}) =>
      environment
        .authenticatedContext(name, { email, email_verified: isVerified })
        .firestore() as unknown as Firestore,
    signedOut: () => environment.unauthenticatedContext().firestore() as unknown as Firestore,
    seedDocument,
    readDocument,
  };
}
