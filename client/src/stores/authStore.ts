import { create } from "zustand";
import { persist } from "zustand/middleware";

import { AUTH_STORAGE_KEY } from "@/shared/auth.ts";
import { isRecord } from "@/shared/isRecord.ts";

import { type AuthUser, type AuthUserResponse, readAuthUser, toAuthUser } from "./authUser.ts";

/** Who is signed in, and the emails waiting for a code. The requests that change it are `useAuthRequests`'. */
interface AuthState {
  clearSession: (options?: { byUser?: boolean }) => void;
  isAuthenticated: boolean;
  pendingPasswordResetEmail: string | null;
  pendingVerificationEmail: string | null;
  /** The user signed out (rather than the server ending the session): their private pages send them to sign in afresh */
  signedOutByUser: boolean;
  /** The server signed the user in: the store keeps them, and no email waits for its code any more. */
  startSession: (user: AuthUserResponse) => void;
  /** Merge fields into the signed-in user, e.g. after a profile update. */
  updateUser: (patch: Partial<AuthUser>) => void;
  user: AuthUser | null;
}

const SIGNED_OUT = {
  user: null,
  isAuthenticated: false,
  pendingVerificationEmail: null,
  pendingPasswordResetEmail: null,
  signedOutByUser: false,
} as const;

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      ...SIGNED_OUT,

      // An admin's session as another account that ended (Sign In As) sends them to sign in afresh too: their way back
      // is their own pages, never the account's
      clearSession: ({ byUser = false } = {}) => {
        set((state) => ({ ...SIGNED_OUT, signedOutByUser: byUser || !!state.user?.signedInBy }));
      },

      startSession: (user) => {
        set({ ...SIGNED_OUT, user: toAuthUser(user), isAuthenticated: true });
      },

      updateUser: (patch) => {
        set((state) => ({ user: state.user ? { ...state.user, ...patch } : null }));
      },
    }),
    {
      name: AUTH_STORAGE_KEY,
      // Version 0 stored the whole sign-in response, password digest included:
      // drop it, and checkSession (`sessionCheck.ts`) reloads the user from /auth/me.
      version: 1,
      migrate: () => ({ user: null, isAuthenticated: false }),
      partialize: (state) => ({
        user: state.user,
        isAuthenticated: state.isAuthenticated,
      }),
      // Only a user storage holds as one is taken back, signed in if it says so: anything else is signed out, and
      // checkSession asks the server
      merge: (persisted, current) => {
        const user = isRecord(persisted) ? readAuthUser(persisted.user) : null;
        const isAuthenticated = !!user && isRecord(persisted) && persisted.isAuthenticated === true;
        return { ...current, user, isAuthenticated };
      },
    },
  ),
);
