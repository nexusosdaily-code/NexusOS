// Independent, hand-specified examples. Do not import the compiler/runtime here.
// Instruction property order, source line numbers and charged cycles are assertions.
const literal = value => ({kind:"literal", value});
const binary = (op,left,right) => ({kind:"binary",op,left:literal(left),right:literal(right)});
const call = value => ({kind:"call",target:{kind:"name",name:"print"},args:[value]});
const core = (id, expression, value, output, cycles) => ({
  id, body:`print(${expression})`, cycles, result:{output:[output],returned:null},
  instructions:[{op:"EVAL",value:call(value),line:2},{op:"HALT",line:2}]
});
const coreCases = [
  core("addition","2 + 3",binary("+",2,3),"5",6),
  core("binary64","0.1 + 0.2",binary("+",0.1,0.2),"0.30000000000000004",6),
  core("division","7 / 2",binary("/",7,2),"3.5",6),
  core("safe-max","9007199254740991",literal(9007199254740991),"9007199254740991",4),
  core("unicode","\"A😀é\"",literal("A😀é"),"\"A😀é\"",4),
  core("escaped-unicode","\"\\u0061\"",literal("a"),"\"a\"",4),
  core("no-normalisation","\"é\" == \"é\"",binary("==","é","é"),"false",6),
  core("boolean-not-integer","true == 1",binary("==",true,1),"false",6),
  core("negative-zero","-0",{kind:"unary",op:"-",value:literal(0)},"0",5),
  core("short-circuit","false && missing",{kind:"binary",op:"&&",left:literal(false),right:{kind:"name",name:"missing"}},"false",5),
  core("negative-remainder","-7 % 3",{kind:"binary",op:"%",left:{kind:"unary",op:"-",value:literal(7)},right:literal(3)},"-1",7),
  core("subtraction","9 - 4",binary("-",9,4),"5",6),
  core("multiplication","6 * 7",binary("*",6,7),"42",6),
  core("inequality","1 != 2",binary("!=",1,2),"true",6),
  core("less","1 < 2",binary("<",1,2),"true",6),
  core("less-equal","2 <= 2",binary("<=",2,2),"true",6),
  core("greater","3 > 2",binary(">",3,2),"true",6),
  core("greater-equal","2 >= 2",binary(">=",2,2),"true",6),
  core("unary-plus","+7",{kind:"unary",op:"+",value:literal(7)},"7",5),
  core("logical-not","!false",{kind:"unary",op:"!",value:literal(false)},"true",5),
  core("or-short-circuit","true || missing",{kind:"binary",op:"||",left:literal(true),right:{kind:"name",name:"missing"}},"true",5),
  core("and-evaluated","true && 7",{kind:"binary",op:"&&",left:literal(true),right:literal(7)},"7",6),
  core("or-evaluated","false || 7",{kind:"binary",op:"||",left:literal(false),right:literal(7)},"7",6),
  core("record","{x: 7}",{kind:"record",entries:[["x",literal(7)]]},'{"x":7}',5),
  core("record-member","{x: 7}.x",{kind:"member",base:{kind:"record",entries:[["x",literal(7)]]},name:"x"},"7",6),
  core("psi-reference",'Ψ(0, 0, "H")',{kind:"call",target:{kind:"name",name:"Ψ"},args:[literal(0),literal(0),literal("H")]},'"Ψ(0,0,H)"',7),
  core("band-helper","physics.band(550)",{kind:"call",target:{kind:"member",base:{kind:"name",name:"physics"},name:"band"},args:[literal(550)]},'"LOGIC"',5),
  core("wavelength-helper",'physics.wavelength("Ψ(0,0,H)")',{kind:"call",target:{kind:"member",base:{kind:"name",name:"physics"},name:"wavelength"},args:[literal("Ψ(0,0,H)")]},'380',5),
  // SI h*c/(550*1e-9), evaluated in the specified binary64 operation order.
  core("energy-helper","physics.energy(550)",{kind:"call",target:{kind:"member",base:{kind:"name",name:"physics"},name:"energy"},args:[literal(550)]},'3.611719740270779e-19',5),
];
// These nm labels are calculated from the published printable-ASCII-average
// formula: round(380 + (mean(uppercase code units)-32)*400/94, 2).
const nm = {CONST:576.6,CALL:545.96,DROP:572.55,HALT:559.79,ADD:528.94,NEG:553.05,FLOORDIV:569.89,MOD:561.56,EQ:562.98,LT:584.26};
const opcodeNm = op => nm[op] ?? Math.round((380 +
  ([...op].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) / op.length - 32) * 400 / 94) * 100) / 100;
const py = (id, source, operations, output) => ({
  id:`py-${id}`,profile:"WLS-PY/1",source,
  instructions:[...operations,["CALL","print",1],["DROP"],["HALT"]]
    .map(([op,...args]) => ({op,nm:opcodeNm(op),line:1,args})),
  cycles:operations.length+3,result:{output:[output]}
});
const pythonProgram = (id, source, code, output, cycles) => ({
  id:`py-${id}`,profile:"WLS-PY/1",source,cycles,result:{output},
  instructions:code.map(([line,op,...args])=>({op,nm:opcodeNm(op),line,args})),
});
export const positive = [
  ...["WLS-CORE/1","WLS-CORE-LAUNCH/2"].flatMap(profile =>
    coreCases.map(({body,...v}) => ({...v,id:`${profile}-${v.id}`,profile,source:`${profile}\n${body}`}))),
  py("addition","print(2 + 3)",[["CONST",2],["CONST",3],["ADD"]],"5"),
  py("floor","print(-7 // 3)",[["CONST",7],["NEG"],["CONST",3],["FLOORDIV"]],"-3"),
  py("modulo","print(-7 % 3)",[["CONST",7],["NEG"],["CONST",3],["MOD"]],"2"),
  py("unicode-order",'print("😀" < "")',[["CONST","😀"],["CONST",""],["LT"]],"False"),
  py("safe-max","print(9007199254740991)",[["CONST",9007199254740991]],"9007199254740991"),
  py("boolean-integer","print(True == 1)",[["CONST",true],["CONST",1],["EQ"]],"True"),
  py("unicode",'print("A😀é")',[["CONST","A😀é"]],"A😀é"),
  ...["WLS-CORE/1","WLS-CORE-LAUNCH/2"].map(profile => ({
    id:`${profile}-cycle-boundary`,profile,
    source:profile+"\n"+"print(1)\n".repeat(681)+"1\n1",
    // 681*(instruction + call + literal) + 2*(instruction + literal) + HALT.
    cycles:2048,result:{output:Array(681).fill("1"),returned:null},
    instructions:[
      ...Array.from({length:681},(_,index)=>({op:"EVAL",value:call(literal(1)),line:index+2})),
      {op:"EVAL",value:literal(1),line:683},{op:"EVAL",value:literal(1),line:684},
      {op:"HALT",line:684}
    ]
  })),
  ...["WLS-CORE/1","WLS-CORE-LAUNCH/2"].map(profile => ({
    id:`${profile}-field-call`,profile,
    source:profile+"\nfield double(value) {\ncollapse(value * 2)\n}\nprint(double(21))",
    cycles:10,result:{output:["Field defined: double(value) — body awaits invocation","42"],returned:null},
    instructions:[
      {op:"DEFINE",name:"double",params:["value"],line:2,agent:false,target:3},
      {op:"RETURN",value:{kind:"binary",op:"*",left:{kind:"name",name:"value"},right:literal(2)},line:3},
      {op:"RETURN",value:literal(null),line:2},
      {op:"EVAL",value:call({kind:"call",target:{kind:"name",name:"double"},args:[literal(21)]}),line:5},
      {op:"HALT",line:5}
    ]
  })),
  py("subtraction","print(9 - 4)",[["CONST",9],["CONST",4],["SUB"]],"5"),
  py("multiplication","print(6 * 7)",[["CONST",6],["CONST",7],["MUL"]],"42"),
  py("unary-plus","print(+7)",[["CONST",7],["POS"]],"7"),
  py("logical-not","print(not False)",[["CONST",false],["NOT"]],"True"),
  py("inequality","print(1 != 2)",[["CONST",1],["CONST",2],["NE"]],"True"),
  py("less-equal","print(2 <= 2)",[["CONST",2],["CONST",2],["LE"]],"True"),
  py("greater","print(3 > 2)",[["CONST",3],["CONST",2],["GT"]],"True"),
  py("greater-equal","print(2 >= 2)",[["CONST",2],["CONST",2],["GE"]],"True"),
  {...py("and-short-circuit","print(False and missing)",[["CONST",false],["JFALSEKEEP",3],["LOAD","missing"]],"False"),cycles:5},
  {...py("or-short-circuit","print(True or missing)",[["CONST",true],["JTRUEKEEP",3],["LOAD","missing"]],"True"),cycles:5},
  py("and-evaluated","print(True and 7)",[["CONST",true],["JFALSEKEEP",3],["CONST",7]],"7"),
  py("or-evaluated","print(False or 7)",[["CONST",false],["JTRUEKEEP",3],["CONST",7]],"7"),
  pythonProgram("assignment","x = 7\nprint(x)",[
    [1,"CONST",7],[1,"STORE","x"],[2,"LOAD","x"],[2,"CALL","print",1],[2,"DROP"],[2,"HALT"],
  ],["7"],6),
  ...[true,false].map(condition=>pythonProgram(condition?"if-else-taken":"if-else-fallback",
    `if ${condition?"True":"False"}:\n    print(1)\nelse:\n    print(2)`,[
      [1,"CONST",condition],[1,"JFALSE",6],[2,"CONST",1],[2,"CALL","print",1],[2,"DROP"],
      [1,"JUMP",9],[4,"CONST",2],[4,"CALL","print",1],[4,"DROP"],[4,"HALT"],
    ],[condition?"1":"2"],condition?7:6)),
  pythonProgram("function-return","def double(x):\n    return x * 2\nprint(double(21))",[
    [1,"FUNC","double","x"],[2,"LOAD","x"],[2,"CONST",2],[2,"MUL"],[2,"RETURN"],
    [1,"CONST",null],[1,"RETURN"],[1,"END"],[3,"CONST",21],[3,"CALL","double",1],
    [3,"CALL","print",1],[3,"DROP"],[3,"HALT"],
  ],["42"],10),
  ...["WLS-CORE/1","WLS-CORE-LAUNCH/2"].flatMap(profile=>[
    {
      id:`${profile}-assignment`,profile,source:`${profile}\nchannel x := 7\nprint(x)`,
      cycles:6,result:{output:["7"],returned:null},
      instructions:[{op:"SET",name:"x",value:literal(7),line:2},
        {op:"EVAL",value:call({kind:"name",name:"x"}),line:3},{op:"HALT",line:3}],
    },
    {
      id:`${profile}-conditional`,profile,source:`${profile}\nresonate when true {\nprint(1)\n}`,
      cycles:6,result:{output:["1"],returned:null},
      instructions:[{op:"JFALSE",value:literal(true),line:2,target:2},
        {op:"EVAL",value:call(literal(1)),line:3},{op:"HALT",line:2}],
    },
    {
      id:`${profile}-output`,profile,source:`${profile}\nemit 7`,
      cycles:3,result:{output:["7"],returned:null},
      instructions:[{op:"OUTPUT",value:literal(7),line:2},{op:"HALT",line:2}],
    },
    {
      id:`${profile}-collapse`,profile,source:`${profile}\ncollapse 7`,
      cycles:2,result:{output:[],returned:7},
      instructions:[{op:"RETURN",value:literal(7),line:2},{op:"HALT",line:2}],
    },
  ]),
];
export const negative = [
  ...["WLS-CORE/1","WLS-CORE-LAUNCH/2"].flatMap(profile => [
    {id:"literal-overflow",body:"print(9007199254740992)",phase:"prepare",error:"Line 2: integer exceeds the exact safe range"},
    {id:"overflow",body:"print(9007199254740991 + 1)",phase:"run",error:"WLS build did not complete"},
    {id:"zero-divisor",body:"print(1 / 0)",phase:"run",error:"WLS build did not complete"},
    {id:"unknown-name",body:"print(missing)",phase:"run",error:"WLS build did not complete"},
    {id:"wallet-denial",body:"wallet.send(1)",phase:"prepare",error:"Line 2: this operation is not supported by the effect-free server launch profile."},
    {id:"dead-branch-denial",body:"resonate when false {\nnetwork.fetch(1)\n}",phase:"prepare",error:"Line 3: this operation is not supported by the effect-free server launch profile."},
    {id:"prototype",body:"print({constructor: 1})",phase:"prepare",error:"Forbidden WLS member: constructor"},
    {id:"definitions-only",body:"field f() {\ncollapse 1\n}",phase:"prepare",error:"Build contains no top-level computation"},
    {id:"noncollection-loop",body:"propagate over 1 {\nprint(1)\n}",phase:"run",error:"WLS build did not complete",
      instructions:[{op:"ITER",value:literal(1),line:2,target:3},
        {op:"EVAL",value:call(literal(1)),line:3},{op:"NEXT",target:0,line:2},{op:"HALT",line:2}]},
    {id:"energy-domain",body:"print(physics.energy(0))",phase:"run",error:"WLS build did not complete"},
    {id:"psi-domain",body:'print(Ψ(256, 0, "H"))',phase:"run",error:"WLS build did not complete"},
  ].map(({body,...v}) => ({...v,id:`${profile}-${v.id}`,profile,source:`${profile}\n${body}`}))),
  ...[
    ["float","print(0.5)","Line 1: Unsupported expression syntax: .","prepare"],
    ["chain","print(1 < 2 < 3)","Line 1: Chained comparisons are outside the supported subset","prepare"],
    ["import","import os","Line 1: Unsupported expression keyword: import","prepare"],
    ["unicode-escape",'print("\\u0061")',"Line 1: String escape is outside the supported subset","prepare"],
    ["overflow","print(9007199254740991 + 1)","Line 1: Integer exceeds the safe integer range","run"],
    ["zero-divisor","print(1 // 0)","Line 1: Division by zero","run"],
    ["external-call",'open("file")',"Line 1: Undefined function: open","run"],
  ].map(([id,source,error,phase]) => ({id:`py-${id}`,profile:"WLS-PY/1",source,error,phase})),
];
