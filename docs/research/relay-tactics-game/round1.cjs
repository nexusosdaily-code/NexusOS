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
const BUDGET=200,TARGET=10,FAKES=8,CYCLES=5;
function arena(c,sd){seed=sd;const nodes=build();
 const pred=new Set();while(pred.size<N*0.05)pred.add(nodes[ri(N)]);
 const users=nodes.filter(n=>!pred.has(n)).slice(0,20),shunned=new Set();
 const data=Array.from({length:TARGET},(_,f)=>Buffer.concat(Array(32).fill(crypto.createHash("sha512").update("code"+sd+":"+f).digest())));
 const hist=[];let falseAccused=0;
 const publish=tag=>{const k=key(tag);return{k,holders:closest(nodes.filter(n=>!shunned.has(n)),k,3)}};
 for(let cyc=0;cyc<CYCLES;cyc++){
  const epoch=c.rotate?cyc:0,seen=new Map();
  const files=data.map((d,f)=>encode(d).map((p,i)=>{const x=publish(sd+":"+epoch+":"+f+":"+i);x.holders.forEach(n=>n.store.set(x.k,p));return x}));
  const decoys=[];for(let j=0;j<TARGET*PIECES*(c.decoys||0);j++){const x=publish(sd+":"+epoch+":decoy:"+j);if(c.filled)x.holders.forEach(n=>n.store.set(x.k,Buffer.alloc(8)));decoys.push(x)}
  const ask=(u,x)=>lookup(u,x.k,n=>{if(pred.has(n)&&!(c.checks&&!x.holders.some(h=>h.store.has(x.k))))seen.set(x.k,(seen.get(x.k)||0)+1);return n.store.get(x.k)||null});
  for(let q=0;q<2;q++){for(const f of files)for(const x of f)ask(users[ri(20)],x);for(const x of decoys)ask(users[ri(20)],x)}
  const traps=new Map();
  if(c.traps){const relays=new Set();for(const u of users)for(const n of u.table)if(!shunned.has(n))relays.add(n);
   let j=0;for(const n of relays){const k=key(sd+":trap:"+cyc+":"+j++);traps.set(k,n);if(pred.has(n))seen.set(k,c.traps)}}
  const min=c.wary?2:1,targets=[...seen].filter(([,v])=>v>=min).map(([k,v])=>[v+rnd(),k]).sort((a,b)=>b[0]-a[0]).slice(0,BUDGET).map(x=>x[1]);
  const fakes=[];for(const k of targets)for(let i=0;i<FAKES;i++)fakes.push({id:k^BigInt(1+i),fake:true,store:new Map()});
  for(const s of fakes)s.table=fakes;
  const saved=nodes.map(n=>n.table.length);
  for(const n of nodes){const cnt={};for(const s of fakes){const d=bitlen(n.id^s.id);if((cnt[d]||0)<K){cnt[d]=(cnt[d]||0)+1;n.table.push(s)}}}
  let ok=0;for(let f=0;f<TARGET;f++){const got=[];for(let i=0;i<PIECES&&got.length<NEED;i++){const x=files[f][i];const p=lookup(users[ri(20)],x.k,n=>pred.has(n)||n.fake?null:n.store.get(x.k)||null);if(p)got.push([i,p])}
   if(got.length>=NEED&&sha(decode(got,data[f].length))===sha(data[f]))ok++}
  nodes.forEach((n,i)=>n.table.length=saved[i]);
  for(const k of targets){const n=traps.get(k);if(n){if(!pred.has(n))falseAccused++;shunned.add(n)}}
  if(shunned.size)for(const n of nodes)n.table=n.table.filter(m=>!shunned.has(m));
  nodes.forEach(n=>n.store.clear());
  hist.push({ok:ok/TARGET,caught:shunned.size,attacked:files.flat().filter(x=>targets.includes(x.k)).length})}
 return{hist,falseAccused}}
const cases=[["no protection",{}],["decoys 1 per real",{decoys:1,filled:1}],["decoys 4 per real",{decoys:4,filled:1}],["decoys 9 per real",{decoys:9,filled:1}],
["9 empty decoys, predator checks",{decoys:9,checks:1}],["new addresses only",{rotate:1}],["traps + shun + new addresses",{traps:1,rotate:1}],["wary predator vs single traps",{traps:1,rotate:1,wary:1}],
["wary predator vs double traps",{traps:2,rotate:1,wary:1}],["all, wary predator",{decoys:9,filled:1,traps:2,rotate:1,wary:1}]];
const part=+process.argv[2];
for(const [name,c] of cases.filter((_,i)=>i%5===part)){const r=[1,2,3].map(s=>arena(c,s*101)),av=(i,k)=>r.reduce((a,x)=>a+x.hist[i][k],0)/3;
 console.log(name.padEnd(34),"rebuilt",r[0].hist.map((_,i)=>Math.round(100*av(i,"ok"))+"%").join(" "),"| real pieces attacked r1",Math.round(av(0,"attacked")),"r5",Math.round(av(4,"attacked")),"| caught",Math.round(av(4,"caught")),"| innocent",r.reduce((a,x)=>a+x.falseAccused,0))}
