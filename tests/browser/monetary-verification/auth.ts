// Local-only synthetic identity. Never used by the application entrypoint.
export function useAuth() {
  return { user:{id:"synthetic-a"},isAuthenticated:true,isLoading:false };
}
