// The fake accounts of `make dev`. A production build must not contain this file (see test/build.test.ts).

export interface LocalAccount {
  label: string;
  /** The id that the fake Google account has. */
  googleId: string;
  email: string;
  /** Null for a person without access. */
  role: "admin" | "user" | null;
  /** Google does not always verify an address that is not from Gmail. */
  isVerified: boolean;
}

export const LOCAL_ACCOUNTS: LocalAccount[] = [
  { label: "Admin", googleId: "local-admin", email: "admin@example.com", role: "admin", isVerified: true },
  { label: "User", googleId: "local-user", email: "user@example.com", role: "user", isVerified: true },
  {
    label: "Person without access",
    googleId: "local-visitor",
    email: "visitor@example.com",
    role: null,
    isVerified: true,
  },
  {
    label: "Person with an unverified address",
    googleId: "local-unverified",
    email: "unverified@example.com",
    role: null,
    isVerified: false,
  },
];
