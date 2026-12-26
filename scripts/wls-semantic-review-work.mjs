// Prepare private, ignored review packets. This does not approve registrations,
// execute handlers, load application modules or write a public review result.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import ts from "typescript";
import { buildRegistrationEvidence } from "./wls-registration-evidence.mjs";
const hash = value => createHash("sha256").update(value).digest("hex");
const root = "generated-artifacts/wls-semantic-review/source-closure-2";
const scopeNode = node => ts.isSourceFile(node) || ts.isBlock(node) || ts.isFunctionLike(node) || ts.isCatchClause(node);
function bindingNames(node) {
  if (ts.isIdentifier(node)) return [node.text];
  if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node))
    return node.elements.flatMap(e => ts.isBindingElement(e) ? bindingNames(e.name) : []);
  return [];
}
export function semanticSourceContext(source, text, declarations) {
  const sourceLines=text.split("\n");
  const ast = ts.createSourceFile(source, text, ts.ScriptTarget.Latest, true,
    source.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const scopes = new Map(), routes = new Map(), methods = new Map();
  const location = node => {
    const point=ast.getLineAndCharacterOfPosition(node.getStart(ast));
    return {line:point.line+1,column:point.character+1};
  };
  const addBinding = (scope,name,node) => {
    if (!scope) return;
    if (!scopes.has(scope)) scopes.set(scope,new Map());
    scopes.get(scope).set(name,node);
  };
  function visit(node, scope) {
    if (ts.isFunctionDeclaration(node) && node.name) addBinding(scope,node.name.text,node);
    if (ts.isClassDeclaration(node) && node.name) addBinding(scope,node.name.text,node);
    if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
      const name=node.name.text;
      if(!methods.has(name))methods.set(name,[]);
      methods.get(name).push(node);
    }
    if (ts.isVariableDeclaration(node)) for(const name of bindingNames(node.name)) addBinding(scope,name,node);
    if (ts.isImportDeclaration(node)) {
      const c=node.importClause;
      if(c?.name)addBinding(ast,c.name.text,node);
      const b=c?.namedBindings;
      if(b && ts.isNamespaceImport(b))addBinding(ast,b.name.text,node);
      if(b && ts.isNamedImports(b))for(const e of b.elements)addBinding(ast,e.name.text,node);
    }
    const active=scopeNode(node)?node:scope;
    if (ts.isFunctionLike(node))for(const p of node.parameters)for(const name of bindingNames(p.name))addBinding(active,name,p);
    if (ts.isCatchClause(node)&&node.variableDeclaration)
      for(const name of bindingNames(node.variableDeclaration.name))addBinding(active,name,node.variableDeclaration);
    if (ts.isCallExpression(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const p=location(node);
      routes.set(`${p.line}:${p.column}`,node);
    }
    ts.forEachChild(node,child=>visit(child,active));
  }
  visit(ast,ast);
  const lookup = (name,at) => {
    for(let parent=at;parent;parent=parent.parent){
      const found=scopes.get(parent)?.get(name);
      if(found)return found;
    }
  };
  const quoted = node => {
    const start=ast.getLineAndCharacterOfPosition(node.getStart(ast)).line;
    const end=ast.getLineAndCharacterOfPosition(node.end).line;
    return sourceLines.slice(start,end+1).map((line,index)=>`${start+index+1}|${line}`).join("\n");
  };
  const preamble=ast.statements.filter(ts.isImportDeclaration).map(quoted).join("\n");
  return declarations.map(row=>{
    const node=routes.get(`${row.line}:${row.column}`);
    if(!node)throw new Error(`Missing exact AST registration at ${source}:${row.line}:${row.column}`);
    const scope = ts.isJsxOpeningElement(node) && ts.isJsxElement(node.parent) ? node.parent : node;
    const helpers=new Map(), unresolved=new Set(), limits=[], candidateMethods=new Set();
    const collect = (fragment,depth) => {
      if(depth>3){limits.push("dependency-depth");return;}
      const walk = n => {
        if(ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)){
          const name=n.expression.name.text;
          const candidates=methods.get(name)??[];
          if(candidates.length===1){
            const method=candidates[0],key=method.getStart(ast);
            if(!helpers.has(key)){
              if(helpers.size>=40){unresolved.add(name);limits.push("dependency-count");}
              else {
                const snippet=quoted(method);
                if(snippet.length<=16000){
                  helpers.set(key,snippet);
                  candidateMethods.add(name);
                  collect(method,depth+1);
                }else {unresolved.add(name);limits.push(`large-method:${name}`);}
              }
            }
          }else if(candidates.length>1)unresolved.add(`ambiguous-method:${name}`);
        }
        if(ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent)&&n.parent.name===n) &&
          !(ts.isPropertyAssignment(n.parent)&&n.parent.name===n) &&
          !(ts.isVariableDeclaration(n.parent)&&n.parent.name===n)){
          const declaration=lookup(n.text,n);
          if(declaration && (declaration.getStart(ast)<scope.getStart(ast) || declaration.end>scope.end)){
            const key=declaration.getStart(ast);
            if(!helpers.has(key)){
              if(helpers.size>=40){limits.push("dependency-count");return;}
              const snippet=quoted(declaration);
              if(snippet.length>16000){unresolved.add(n.text);limits.push(`large-dependency:${n.text}`);return;}
              helpers.set(key,snippet);
              if(!ts.isImportDeclaration(declaration)&&!ts.isParameter(declaration))collect(declaration,depth+1);
            }
          }
        }
        ts.forEachChild(n,walk);
      };
      walk(fragment);
    };
    collect(scope,0);
    const dependencySnippets=[...new Set([preamble,...helpers.values()])].filter(Boolean);
    const context=dependencySnippets.join("\n\n");
    if(context.length>100000)limits.push("large-context");
    return {
      id:hash(JSON.stringify([row.source,row.method,row.path,row.occurrence])),
      declaration:row, sourceSha256:hash(text), registration:quoted(scope),
      dependencySnippets, unresolvedSymbols:[...unresolved].sort(),
      analysisLimits:[...new Set(limits)].sort(), candidateMethodSymbols:[...candidateMethods].sort(),
      caution:"Declarations are not execution evidence. Local method bodies are name-matched candidates, not proven receiver types. Imported implementations, upstream mounts, caller-controlled data, background callers and transitive host behavior need corroboration. No review status is promoted by preparing this packet.",
    };
  });
}
export function prepareSemanticPackets() {
  const evidence=buildRegistrationEvidence();
  // Preserve all declarations for context, but do not duplicate already reviewed
  // rows or initial component rows in the pending-work packets.
  const rows=evidence.rows.filter(row=>row.reviewStatus==="pending");
  const sources=[...new Set(rows.map(row=>row.source))];
  mkdirSync(root,{recursive:true});
  const packets=[];
  for(const source of sources){
    const units=semanticSourceContext(source,readFileSync(source,"utf8"),rows.filter(row=>row.source===source));
    let batch=[],size=0;
    const flush=()=>{
      if(!batch.length)return;
      const path=`${root}/packet-${String(packets.length+1).padStart(3,"0")}.json`;
      const packet=compactPacket(source,batch);
      const bytes=JSON.stringify(packet,null,2)+"\n";
      writeFileSync(path,bytes);
      packets.push({path,source,count:batch.length,bytes:Buffer.byteLength(bytes),ids:batch.map(row=>row.id)});
      batch=[];size=0;
    };
    for(const unit of units){
      const candidate=compactPacket(source,[...batch,unit]);
      if(batch.length>=40 || Buffer.byteLength(JSON.stringify(candidate,null,2))>180000)flush();
      batch.push(unit);size++;
    }
    flush();
  }
  const index={scope:"Unapproved review work; not a completed inventory",total:rows.length,packets};
  writeFileSync(`${root}/index.json`,JSON.stringify(index,null,2)+"\n");
  return index;
}
export function compactPacket(source,units) {
  const dependencies=new Map();
  const rows=units.map(({dependencySnippets,...unit})=>({
    ...unit,
    dependencyRefs:dependencySnippets.map(text=>{
      const id=hash(text);dependencies.set(id,{id,source,numberedSource:text});return id;
    }),
  }));
  return {source,scope:"source-semantic-review-draft-only",dependencies:[...dependencies.values()],units:rows};
}
export function validateSemanticDraft(packet,draft,sourceText,expectedDeclarations) {
  const errors=[];
  const identity=row=>hash(JSON.stringify([row.source,row.method,row.path,row.occurrence]));
  const expected=new Map(expectedDeclarations.filter(row=>row.source===packet.source).map(row=>[identity(row),row]));
  const units=packet.units??[];
  if(!units.length || new Set(units.map(row=>row.id)).size!==units.length)errors.push("empty-or-duplicate-packet");
  if(units.some(row=>!expected.has(row.id)))errors.push("unknown-registration");
  else {
    const regenerated=compactPacket(packet.source,semanticSourceContext(packet.source,sourceText,units.map(row=>expected.get(row.id))));
    if(JSON.stringify(regenerated)!==JSON.stringify(packet))errors.push("source-or-context-drift");
  }
  if(draft.status!=="draft-not-approved")errors.push("invalid-draft-status");
  if(draft.source!==packet.source || draft.sourceSha256!==hash(sourceText))errors.push("source-binding-mismatch");
  if(draft.packetDigest!==hash(JSON.stringify(packet)))errors.push("packet-binding-mismatch");
  const rows=Array.isArray(draft.rows)?draft.rows:[];
  const expectedIds=new Set(units.map(row=>row.id));
  if(rows.length!==expectedIds.size || new Set(rows.map(row=>row.id)).size!==rows.length ||
    rows.some(row=>!expectedIds.has(row.id)))errors.push("missing-duplicate-or-unexpected-review");
  const dependencies=new Map(packet.dependencies.map(row=>[row.id,row.numberedSource]));
  const sourceLines=sourceText.split("\n");
  const fields=["id","operation","authority","effects","privacy","workflow","citations","gaps"];
  for(const row of rows){
    if(Object.keys(row).some(key=>!fields.includes(key)) || fields.some(key=>typeof row[key]!=="string")){
      errors.push(`invalid-row-fields:${row.id}`);continue;
    }
    const unit=units.find(unit=>unit.id===row.id);
    if(!unit)continue;
    const supplied=new Set([unit.registration,...unit.dependencyRefs.map(id=>dependencies.get(id)??"")]
      .flatMap(fragment=>fragment.split("\n").map(line=>Number(line.match(/^(\d+)\|/)?.[1]))).filter(Number.isFinite));
    if(!row.citations.trim())errors.push(`missing-citations:${row.id}`);
    for(const citation of row.citations.split(";")){
      const match=citation.trim().match(/^(\d+)\s*:\s*(.+)$/);
      const line=match?Number(match[1]):0;
      const symbol=match?.[2].replace(/^`|`$/g,"");
      if(!match || !supplied.has(line) || !sourceLines[line-1]?.includes(symbol))
        errors.push(`invalid-citation:${row.id}:${citation.trim()}`);
    }
  }
  return {
    structurallyConsistent:errors.length===0,errors,
    semanticAcceptance:false,independentVerification:false,stageAcceptance:false,
    caution:"Matching source coordinates and complete IDs do not validate prose, receiver identity, upstream authority or transitive effects. Corroboration is still required.",
  };
}
if(process.argv[1]?.endsWith("/wls-semantic-review-work.mjs")){
  const index=prepareSemanticPackets();
  console.log(JSON.stringify({pending:index.total,packets:index.packets.length,sources:new Set(index.packets.map(p=>p.source)).size}));
}
