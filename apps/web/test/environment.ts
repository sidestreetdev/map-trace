import { deleteApp, type FirebaseApp, initializeApp } from "firebase/app";
import { connectFirestoreEmulator, type Firestore, getFirestore, setLogLevel } from "firebase/firestore/lite";
import { afterEach, beforeEach, vi } from "vitest";
import testConfig from "../../../packages/firestore/firebase.test.json" with { type: "json" };
import { emailOf, useRulesTestContext } from "../../../packages/firestore/test/environment.ts";
import type { TraceApi } from "../src/api.ts";
import { createFirestoreApi } from "../src/firestore-api.ts";

export interface StoreTestContext
  extends Pick<ReturnType<typeof useRulesTestContext>, "seedDocument" | "readDocument"> {
  /** The store in a new tab of the account `name`. The user id is `name`. */
  openTab: (name: string, options?: { email?: string }) => TraceApi;
  /** The database as the account `name` sees it in a new tab. */
  openDatabase: (name: string, options?: { email?: string; isVerified?: boolean }) => Firestore;
  /** The number of requests to Firestore that `work` sends. */
  countRequests: (work: () => Promise<unknown>) => Promise<number>;
  /** Moves the clock of every tab. */
  passTime: (ms: number) => void;
  /** Each request fails, as in a browser with no network. */
  disconnect: () => void;
  /** After `count` more writes, the server answers each write with an error, for example 429 at the daily limit. */
  rejectWritesAfter: (count: number, httpStatus: number) => void;
  /** Writes work again. */
  acceptWrites: () => void;
  /** Runs `action` one time, directly before the next request whose URL has `urlPart`. */
  beforeNextRequest: (urlPart: string, action: () => Promise<unknown>) => void;
}

export function useStoreTestContext(): StoreTestContext {
  const { seedDocument, readDocument } = useRulesTestContext();
  const apps: FirebaseApp[] = [];
  let clockOffsetMs = 0;
  let requestCount = 0;
  let isConnected = true;
  let writeLimit: { count: number; httpStatus: number } | null = null;
  let interruption: { urlPart: string; action: () => Promise<unknown> } | null = null;

  beforeEach(() => {
    setLogLevel("silent");
    clockOffsetMs = 0;
    isConnected = true;
    writeLimit = null;
    interruption = null;
    const realFetch = globalThis.fetch;
    // Firestore Lite takes `fetch` when a tab opens, so the replacement must be there before that.
    vi.stubGlobal("fetch", async (...[input, init]: Parameters<typeof fetch>) => {
      requestCount++;
      if (!isConnected) throw new TypeError("Failed to fetch");
      if (interruption && String(input).includes(interruption.urlPart)) {
        const { action } = interruption;
        interruption = null;
        await action();
      }
      if (writeLimit && String(input).includes(":commit") && writeLimit.count-- <= 0) {
        return Response.json(
          { error: { message: "Rejected by the test." } },
          { status: writeLimit.httpStatus },
        );
      }
      return realFetch(input, init);
    });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await Promise.all(apps.splice(0).map(deleteApp));
  });

  const openDatabase: StoreTestContext["openDatabase"] = (
    name,
    { email = emailOf(name), isVerified = true } = {},
  ) => {
    const app = initializeApp({ projectId: "demo-map-trace" }, crypto.randomUUID());
    apps.push(app);
    const db = getFirestore(app);
    const { host, port } = testConfig.emulators.firestore;
    connectFirestoreEmulator(db, host, port, {
      mockUserToken: { sub: name, email, email_verified: isVerified },
    });
    return db;
  };

  return {
    seedDocument,
    readDocument,
    openDatabase,
    openTab: (name, { email = emailOf(name) } = {}) =>
      createFirestoreApi({
        db: openDatabase(name, { email }),
        user: { uid: name, email },
        now: () => Date.now() + clockOffsetMs,
      }),
    countRequests: async (work) => {
      const before = requestCount;
      await work();
      return requestCount - before;
    },
    passTime: (ms) => {
      clockOffsetMs += ms;
    },
    disconnect: () => {
      isConnected = false;
    },
    rejectWritesAfter: (count, httpStatus) => {
      writeLimit = { count, httpStatus };
    },
    acceptWrites: () => {
      writeLimit = null;
    },
    beforeNextRequest: (urlPart, action) => {
      interruption = { urlPart, action };
    },
  };
}
