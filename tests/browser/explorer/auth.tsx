import { createContext, useContext, useState, type ReactNode } from "react";
const Context=createContext({user:null as null|{id:string},isAuthenticated:false,isLoading:false});
export function useAuth(){return useContext(Context);}
export function FixtureAuth({children}:{children:ReactNode}){
  const [id,setId]=useState<string|null>(null);
  return <Context.Provider value={{user:id?{id}:null,isAuthenticated:!!id,isLoading:false}}>
    <aside className="flex flex-wrap gap-2 bg-slate-900 p-3 text-xs text-white">
      <p className="w-full">Isolated synthetic explorer — no real accounts, funds or providers.</p>
      <label>Synthetic clipboard paste target<input aria-label="Synthetic clipboard paste target" /></label>
      <button onClick={()=>setId("synthetic-a")}>Use synthetic owner A</button>
      <button onClick={()=>setId("synthetic-b")}>Use synthetic owner B</button>
      <button onClick={()=>setId(null)}>Synthetic sign out</button>
    </aside>{children}
  </Context.Provider>;
}
