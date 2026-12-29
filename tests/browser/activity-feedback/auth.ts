// Resolved only by the isolated browser fixture's build.
export function useAuth() {
  return { user: { id: "synthetic-owner", username: "Synthetic" }, isAuthenticated: true, isLoading: false };
}
