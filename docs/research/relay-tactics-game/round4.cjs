const crypto=require("crypto");
const DIM=51n,N=5000,K=8,NEED=6,PIECES=10;
let seed=1;const rnd=()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const ri=n=>Math.floor(rnd()*n);
const rid=()=>(BigInt(ri(2**25))<<26n)|BigInt(ri(2**26));
const key=s=>BigInt("0x"+crypto.createHash("sha256").update(s).digest("hex").slice(0,16))>>13n;
const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
const EXP=[],LOG=[];for(let i=0,x=1;i<255;i++){EXP[i]=x;LOG[x]=i;x<<=1;if(x&256)x^=0x11d}
const mul=(a,b)=>a&&b?EXP[(LOG[a]+LOG[b])%255]:0,inv=a=>EXP[(255-LOG[a])%255];
const row=i=>Array.from({length:NEED},(_,j)=>i<NEED?+(i===j):inv(i^j));
function encode(data){const L=Math.ceil(data.length/NEED),d=Array.from({length:NEED},(_,j)=>{const b=Buffer.alloc(L);data.copy(b,0,j*L,(j+1)*L);return b});
 return Array.from({length:PIECES},(_,i)=>{const r=row(i),o=Buffer.alloc(L);for(let j=0;j<NEED;j++)for(let x=0;x<L;x++)o[x]^=mul(r[j],d[j][x]);return o})}
function decode(got,len){const M=got.map(([i,b])=>[row(i),Buffer.from(b)]);
 for(let c=0;c<NEED;c++){let p=c;while(!M[p][0][c])p++;[M[c],M[p]]=[M[p],M[c]];const f=inv(M[c][0][c]);M[c][0]=M[c][0].map(v=>mul(v,f));for(let x=0;x<M[c][1].length;x++)M[c][1][x]=mul(M[c][1][x],f);
  for(let r=0;r<NEED;r++)if(r!==c&&M[r][0][c]){const g=M[r][0][c];M[r][0]=M[r][0].map((v,j)=>v^mul(g,M[c][0][j]));for(let x=0;x<M[r][1].length;x++)M[r][1][x]^=mul(g,M[c][1][x])}}
 return Buffer.concat(M.map(m=>m[1])).subarray(0,len)}
const bitlen=x=>x===0n?0:x.toString(2).length;
function build(){const nodes=Array.from({length:N},()=>({id:rid(),store:new Map()}));
 const s=[...nodes].sort((a,b)=>a.id<b.id?-1:1);
 const lb=v=>{let l=0,h=s.length;while(l<h){const m=l+h>>1;s[m].id<v?l=m+1:h=m}return l};
 for(const n of nodes){n.table=[];for(let b=DIM-1n;b>=0n;b--){const lo=((n.id>>b)^1n)<<b,a=lb(lo),z=lb(lo+(1n<<b)),c=z-a;if(c<=0)continue;
   if(c<=K)for(let i=a;i<z;i++)n.table.push(s[i]);else{const p=new Set();while(p.size<K)p.add(a+ri(c));for(const i of p)n.table.push(s[i])}}
  const me=lb(n.id);for(let i=Math.max(0,me-K);i<Math.min(s.length,me+K+1);i++)if(s[i]!==n)n.table.push(s[i])}
 return nodes}
const closest=(l,t,k)=>l.map(n=>[n.id^t,n]).sort((a,b)=>a[0]<b[0]?-1:1).slice(0,k).map(x=>x[1]);
function lookup(start,t,test){const seen=new Set([start,...start.table]),asked=new Set([start]);
 for(let round=1;round<=40;round++){const next=closest([...seen],t,K+8).filter(n=>!asked.has(n)).slice(0,3);if(!next.length)break;
  for(const n of next){asked.add(n);const hit=test(n);if(hit)return hit;if(n.fake){for(const m of closest(n.table,t,K))seen.add(m);continue}for(const m of closest(n.table,t,K))if(!asked.has(m))seen.add(m)}}
 return null}
function arena(c,sd,spies,budget,R){seed=sd;const nodes=build();
 const pred=new Set();while(pred.size<spies)pred.add(nodes[ri(N)]);
 const users=nodes.filter(n=>!pred.has(n)).slice(0,20);
 const memory=new Map();let tick=0;const learn=k=>memory.set(k,++tick);
 let posts=0;
 const post=(f,i,v,p)=>{const tag=sd+":"+f+":"+i+":"+v;
  const spots=c.scatter?[0,1,2].map(j=>{const k=key(tag+":"+j);return{k,h:closest(nodes,k,1)}}):[(()=>{const k=key(tag);return{k,h:closest(nodes,k,3)}})()];
  for(const s of spots)for(const n of s.h){n.store.set(s.k,p);posts++;if(pred.has(n))learn(s.k)}
  return{spots,p,v}};
 const data=Array.from({length:10},(_,f)=>Buffer.concat(Array(32).fill(crypto.createHash("sha512").update("code"+sd+":"+f).digest())));
 const files=data.map((d,f)=>encode(d).map((p,i)=>post(f,i,0,p)));
 posts=0;
 const fetch=(x,attack)=>{const o=x.spots.length>1?[...x.spots].sort(()=>rnd()-.5):x.spots;
  for(const s of o){const r=lookup(users[ri(20)],s.k,n=>{if(pred.has(n)&&!(c.notice&&!s.h.length))learn(s.k);if(attack&&(pred.has(n)||n.fake))return c.check==="piece"?null:JUNK;return n.fake?null:n.store.get(s.k)||null});if(r)return r}return null};
 const hist=[];
 for(let cyc=0;cyc<R;cyc++){
  for(let q=0;q<2;q++)for(const f of files)for(const x of f)fetch(x,false);
  const targets=[...memory].sort((a,b)=>b[1]-a[1]).slice(0,budget).map(x=>x[0]);
  const fakes=[];for(const k of targets)for(let i=0;i<8;i++)fakes.push({id:k^BigInt(1+i),fake:true,store:new Map()});
  for(const s of fakes)s.table=fakes;
  const saved=nodes.map(n=>n.table.length);
  for(const n of nodes){const cnt=[];for(const s of fakes){const d=bitlen(n.id^s.id);if((cnt[d]||0)<K){cnt[d]=(cnt[d]||0)+1;n.table.push(s)}}}
  let ok=0;const fix=[];
  for(let f=0;f<10;f++){const good=[],miss=[],seenP=[];
   for(let i=0;i<10;i++){const p=fetch(files[f][i],true);seenP.push(p);if(p&&p!==JUNK)good.push([i,p]);else miss.push(i)}
   let can=good.length>=NEED;
   if(c.check==="none"){const first=seenP.filter(p=>p).slice(0,NEED);can=first.length>=NEED&&!first.includes(JUNK)}
   if(can){const d=decode(good.slice(0,NEED),data[f].length);if(sha(d)===sha(data[f])){ok++;fix.push([f,d,c.repair==="all"?[0,1,2,3,4,5,6,7,8,9]:miss])}}}
  nodes.forEach((n,i)=>n.table.length=saved[i]);
  for(const [f,d,which] of fix){const e=encode(d);for(const i of which){const old=files[f][i];old.spots.forEach(s=>s.h.forEach(n=>n.store.delete(s.k)));files[f][i]=post(f,i,old.v+1,e[i])}}
  if(c.notice)for(const f of files)for(const x of f){const fake={k:key("fake"+cyc+":"+rnd()),h:[]};x.spots=c.notice==="replace"?[fake]:[...x.spots,fake]}
  hist.push(ok/10)}
 return{hist,posts:posts/R}}
const JUNK="junk";
const cases=[];for(const [rn,repair] of [["repair","missing"],["move","all"]]){
 for(const check of ["none","file","piece"])cases.push([rn+" | check "+check,{scatter:1,repair,check}]);
 for(const notice of ["replace","keep"])cases.push([rn+" | piece + notices "+notice,{scatter:1,repair,check:"piece",notice}]);}
const [ci,sp,b]=process.argv.slice(2).map(Number),[name,c]=cases[ci];
const r=[1,2].map(s=>arena(c,s*101,sp,b,10));
console.log([name.padEnd(32),"spies",sp/50+"%","budget",b,"rounds",r[0].hist.map((_,i)=>Math.round(50*(r[0].hist[i]+r[1].hist[i]))).join(" "),"posts/round",Math.round((r[0].posts+r[1].posts)/2)].join(" "))
