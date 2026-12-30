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
function arena(c,sd,budget){seed=sd;const nodes=build();
 const P=c.pieces||10,C=c.copies||3;
 const pred=new Set();while(pred.size<c.spies)pred.add(nodes[ri(N)]);
 const users=nodes.filter(n=>!pred.has(n)).slice(0,20);
 const data=Array.from({length:10},(_,f)=>Buffer.concat(Array(32).fill(crypto.createHash("sha512").update("code"+sd+":"+f).digest())));
 let total=0,asks=0,tries=0;
 const enc=d=>{const L=Math.ceil(d.length/NEED),dd=Array.from({length:NEED},(_,j)=>{const b=Buffer.alloc(L);d.copy(b,0,j*L,(j+1)*L);return b});
  return Array.from({length:P},(_,i)=>{const r=row(i),o=Buffer.alloc(L);for(let j=0;j<NEED;j++)for(let x=0;x<L;x++)o[x]^=mul(r[j],dd[j][x]);return o})};
 for(let cyc=0;cyc<3;cyc++){
  const seen=new Map(),friends=new Map();
  const files=data.map((d,f)=>enc(d).map((p,i)=>{const tag=sd+":"+f+":"+i;
    const spots=c.scatter?Array.from({length:C},(_,j)=>{const k=key(tag+":"+j);return{k,h:closest(nodes,k,1)}}):[(()=>{const k=key(tag);return{k,h:closest(nodes,k,C)}})()];
    spots.forEach(s=>s.h.forEach(n=>n.store.set(s.k,p)));return{spots,p}}));
  const probe=k=>c.blur?((k>>42n)<<42n)|(rid()&((1n<<42n)-1n)):k;
  const fetch=(u,x,honestOnly)=>{const o=x.spots.length>1?[...x.spots].sort(()=>rnd()-.5):x.spots;
    for(const s of o){const t=probe(s.k);const r=lookup(u,t,n=>{asks++;if(pred.has(n)){if(!honestOnly)seen.set(t,(seen.get(t)||0)+1);else return null}return n.fake?null:n.store.get(s.k)||null});if(r)return r}return null};
  for(let q=0;q<2;q++)for(const f of files)for(const x of f)fetch(users[ri(20)],x,false);
  const targets=[...seen].map(([k,v])=>[v+rnd(),k]).sort((a,b)=>b[0]-a[0]).slice(0,budget).map(x=>x[1]);
  const fakes=[];for(const k of targets)for(let i=0;i<8;i++)fakes.push({id:c.fixedid?rid():k^BigInt(1+i),fake:true,store:new Map()});
  for(const s of fakes)s.table=fakes;
  const saved=nodes.map(n=>n.table.length);
  for(const n of nodes){const cnt={};for(const s of fakes){const d=bitlen(n.id^s.id);if((cnt[d]||0)<K){cnt[d]=(cnt[d]||0)+1;n.table.push(s)}}}
  asks=0;tries=0;let ok=0;
  for(let f=0;f<10;f++){const got=[];for(let i=0;i<P&&got.length<NEED;i++){const x=files[f][i];let p=null;
     if(c.friends&&rnd()<c.friends)p=x.p;
     for(let a=0;a<(c.retry||1)&&!p;a++){tries++;p=fetch(users[ri(20)],x,true)}
     if(p)got.push([i,p])}
   if(got.length>=NEED&&sha(decode(got,data[f].length))===sha(data[f]))ok++}
  total+=ok;nodes.forEach((n,i)=>{n.table.length=saved[i];n.store.clear()});
 }
 return{ok:total/30,cost:asks/10}}
const cases=[["baseline",{}],["spread copies to separate addresses",{scatter:1}],["more pieces (any 6 of 20)",{pieces:20}],["blurred requests (ask the area)",{blur:1}],
["addresses fakes cannot choose",{fixedid:1}],["retry through 3 different helpers",{retry:3}],["friends already hold 30% of pieces",{friends:.3}],["spread + 20 pieces + blurred",{scatter:1,pieces:20,blur:1}]];
const i=+process.argv[2],[name,c0]=cases[i];
for(const sp of [750,1500]){const c={...c0,spies:sp},b=2000,r=[1,2,3].map(s=>arena(c,s*101,b));console.log(i,name.padEnd(38),"spies",sp,"rebuilt",Math.round(100*r.reduce((a,x)=>a+x.ok,0)/3)+"%","asks/file",Math.round(r.reduce((a,x)=>a+x.cost,0)/3))}
