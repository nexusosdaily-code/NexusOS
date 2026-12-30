// Independent boundary inputs. No implementation imports or captured answers.
const literal = value => ({kind:"literal",value});
const core = (profile,instructions) => JSON.stringify({profile,instructions});
const evalCode = value => [{op:"EVAL",value,line:2},{op:"HALT",line:2}];
const pyNm = op => Math.round((380+([...op].reduce((s,c)=>s+c.charCodeAt(0),0)/op.length-32)*400/94)*100)/100;
const pyCode = rows => rows.map(([op,...args])=>({op,nm:pyNm(op),line:1,args}));
export function boundaryRules() {
  const rows=[];
  const add=(id,kind,input,accepted,profile="WLS-PY/1",error="")=>rows.push({id,kind,input,accepted,profile,error});
  for (const profile of ["WLS-CORE/1","WLS-CORE-LAUNCH/2"]) {
    const prefix=profile+":";
    const program=instructions=>core(profile,instructions);
    for (const count of [2047,2048,2049]) {
      add(prefix+`import-instructions-${count}`,"core-import",
        program([...Array.from({length:count-1},()=>({op:"EVAL",value:literal(1),line:2})),{op:"HALT",line:2}]),
        count<=2048,profile);
    }
    for (const depth of [63,64,65]) {
      let value=literal(1);
      for(let i=0;i<depth;i++) value={kind:"unary",op:"+",value};
      add(prefix+`import-depth-${depth}`,"core-import",program(evalCode(value)),depth<=64,profile);
    }
    for(const count of [8191,8192,8193]) {
      // root call + target name + argument names; below the outer byte cap.
      const value={kind:"call",target:{kind:"name",name:"print"},
        args:Array.from({length:count-2},()=>({kind:"name",name:"a"}))};
      add(prefix+`import-nodes-${count}`,"core-import",program(evalCode(value)),count<=8192,profile);
      const params=Array.from({length:count},(_,i)=>"p"+i);
      add(prefix+`retained-import-parameters-${count}`,"core-import",program([
        {op:"DEFINE",name:"f",params,line:2,agent:false,target:2},
        {op:"RETURN",value:literal(null),line:3},
        {op:"EVAL",value:literal(1),line:4},{op:"HALT",line:4},
      ]),count<=8192,profile);
    }
    for(const count of [65535,65536,65537])
      add(prefix+`retained-import-name-${count}`,"core-import",
        program(evalCode({kind:"name",name:"a".repeat(count)})),count<=65536,profile);
    for (const count of [127,128,129]) {
      const value={kind:"record",entries:Array.from({length:count},(_,i)=>["a"+i,literal(0)])};
      add(prefix+`value-members-${count}`,"replay",program(evalCode(value)),count<=128,profile);
    }
    for (const count of [1023,1024,1025]) {
      const leaves=count-9;
      const value={kind:"record",entries:Array.from({length:8},(_,i)=>["r"+i,{
        kind:"record",entries:Array.from({length:Math.floor(leaves/8)+(i<leaves%8?1:0)},(_,j)=>["k"+j,literal(0)]),
      }])};
      add(prefix+`value-nodes-${count}`,"replay",program(evalCode(value)),count<=1024,profile);
    }
    for (const count of [65535,65536,65537]) {
      // The retained literal fast path does not invoke checked(). Arithmetic
      // results do. Pin both rather than inventing a universal literal limit.
      add(prefix+`retained-literal-text-${count}`,"replay",program(evalCode(literal("x".repeat(count)))),true,profile);
      add(prefix+`checked-value-text-${count}`,"replay",program(evalCode({
        kind:"binary",op:"+",left:literal("x".repeat(count)),right:literal(""),
      })),count<=65536,profile);
    }
    for (const count of [31,32,33]) {
      // Each record wrapper adds one value depth. Limit is 32, root is zero.
      let value=literal(0);
      for(let i=0;i<count;i++) value={kind:"record",entries:[["x",value]]};
      add(prefix+`value-depth-${count}`,"replay",program(evalCode(value)),count<=32,profile);
    }
    const base=evalCode(literal(1));
    for(const [id,change] of [
      ["unknown-op",c=>{c[0].op="FETCH";}],
      ["zero-line",c=>{c[0].line=0;}],
      ["fractional-line",c=>{c[0].line=1.5;}],
      ["agent-authority",c=>{c[0].agent=true;}],
      ["extra-instruction-key",c=>{c[0].authority="wallet";}],
      ["missing-halt",c=>{c.pop();}],
      ["unknown-expression",c=>{c[0].value={kind:"host"};}],
      ["unknown-operator",c=>{c[0].value={kind:"binary",op:"**",left:literal(1),right:literal(2)};}],
      ["unknown-unary",c=>{c[0].value={kind:"unary",op:"~",value:literal(1)};}],
      ["bad-record-pair",c=>{c[0].value={kind:"record",entries:[["x"]]};}],
      ["host-call",c=>{c[0].value={kind:"call",target:{kind:"name",name:"fetch"},args:[]};}],
      ["empty-name",c=>{c[0].value={kind:"name",name:""};}],
      ["prototype-name",c=>{c[0].value={kind:"name",name:"prototype"};}],
      ["negative-jump",c=>{c[0]={op:"JFALSE",value:literal(false),target:-1,line:2};}],
      ["out-of-range-jump",c=>{c[0]={op:"JFALSE",value:literal(false),target:2,line:2};}],
      ["duplicate-function",c=>{c.splice(0,1,
        {op:"DEFINE",name:"f",params:[],agent:false,line:2,target:2},
        {op:"RETURN",value:literal(null),line:2},
        {op:"DEFINE",name:"f",params:[],agent:false,line:3,target:4},
        {op:"RETURN",value:literal(null),line:3});}],
    ]) {
      const code=structuredClone(base);change(code);
      add(prefix+id,"core-import",program(code),false,profile);
    }
    const good=program(base);
    add(prefix+"leading-whitespace","core-import"," "+good,false,profile);
    add(prefix+"noncanonical-keys","core-import",JSON.stringify({instructions:base,profile}),false,profile);
    add(prefix+"profile-substitution","core-import",core("WLS-PY/1",base),false,profile);
    add(prefix+"missing-profile","core-import",JSON.stringify({instructions:base}),false,profile);
    // The canonical program ceiling is UTF-8 bytes, not JS code units.
    const overhead=new TextEncoder().encode(program(evalCode(literal("")))).length;
    for(const size of [262143,262144,262145]) {
      const text=program(evalCode(literal("x".repeat(size-overhead))));
      add(prefix+`import-bytes-${size}`,"core-import",text,size<=262144,profile);
    }
    const wide=program(evalCode(literal("é".repeat(Math.floor((262144-overhead)/2)+1))));
    add(prefix+"import-multibyte","core-import",wide,false,profile);
    // Parser depth is distinct from the imported expression depth.
    for(const count of [60,61,62])
      add(prefix+`source-expression-depth-${count}`,"prepare",
        `${profile}\nprint(${"(".repeat(count)}1${")".repeat(count)})`,count<=61,profile);
    for(const count of [63,64,65]) {
      const params=Array.from({length:count},(_,i)=>"p"+i).join(",");
      add(prefix+`source-parameters-${count}`,"prepare",
        `${profile}\nfield f(${params}) {\ncollapse 1\n}\nprint(1)`,count<=64,profile);
    }
    if(profile==="WLS-CORE-LAUNCH/2")
      for(const count of [127,128,129])
        add(prefix+`numeric-token-${count}`,"prepare",`${profile}\nprint(${"0".repeat(count)})`,count<=128,profile);
  }
  for(const count of [16383,16384,16385])
    add(`extended-tokens-${count}`,"extended-parse","WLS-CORE-LAUNCH/2"+"\n".repeat(count),count<=16384,"WLS-CORE-LAUNCH/2");
  // Python parser source and translated assembly have separate 64-K limits.
  for(const count of [65535,65536,65537])
    add(`python-source-${count}`,"prepare","print(1)\n#"+"x".repeat(count-10),count<=65536);
  for(const count of [255,256,257]) {
    const code=pyCode([...Array.from({length:count},()=>["CONST",1]),["CALL","print",count],["DROP"],["HALT"]]);
    add(`python-stack-and-arguments-${count}`,"replay",core("WLS-PY/1",code),count<=256);
    const params=Array.from({length:count},(_,i)=>"p"+i);
    add(`python-import-parameters-${count}`,"replay",core("WLS-PY/1",
      pyCode([["FUNC","f",...params],["CONST",null],["RETURN"],["END"],["CONST",1],["DROP"],["HALT"]])),count<=256);
  }
  for(const count of [65535,65536,65537]) {
    add(`python-output-${count}`,"replay",core("WLS-PY/1",
      pyCode([["CONST","x".repeat(count-1)],["CALL","print",1],["DROP"],["HALT"]])),count<=65536);
    const assembly='// WLS-PY/1 — independent assembly boundary\n@576.6nm CONST {"line":1,"args":[1]}\n@559.79nm HALT {"line":1,"args":[]}\n#';
    // Assembly comments use //, not Python's source # comment.
    const head=assembly.slice(0,-1)+"//";
    add(`python-assembly-${count}`,"python-assembly",head+"x".repeat(count-head.length),count<=65536);
  }
  for(const profile of ["WLS-CORE/1","WLS-CORE-LAUNCH/2","WLS-PY/1"]) {
    for(const depth of [31,32,33]) {
      const python=profile==="WLS-PY/1";
      const definitions=Array.from({length:depth},(_,i)=>{
        const result=i===depth-1?"1":`f${i+1}()`;
        return python?`def f${i}():\n  return ${result}`:`field f${i}() {\ncollapse ${result}\n}`;
      }).join("\n");
      add(`${profile}:call-depth-${depth}`,"source-run",
        `${python?"":profile+"\n"}${definitions}\nprint(f0())`,depth<=32,profile);
    }
  }
  const base=pyCode([["CONST",1],["CALL","print",1],["DROP"],["HALT"]]);
  for(const [id,change] of [
    ["unknown-op",c=>{c[0].op="FETCH";}],
    ["wrong-label",c=>{c[0].nm=1;}],
    ["extra-key",c=>{c[0].extra=true;}],
    ["missing-key",c=>{delete c[0].line;}],
    ["zero-line",c=>{c[0].line=0;}],
    ["fractional-line",c=>{c[0].line=1.5;}],
    ["unsafe-integer",c=>{c[0].args=[9007199254740992];}],
    ["wrong-arity",c=>{c[0].args=[];}],
    ["bad-identifier",c=>{c[0]={...pyCode([["LOAD","bad name"]])[0]};}],
    ["early-halt",c=>{c[0]=pyCode([["HALT"]])[0];}],
    ["no-halt",c=>{c.pop();}],
    ["return-outside-frame",c=>{c[0]=pyCode([["RETURN"]])[0];}],
    ["end-outside-frame",c=>{c[0]=pyCode([["END"]])[0];}],
    ["self-jump",c=>{c[0]=pyCode([["JUMP",0]])[0];}],
    ["outside-jump",c=>{c[0]=pyCode([["JUMP",4]])[0];}],
    ["fractional-jump",c=>{c[0]=pyCode([["JUMP",1.5]])[0];}],
    ["stack-underflow",c=>{c[0]=pyCode([["DROP"]])[0];}],
    ["call-underflow",c=>{c[0]=pyCode([["CALL","print",1]])[0];}],
  ]) {
    const code=structuredClone(base);change(code);
    add("python-"+id,"replay",core("WLS-PY/1",code),false);
  }
  return rows;
}
