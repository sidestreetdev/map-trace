// The fake accounts of `make dev`. A production build must not contain this file (see test/build.test.ts).

export interface LocalAccount {
  label: string;
  /** The id that the fake Google account has. */
  googleId: string;
  email: string;
  /** Null for a person without access. */
  role: "admin" | "user" | null;
}

export const LOCAL_ACCOUNTS: LocalAccount[] = [
  { label: "Admin", googleId: "local-admin", email: "admin@example.com", role: "admin" },
  { label: "User", googleId: "local-user", email: "user@example.com", role: "user" },
  { label: "Person without access", googleId: "local-visitor", email: "visitor@example.com", role: null },
];
