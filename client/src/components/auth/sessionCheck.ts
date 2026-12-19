import { useAuthStore } from "@/client/src/stores/authStore.ts";
import type { AuthUser } from "@/client/src/stores/authUser.ts";

/**
 * Reconciles the store with the server's cookie, as the app opens a private page: `fetchUser` asks `/auth/me` through
 * the query client. A user the store remembers renders the page meanwhile, and gives way to the server's when it's
 * another (or takes its admin standing, and the admin who signed in as them, when either changed); a 401 signs them
 * out, as any query's does, and another failure (offline) keeps them. With no user remembered, the session is the
 * server's user, and one it refuses is no session.
 */
export function checkSession(fetchUser: () => Promise<AuthUser>) {
  const { isAuthenticated, startSession } = useAuthStore.getState();
  return fetchUser().then(
    (user) => {
      const remembered = useAuthStore.getState().user;
      if (user.id !== remembered?.id) startSession(user);
      // Made an admin, or no longer one, since the store kept them: the sidebar's Admin follows the server's. So does
      // the admin who signed in as them (Sign In As), whose banner shows
      else if (user.isAdmin !== remembered.isAdmin || user.signedInBy?.id !== remembered.signedInBy?.id)
        useAuthStore.getState().updateUser({ isAdmin: user.isAdmin, signedInBy: user.signedInBy });
    },
    () => {
      if (!isAuthenticated) useAuthStore.setState({ user: null, isAuthenticated: false });
    },
  );
}
