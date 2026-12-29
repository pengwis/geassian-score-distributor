import assert from "node:assert/strict";
import * as c from "../extension/core.js";
let seed=7;const rnd=()=>(seed=seed*16807%2147483647)/2147483647;
const cv={mean:5,sd:1.9,top:9};
const items=Array.from({length:300},(_,i)=>({id:i+1,title:"S"+i,mean:rnd()<.05?null:6+rnd()*3,score:[3,5,6,7,7,8,8,8,9,9,10][Math.floor(rnd()*11)],status:"completed"}));
const lib=c.newLib();c.reconcile(lib,items);lib.lastSync=1;assert(c.validLib(lib));
const tens=items.filter(i=>i.score===10).map(i=>i.id);c.setJokes(lib,tens.slice(4));assert(c.validLib(lib));
const want=c.targets(c.orderOf(lib),cv),hist=t=>Object.values(t).reduce((h,x)=>(h[x-1]++,h),Array(10).fill(0));
const before=hist(want).join();let steps=0,picks=0;
for(let q;(q=c.nextSplit(lib,cv));steps++){assert(steps<50);picks+=q.count;const p=[...q.ids].sort(()=>rnd()-.5).slice(0,q.count);
 c.split(lib,p,q.dir,cv);const t=c.targets(c.orderOf(lib),cv);assert(p.every(i=>t[i]===q.to));}
console.log(before,"steps",steps,"picks",picks);
assert.equal(hist(c.targets(c.orderOf(lib),cv)).join(),before);
const o=c.orderOf(lib);const tt=c.targets(o,cv);for(let i=1;i<o.length;i++)assert(lib.entries[o[i-1]].raw>=lib.entries[o[i]].raw);
lib.applied=cv;const push=()=>{for(const x of c.changes(lib,cv)){lib.entries[x.id].mal=x.to;items.find(i=>i.id===x.id).score=x.to}};push();
let r=c.reconcile(lib,items);assert.equal(r.rescored.length+r.added.length,0);
// a new show with a known true rank should land near it; rivals stay consistent
let err=0;for(let n=0;n<40;n++){const id=2000+n,true_=rnd();const ord=c.orderOf(lib);const val=new Map(ord.map((x,i)=>[x,1-i/ord.length]));val.set(id,true_);
 items.push({id,title:"N"+n,mean:7,score:1+Math.floor(rnd()*9),status:"completed"});r=c.reconcile(lib,items);assert.equal(r.toPlace.length,1);
 let k=0;for(;;k++){assert(k<12);c.ensureRound(lib,cv,rnd);const p=lib.placing[0];assert(p.round.length===5||p.cat===9||p.cat===1,p.round.length+" "+p.cat);assert(new Set(p.round).size===p.round.length);
  if(c.settleRound(lib,[id,...p.round].sort((a,b)=>val.get(b)-val.get(a)),cv,rnd))break}
 const at=c.orderOf(lib).indexOf(id)/c.orderOf(lib).length;err=Math.max(err,Math.abs(at-(1-true_)));assert(c.validLib(lib));push();assert.equal(c.reconcile(lib,items).rescored.length,0)}
console.log("worst placement error",err.toFixed(3));
// jokes, rescoring, compare again, tiny lists, migration
items[0].score=10;if(!lib.entries[1].joke&&lib.entries[1].mal!==10){c.reconcile(lib,items);assert(lib.entries[1].joke)}assert(c.validLib(lib));
c.startPlacing(lib,5,4);c.placeInMiddle(lib,cv);assert(c.validLib(lib));
for(const n of[0,1,2,4]){const l=c.newLib();c.reconcile(l,Array.from({length:n},(_,i)=>({id:i+1,title:"a",mean:7,score:8,status:"completed"})));l.lastSync=1;l.jokesDone=true;l.applied=cv;
 l.entries[99]={title:"z",mean:null,raw:0,mal:0};c.giveScore(l,99,6,true);let g=0;for(c.ensureRound(l,cv);l.placing.length;){assert(g++<9);c.settleRound(l,[99,...l.placing[0].round],cv)}assert(c.validLib(l));}
const e=(raw)=>({title:"t",mean:7,raw,mal:5,pending:null,pic:null});
const m=c.migrate({entries:{1:e(9),2:e(9),3:e(7)},order:[2,1,3],decided:{},unrated:[],dismissed:{},applied:{mean:5.5,sd:1.8},lastSync:5,needsReview:false});
assert.deepEqual(m.groups,[[2,1],[3]]);assert.equal(m.applied,null);assert(c.validLib(m));assert(!c.validLib({entries:{}}));
// skipping: whole groups and part of a group keep their MAL score
const k=c.newLib();const li=Array.from({length:200},(_,i)=>({id:i+1,title:"k",mean:5+rnd()*4,score:7+i%3,status:"completed"}));c.reconcile(k,li);k.lastSync=1;
let q=c.nextSplit(k,cv);c.skipGroup(k,q.ids[0]);assert(q.ids.every(i=>k.held[i]));assert(c.changes(k,cv).every(x=>!q.ids.includes(x.id)));assert(!c.nextSplit(k,cv).ids.some(i=>k.held[i]));
c.undoSplit(k);assert.deepEqual(k.held,{});q=c.nextSplit(k,cv);const some=q.ids.slice(0,3);assert(q.count>3);c.split(k,some,q.dir,cv,true);
const f=c.finalScores(k,cv);for(const i of q.ids)assert.equal(f[i],some.includes(i)?q.to:k.entries[i].mal);
for(let g=0;(q=c.nextSplit(k,cv));){assert(g++<60);c.split(k,q.ids.slice(0,q.count),q.dir,cv)}
assert(Object.keys(k.held).length);for(let g=0;(q=c.nextSplit(k,cv,true)||c.nextSplit(k,cv));){assert(g++<60);c.split(k,q.dir==="up"?q.ids.slice(0,q.count):q.ids.slice(-q.count),q.dir,cv)}
assert.deepEqual(k.held,{});assert.deepEqual(c.finalScores(k,cv),c.targets(c.orderOf(k),cv));assert(c.validLib(k));
console.log("core ok");
