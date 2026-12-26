// Independent instruction assertions for EVERY positive supplementary rule.
// No compiler/runtime imports, parsing source, or observed-output capture.
// Constructors preserve the published insertion-order encoding contract.
const l = value => ({kind:"literal",value});
const n = name => ({kind:"name",name});
const b = (op,left,right) => ({kind:"binary",op,left,right});
const u = (op,value) => ({kind:"unary",op,value});
const r = entries => ({kind:"record",entries});
const m = (base,name) => ({kind:"member",base,name});
const c = (name,...args) => ({kind:"call",target:n(name),args});
const e = (value,line=2) => ({op:"EVAL",value,line});
const p = (value,line=2) => e(c("print",value),line);
const s = (name,value,line=2) => ({op:"SET",name,value,line});
const ret = (value,line) => ({op:"RETURN",value,line});
const jump = (value,line,target) => ({op:"JFALSE",value,line,target});
const expr = (value,cycles) => ({code:[p(value)],cycles});
const assignPrint = (name,value) => ({code:[s(name,value),p(n(name),3)],cycles:6});
const field = (params,value,bodyLine=3,startLine=2) => ({
  op:"DEFINE",name:"f",params,line:startLine,agent:false,target:3,
});
const fieldCode = (params,value,lastValue,args=[],body=e(l(1),3)) => [
  field(params,value),value ? ret(value,3) : body,ret(l(null),2),p(c("f",...args),5),
  ...(lastValue ? [p(lastValue,6)] : []),
];
const fieldRule = (params,value,cycles,args=[],lastValue) =>
  ({code:fieldCode(params,value,lastValue,args),cycles});
export const exactCoreRules = {
  precedence:expr(b("+",l(2),b("*",l(3),l(4))),8),
  parentheses:expr(b("*",b("+",l(2),l(3)),l(4)),8),
  "left-association":expr(b("-",b("-",l(9),l(3)),l(2)),8),
  "numeric-suffixes":{code:[p(l(550)),p(l(10),3)],cycles:7},
  "decimal-exponent":expr(b("+",l(.5),l(10)),6),
  "null-default":assignPrint("x",l(null)),
  "ordinary-assignment":assignPrint("x",l(3)),
  "unicode-name":assignPrint("α",l(7)),
  "record-colon":expr(m(r([["a",l(7)]]),"a"),6),
  "record-assignment":expr(m(r([["a",l(7)]]),"a"),6),
  "record-shorthand":{code:[s("a",l(7)),p(m(r([["a",n("a")]]),"a"),3)],cycles:8},
  "record-newlines":expr(m(r([["a",l(1)],["b",l(2)]]),"b"),7),
  "record-identity":expr(b("==",r([["a",l(1)]]),r([["a",l(1)]])),8),
  "record-alias":{code:[s("x",r([["a",l(1)]])),p(b("==",n("x"),n("x")),3)],cycles:9},
  "empty-record-truth":expr(b("||",r([]),l(7)),5),
  "empty-string-truth":expr(b("||",l(""),l(7)),6),
  "zero-truth":expr(b("||",l(0),l(7)),6),
  "null-truth":expr(b("||",l(null),l(7)),6),
  "and-value":expr(b("&&",l(1),l(7)),6),
  "or-skips-name":expr(b("||",l(1),n("missing")),5),
  "and-skips-name":expr(b("&&",l(0),n("missing")),5),
  "unary-not":expr(u("!",l(null)),5),
  "string-concatenation":expr(b("+",l("a"),l("b")),6),
  "utf16-escape":expr(l("a\n"),4),
  "comment-hash":expr(l("#"),4),
  "comment-slash":expr(l(1),4),
  "comment-semicolon":expr(l(1),4),
  "comment-wave":expr(l(1),4),
  "conditional-symbol":{code:[jump(l(true),2,2),{op:"OUTPUT",value:l(7),line:3}],cycles:5},
  "conditional-false":{code:[jump(l(false),2,2),{op:"OUTPUT",value:n("missing"),line:3},p(l(7),5)],cycles:6},
  "conditional-colon":{code:[jump(l(true),2,2),{op:"OUTPUT",value:l(7),line:3}],cycles:5},
  "annotated-function":fieldRule(["x"],n("x"),8,[l(7)]),
  "function-global-fallback":{
    code:[s("x",l(7)),{...field([],n("x")),line:3,target:4},ret(n("x"),4),ret(l(null),3),p(c("f"),6)],cycles:9,
  },
  "function-local-shadow":{
    code:[s("x",l(3)),{...field(["x"],n("x")),line:3,target:4},ret(n("x"),4),ret(l(null),3),p(c("f",l(7)),6),p(n("x"),7)],cycles:13,
  },
  "implicit-return":fieldRule([],null,9),
  "named-option-record":fieldRule(["x"],m(n("x"),"a"),10,[r([["a",l(7)]])]),
  "label-primary":expr(l(550),4),
  "label-assignment":assignPrint("x",l(7)),
  crlf:assignPrint("x",l(7)),
  "record-label-trailing-comma":expr(m(r([["a",l(7)]]),"a"),6),
  "named-option-assignment":fieldRule(["x"],m(n("x"),"a"),10,[r([["a",l(7)]])]),
  "numeric-annotation":fieldRule(["x"],n("x"),8,[l(7)]),
  "multiline-call":expr(l(7),4),
  "single-quoted-escapes":expr(l("a\r\t\\'\""),4),
};
// HALT is on the last top-level statement's starting line, not its closing line.
const haltLine = {
  "conditional-symbol":2,"conditional-false":5,"conditional-colon":2,
  "annotated-function":5,"function-global-fallback":6,"function-local-shadow":7,
  "implicit-return":5,"named-option-record":5,
  "named-option-assignment":5,"numeric-annotation":5,
};
export function exactCoreProgram(id,profile) {
  const row=exactCoreRules[id];
  if (!row) throw Error(`No independently specified core vector: ${id}`);
  return {program:JSON.stringify({profile,instructions:[...row.code,{op:"HALT",line:haltLine[id] ?? row.code.at(-1).line}]}),cycles:row.cycles};
}

// Opcode labels are independently calculated from the documented ASCII mean,
// not imported from the compiler's opcode table.
const nm = op => Math.round((380+([...op].reduce((sum,ch)=>sum+ch.charCodeAt(0),0)/op.length-32)*400/94)*100)/100;
const py = (ops,cycles) => ({ops,cycles});
const print = (ops,line=1) => [...ops.map(row=>[line,...row]),[line,"CALL","print",1],[line,"DROP"]];
const one = (ops,cycles=ops.length+3) => py(print(ops),cycles);
const functionTail = (start,expression,params=[],bodyLine=2) => [
  [start,"FUNC","f",...params],...expression.map(row=>[bodyLine,...row]),
  [start,"CONST",null],[start,"RETURN"],[start,"END"],
];
export const exactPythonRules = {
  precedence:one([["CONST",2],["CONST",3],["CONST",4],["MUL"],["ADD"]]),
  parentheses:one([["CONST",2],["CONST",3],["ADD"],["CONST",4],["MUL"]]),
  "left-association":one([["CONST",9],["CONST",3],["SUB"],["CONST",2],["SUB"]]),
  "boolean-arithmetic":one([["CONST",true],["CONST",2],["ADD"]]),
  "negative-divisor":py([
    ...print([["CONST",7],["CONST",3],["NEG"],["FLOORDIV"]]),
    ...print([["CONST",7],["CONST",3],["NEG"],["MOD"]],2),
  ],13),
  "boolean-operands":py([
    ...print([["CONST",""],["JTRUEKEEP",3],["CONST",7]]),
    ...print([["CONST",0],["JFALSEKEEP",8],["LOAD","missing"]],2),
  ],10),
  "not-precedence":one([["CONST",1],["CONST",2],["EQ"],["NOT"]]),
  strings:one([["CONST","a"],["CONST","b"],["ADD"]]),
  "print-arguments":py([[1,"CONST","a"],[1,"CONST",7],[1,"CONST",null],[1,"CALL","print",3],[1,"DROP"]],6),
  "trailing-comma":one([["CONST",7]]),
  "leading-zero-zero":one([["CONST",0]]),
  "comment-string":one([["CONST","#"]]),
  escapes:one([["CONST","\b\f"]]),
  crlf:py([[1,"CONST",7],[1,"STORE","x"],...print([["LOAD","x"]],2)],6),
  "bare-cr":py([[1,"CONST",7],[1,"STORE","x"],...print([["LOAD","x"]],2)],6),
  "elif-taken":py([
    [1,"CONST",false],[1,"JFALSE",6],...print([["CONST",1]],2),[1,"JUMP",15],
    [3,"CONST",true],[3,"JFALSE",12],...print([["CONST",2]],4),[3,"JUMP",15],
    ...print([["CONST",3]],6),
  ],9),
  "elif-fallback":py([
    [1,"CONST",false],[1,"JFALSE",6],...print([["CONST",1]],2),[1,"JUMP",15],
    [3,"CONST",false],[3,"JFALSE",12],...print([["CONST",2]],4),[3,"JUMP",15],
    ...print([["CONST",3]],6),
  ],8),
  "global-fallback":py([
    [1,"CONST",7],[1,"STORE","x"],...functionTail(2,[["LOAD","x"],["RETURN"]],[],3),
    ...print([["CALL","f",0]],4),
  ],9),
  "local-shadow":py([
    [1,"CONST",3],[1,"STORE","x"],...functionTail(2,[["LOAD","x"],["RETURN"]],["x"],3),
    ...print([["CONST",7],["CALL","f",1]],4),...print([["LOAD","x"]],5),
  ],13),
  "bare-return":py([
    ...functionTail(1,[["CONST",null],["RETURN"]]),...print([["CALL","f",0]],3),
  ],7),
  "implicit-return":py([
    ...functionTail(1,[["CONST",1],["DROP"]]),...print([["CALL","f",0]],3),
  ],9),
  "unexecuted-function-call":py([
    ...functionTail(1,[["CONST","x"],["CALL","open",1],["DROP"]]),...print([["CONST",7]],3),
  ],5),
  "parenthesized-not":one([["CONST",1],["CONST",true],["NOT"],["ADD"]]),
  "trailing-parameter-comma":py([
    ...functionTail(1,[["LOAD","x"],["RETURN"]],["x"]),...print([["CONST",7],["CALL","f",1]],3),
  ],8),
};
const finalPyLine = {"negative-divisor":2,"boolean-operands":2,crlf:2,"bare-cr":2,
  "elif-taken":6,"elif-fallback":6,"global-fallback":4,"local-shadow":5,
  "bare-return":3,"implicit-return":3,"unexecuted-function-call":3,"trailing-parameter-comma":3};
export function exactPythonProgram(id) {
  const row=exactPythonRules[id];
  if (!row) throw Error(`No independently specified Python vector: ${id}`);
  const instructions=[...row.ops,[finalPyLine[id]??1,"HALT"]]
    .map(([line,op,...args])=>({op,nm:nm(op),line,args}));
  return {program:JSON.stringify({profile:"WLS-PY/1",instructions}),cycles:row.cycles};
}
