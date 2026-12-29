// Isolated synthetic identity. Never imported by the application build.
export const identity = { user: { id: "local-a", username: "Local A" } as { id: string; username: string } | null };
export const useAuth = () => ({ user: identity.user, isAuthenticated: !!identity.user, isLoading: false });
