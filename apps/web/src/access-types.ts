// No Firebase import here, because the access screen is in the first file of the page, and Firebase loads later.

export enum AccessRole {
  User = "user",
  Admin = "admin",
}

export interface AccessRequest {
  email: string;
  createdAt: Date;
}

export interface AccessAccount {
  email: string;
  role: AccessRole;
  /** The rules do not let an admin change their own entry. */
  isSelf: boolean;
}

export interface AccessRequestPage {
  /** The oldest first. */
  requests: AccessRequest[];
  /** Null if this is the last page. */
  loadNext: (() => Promise<AccessRequestPage>) | null;
}

/** What an admin can do with the access list. Each failure is an error with a message for the user. */
export interface AccessAdmin {
  countRequests(): Promise<number>;
  loadRequests(): Promise<AccessRequestPage>;
  loadAccounts(): Promise<AccessAccount[]>;
  /** Gives the role `user`. An account that already has a role keeps it. */
  approve(email: string): Promise<AccessAccount>;
  decline(email: string): Promise<void>;
  /** Also deletes an open request of this address. */
  add(address: string): Promise<AccessAccount>;
  changeRole(email: string, role: AccessRole): Promise<AccessAccount>;
  remove(email: string): Promise<void>;
}

/** A different admin changed the same entry first, so the lists on the screen are old. */
export class AccessConflictError extends Error {
  override readonly name = "AccessConflictError";
}
