import {
  collection,
  type DocumentSnapshot,
  deleteDoc,
  doc,
  type Firestore,
  getCount,
  getDocs,
  limit,
  orderBy,
  type QueryDocumentSnapshot,
  query,
  runTransaction,
  startAfter,
  type Transaction,
} from "firebase/firestore/lite";
import {
  type AccessAccount,
  type AccessAdmin,
  AccessConflictError,
  type AccessRequest,
  type AccessRequestPage,
  AccessRole,
} from "./access-types.ts";
import { isRejection, toUserError } from "./firestore-errors.ts";

/** Each Google account can write one request, so a stranger can make many. This limits the reads. */
export const REQUEST_PAGE_SIZE = 100;

/** The same pattern as `isEmail` in firestore.rules. */
const ADDRESS_PATTERN = /^[^@,/\sA-Z]+@[^@,/\sA-Z]+$/;

function parseAddress(text: string): string {
  const address = text.trim().toLowerCase();
  if (!ADDRESS_PATTERN.test(address)) throw new Error("Type one complete email address");
  return address;
}

const toRequest = (snapshot: QueryDocumentSnapshot): AccessRequest => ({
  email: snapshot.id,
  createdAt: snapshot.data().createdAt.toDate(),
});

async function describeFailure<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (isRejection(err)) throw new Error("The server denied this. Make sure that you are still an admin");
    throw toUserError(err);
  }
}

/** `adminEmail` is the login address of the admin. */
export function createAccessAdmin({ db, adminEmail }: { db: Firestore; adminEmail: string }): AccessAdmin {
  const requests = collection(db, "accessRequests");
  const accounts = collection(db, "access");

  const toAccount = (email: string, role: AccessRole): AccessAccount => ({
    email,
    role,
    isSelf: email === adminEmail.toLowerCase(),
  });

  async function loadRequestPage(last?: QueryDocumentSnapshot): Promise<AccessRequestPage> {
    const { docs } = await describeFailure(
      getDocs(
        query(requests, orderBy("createdAt"), ...(last ? [startAfter(last)] : []), limit(REQUEST_PAGE_SIZE)),
      ),
    );
    const isFull = docs.length === REQUEST_PAGE_SIZE;
    return { requests: docs.map(toRequest), loadNext: isFull ? () => loadRequestPage(docs.at(-1)) : null };
  }

  /**
   * Reads the request and the access of an address, then writes. If a different admin changes one of them before the
   * commit, Firestore runs `decide` again with the new state. A plain batch cannot see such a change.
   */
  function decideAbout<T>(
    email: string,
    decide: (state: { request: DocumentSnapshot; access: DocumentSnapshot; transaction: Transaction }) => T,
  ): Promise<T> {
    return describeFailure(
      runTransaction(db, async (transaction) => {
        const [request, access] = await Promise.all([
          transaction.get(doc(requests, email)),
          transaction.get(doc(accounts, email)),
        ]);
        return decide({ request, access, transaction });
      }),
    );
  }

  function assertOpen(request: DocumentSnapshot): void {
    if (!request.exists()) throw new AccessConflictError("A different admin already decided this request");
  }

  return {
    countRequests: async () => (await describeFailure(getCount(requests))).data().count,

    loadRequests: () => loadRequestPage(),

    loadAccounts: async () =>
      (await describeFailure(getDocs(accounts))).docs.map((snapshot) =>
        toAccount(snapshot.id, snapshot.data().role),
      ),

    approve: (email) =>
      decideAbout(email, ({ request, access, transaction }) => {
        assertOpen(request);
        transaction.delete(request.ref);
        if (access.exists()) return toAccount(email, access.data().role);
        transaction.set(access.ref, { role: AccessRole.User });
        return toAccount(email, AccessRole.User);
      }),

    decline: (email) =>
      decideAbout(email, ({ request, transaction }) => {
        assertOpen(request);
        transaction.delete(request.ref);
      }),

    add: async (address) => {
      const email = parseAddress(address);
      return decideAbout(email, ({ request, access, transaction }) => {
        if (access.exists()) {
          throw new AccessConflictError(`${email} already has access with the role "${access.data().role}"`);
        }
        transaction.set(access.ref, { role: AccessRole.User });
        if (request.exists()) transaction.delete(request.ref);
        return toAccount(email, AccessRole.User);
      });
    },

    changeRole: (email, role) =>
      decideAbout(email, ({ access, transaction }) => {
        if (!access.exists()) throw new AccessConflictError("A different admin already removed this account");
        transaction.update(access.ref, { role });
        return toAccount(email, role);
      }),

    remove: (email) => describeFailure(deleteDoc(doc(accounts, email))),
  };
}
