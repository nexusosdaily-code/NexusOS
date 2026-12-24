// This fixture never imports the application auth provider or configured accounts.
export function useAuth() {
  return { user: { id: new URL(location.href).searchParams.get("account") ?? "synthetic-a" } };
}
