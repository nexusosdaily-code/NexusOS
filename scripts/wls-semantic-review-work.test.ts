import { describe, expect, it } from "vitest";
import { semanticSourceContext, compactPacket, validateSemanticDraft } from "./wls-semantic-review-work.mjs";
import { createHash } from "node:crypto";

describe("Source-semantic review packets",()=>{
  it("retains exact registration lines and local guard bodies without executing them",()=>{
    const source='const guard = () => { throw new Error("must not execute"); };\napp.get("/a", guard, (req,res)=>res.json({ok:true}));';
    const [packet]=semanticSourceContext("example.ts",source,[{source:"example.ts",method:"GET",path:"/a",occurrence:0,line:2,column:1}]);
    expect(packet.registration).toContain('2|app.get("/a"');
    expect(packet.dependencySnippets.join("\n")).toContain('1|const guard');
    expect(packet.caution).toContain("not execution evidence");
    expect(packet).not.toHaveProperty("reviewStatus");
  });
  it("distinguishes shadowed local guards instead of borrowing another handler's authority",()=>{
    const source='function first(){const gate=()=>false;\napp.post("/a",gate);}\nfunction second(){const gate=()=>true;\napp.post("/b",gate);}';
    const [a,b]=semanticSourceContext("example.ts",source,[
      {source:"example.ts",method:"POST",path:"/a",occurrence:0,line:2,column:1},
      {source:"example.ts",method:"POST",path:"/b",occurrence:0,line:4,column:1},
    ]);
    expect(a.dependencySnippets.join("\n")).toContain("gate=()=>false");
    expect(a.dependencySnippets.join("\n")).not.toContain("gate=()=>true");
    expect(b.dependencySnippets.join("\n")).toContain("gate=()=>true");
  });
  it("deduplicates shared source without dropping per-row dependency associations",()=>{
    const rows=[1,2].map(i=>({id:String(i),dependencySnippets:["1|const shared = 1;",`${i+1}|const own${i}=1;`]}));
    const result=compactPacket("example.ts",rows);
    expect(result.dependencies).toHaveLength(3);
    expect(result.units).toHaveLength(2);
    expect(result.units[0].dependencyRefs[0]).toBe(result.units[1].dependencyRefs[0]);
    expect(result.units[0].dependencyRefs[1]).not.toBe(result.units[1].dependencyRefs[1]);
    expect(result.units[0]).not.toHaveProperty("dependencySnippets");
  });
  it("rejects a stale or invented source coordinate rather than assigning the wrong handler",()=>{
    expect(()=>semanticSourceContext("example.ts",'app.get("/a", handler);',[
      {source:"example.ts",method:"GET",path:"/a",occurrence:0,line:2,column:1},
    ])).toThrow("Missing exact AST registration");
  });
  it("includes local method bodies as explicitly qualified candidates, not proven call targets",()=>{
    const source='class Records { owned(actor){ if(!actor)throw Error("denied"); return []; } }\nconst service = new Records();\napp.get("/owned", (req,res)=>res.json(service.owned(req.user)));';
    const [row]=semanticSourceContext("example.ts",source,[
      {source:"example.ts",method:"GET",path:"/owned",occurrence:0,line:3,column:1},
    ]);
    expect(row.candidateMethodSymbols).toContain("owned");
    expect(row.dependencySnippets.join("\n")).toContain('throw Error("denied")');
    expect(row.caution).toContain("not proven receiver types");
  });
  const source='app.get("/a", handler);';
  const declaration={source:"example.ts",method:"GET",path:"/a",occurrence:0,line:1,column:1};
  const packet=()=>compactPacket("example.ts",semanticSourceContext("example.ts",source,[declaration]));
  const digest=(text:string)=>createHash("sha256").update(text).digest("hex");
  const draft=(p=packet())=>({
    status:"draft-not-approved",source:"example.ts",sourceSha256:digest(source),packetDigest:digest(JSON.stringify(p)),
    rows:[{id:p.units[0].id,operation:"Read endpoint",authority:"Delegated handler requires review",
      effects:"Not established",privacy:"Not established",workflow:"Not established",citations:"1:app.get",gaps:"Review the imported handler"}],
  });
  it("checks a draft's evidence without certifying its semantic claims",()=>{
    const result=validateSemanticDraft(packet(),draft(),source,[declaration]);
    expect(result.structurallyConsistent).toBe(true);
    expect(result.semanticAcceptance).toBe(false);
    expect(result.independentVerification).toBe(false);
    expect(result.stageAcceptance).toBe(false);
  });
  it.each(["missing","duplicate","unexpected"])("rejects %s review rows",kind=>{
    const d=draft();
    if(kind==="missing")d.rows=[];
    if(kind==="duplicate")d.rows.push(d.rows[0]);
    if(kind==="unexpected")d.rows[0].id="invented";
    expect(validateSemanticDraft(packet(),d,source,[declaration]).errors).toContain("missing-duplicate-or-unexpected-review");
  });
  it.each(["2:handler","1:authenticate","0:app.get"])("rejects unsupported citations %s",citation=>{
    const d=draft();d.rows[0].citations=citation;
    expect(validateSemanticDraft(packet(),d,source,[declaration]).structurallyConsistent).toBe(false);
  });
  it("rejects changes to source, supplied context, packet binding or approval labels",()=>{
    const p=packet(),d=draft(p);
    expect(validateSemanticDraft(p,d,source+"\n",[declaration]).structurallyConsistent).toBe(false);
    d.packetDigest="changed";
    expect(validateSemanticDraft(p,d,source,[declaration]).errors).toContain("packet-binding-mismatch");
    d.packetDigest=digest(JSON.stringify(p));d.status="approved";
    expect(validateSemanticDraft(p,d,source,[declaration]).errors).toContain("invalid-draft-status");
    p.units[0].registration+=' extra context';
    expect(validateSemanticDraft(p,draft(p),source,[declaration]).errors).toContain("source-or-context-drift");
  });
  it("rejects extra self-certification fields in a review row",()=>{
    const d=draft();
    Object.assign(d.rows[0],{approved:true});
    expect(validateSemanticDraft(packet(),d,source,[declaration]).structurallyConsistent).toBe(false);
  });
});
