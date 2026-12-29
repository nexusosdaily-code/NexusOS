import {useSyncExternalStore} from "react";
let owner:string|undefined="synthetic-a";
const listeners=new Set<()=>void>();
export function setOwner(id:string|undefined){owner=id;for(const listener of listeners)listener();}
export function useAuth(){
  const id=useSyncExternalStore(fn=>{listeners.add(fn);return()=>{listeners.delete(fn);};},()=>owner);
  return {user:id?{id}:undefined,isAuthenticated:!!id,isLoading:false};
}
