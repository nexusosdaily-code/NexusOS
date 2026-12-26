import { useEffect, useState } from "react";
export function useAuth() {
  const [owner, setOwner] = useState("synthetic-a");
  useEffect(() => {
    const change = (e: Event) => setOwner((e as CustomEvent<string>).detail);
    window.addEventListener("synthetic-owner", change);
    return () => window.removeEventListener("synthetic-owner", change);
  }, []);
  return { user: owner ? { id: owner } : null, isAuthenticated: !!owner, isLoading: false };
}
