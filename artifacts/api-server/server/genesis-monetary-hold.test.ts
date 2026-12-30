import {expect,it,vi} from "vitest";
import {seedGenesisBlock} from "./genesis";
const probe=vi.hoisted(()=>({imports:0}));
vi.mock("./db",()=>{probe.imports++;throw new Error("Historical writes forbidden in this fixture");});
it("does not open a database path or rewrite historical blocks during the verification hold",async()=>{
  const error=vi.spyOn(console,"error").mockImplementation(()=>{});
  try{
    await seedGenesisBlock();
    expect(probe.imports).toBe(0);
    expect(error).not.toHaveBeenCalled();
  }finally{error.mockRestore();}
});
