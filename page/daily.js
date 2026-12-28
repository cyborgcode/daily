import{A,Z,at,byDate,clock,days,fmt,group,hm,inDays,iso,leftOf,num,pad,plural,plus,rowLine,rules,secOf,SECS,sections,short,span,sumLeft}from'../lib/rules.js';

// The page. `db` is the small store in lib/db.ts; `signOut` ends the session; `reminders` is
// the switch in lib/reminders.ts. Runs once.
export function start(db,signOut,backup='',reminders){
const $=i=>document.getElementById(i),esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const PX=1.6,SNAP=15; // one row of studs is 15 minutes
const COL={red:'r',yellow:'y',orange:'o',white:'w',green:'g'};
const today=()=>iso(new Date()),minute=()=>{const n=new Date();return n.getHours()*60+n.getMinutes()};
const monday=s=>plus(s,-((at(s).getDay()+6)%7));
const len=m=>m<60?m+' min':Math.floor(m/60)+' h'+(m%60?' '+m%60:'');
const mins=t=>{const[h,m]=t.split(':').map(Number);return h*60+m},hhmm=m=>pad(Math.floor(m/60)%24)+':'+pad(m%60);
let left=false; // signed out: nothing may be written back here
const store=(k,v)=>{if(left&&v!==undefined)return;try{if(v===undefined)return JSON.parse(localStorage.getItem(k));localStorage.setItem(k,JSON.stringify(v))}catch{return null}};

// the list when the app opens, the same tab when the page only loads again
let day=today(),aim=null,cutting=false,drag=null,press=null,late=false,dirty=false,moved=0,tab=sessionStorage.getItem('tab')==='blocks'?'blocks':'list',sheet=null,busy=false,ready=false;
const base={bricks:{},placed:{},fixed:{},courses:{},rows:{},deadlines:{},today:{},...store('base')},out=store('out')||{},undo=[];
ready=Object.keys(base.bricks).length>0;

// what is stored, with edits not yet saved laid over it
const all=c=>{const m={...base[c]};for(const p in out){const[k,id]=p.split('/');if(k===c){if(out[p].d)m[id]=out[p].d;else delete m[id]}}return m};
const clean=({id,...v})=>v;
const{list,onDay,info,rowsOf,courses,deadlines,when,freeText,leftToday}=rules({all,today,minute});

/* ---------- finding room ---------- */
function gaps(d,skip){ // free stretches of a day, as [from, to]
 const busy=[...onDay('fixed',d),...onDay('placed',d).filter(x=>x.id!==skip)].sort((a,b)=>a.start-b.start),g=[];let t=A;
 for(const b of busy){if(b.start>t)g.push([t,b.start]);t=Math.max(t,b.start+b.mins)}
 if(t<Z)g.push([t,Z]);return g}
function fit(d,want,m,skip,reach=Infinity){ // closest start to `want` where m minutes fit
 let best=null;
 for(const[a,b]of gaps(d,skip)){if(b-a<m)continue;const s=Math.min(Math.max(want,a),b-m);if(best===null||Math.abs(s-want)<Math.abs(best-want))best=s}
 return best!==null&&Math.abs(best-want)<=reach?best:null}

/* ---------- saving ---------- */
function commit(ops,say,keep=true){
 if(keep){undo.push(ops.map(([p])=>{const[c,id]=p.split('/');return[p,all(c)[id]||null]}));if(undo.length>30)undo.shift()}
 for(const[p,d]of ops)out[p]={d};
 store('out',out);draw();$('toast').hidden=true;if(say)$('said').textContent=say;flush()}
function back(){const ops=undo.pop();if(ops)commit(ops,null,false)}
async function flush(){
 if(busy||left)return;busy=true;
 for(let p;p=Object.keys(out)[0];){
  const v=out[p],[c,id]=p.split('/');
  try{await Promise.race([v.d?db.doc(p).set(v.d):db.doc(p).delete(),new Promise((_,no)=>setTimeout(no,15000))]);
   if(v.d)base[c][id]=v.d;else delete base[c][id];
   if(out[p]===v)delete out[p];store('out',out);store('base',base);note()}
  catch{note('Not saved yet. Your changes are kept here and will be sent again.');setTimeout(()=>{busy=false;flush()},8000);return}}
 busy=false}
function note(s=''){ // shown as a red dot next to the tabs, the words are for screen readers
 $('msg').textContent=s||(late?'This may be out of date until the connection is back.':'')}
let tt;function toast(s){$('toast').textContent=s;$('toast').hidden=false;clearTimeout(tt);tt=setTimeout(()=>$('toast').hidden=true,5000)}

/* ---------- actions ---------- */
const mint=k=>k+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
function place(b,start){commit([['placed/'+mint('p'),{brick:b.id,title:b.title,section:secOf(b),color:b.color||'yellow',date:day,start,mins:b.mins,planned:b.mins,done:false,at:new Date().toISOString()}]],b.title+' at '+clock(start));aim=null;draw()}
function shift(p,start,date=p.date,m=p.mins){commit([['placed/'+p.id,{...clean(p),start,date,mins:m,at:new Date().toISOString()}]],p.title+' at '+clock(start))}
function putBack(p){commit([['placed/'+p.id,null]],p.title+' is back in the box')}
// Where the scissors cut a block when held at minute m, or why they can't.
const cutAt=(p,m)=>p.done?'Already done':p.mins<30?'Too short to cut':Math.min(Math.max(A+Math.round((m-A)/SNAP)*SNAP,p.start+15),p.start+p.mins-15);
function cut(p,m){ // both pieces stay in the day. A task that is used once becomes two, so that each piece is ticked or put back by itself
 cutting=false;const c=cutAt(p,m);if(typeof c==='string'){draw();return toast(c)}
 const b=all('bricks')[p.brick],two=b?.once&&!b.row,nb=two?mint('b'):p.brick,a=c-p.start,z=p.mins-a,x={...clean(p),at:new Date().toISOString()};
 commit([['placed/'+p.id,{...x,mins:a,planned:a}],['placed/'+mint('p'),{...x,brick:nb,start:c,mins:z,planned:z,...(!two&&{part:p.part||p.id})}],
  ...(two?[['bricks/'+p.brick,{...b,mins:a}],['bricks/'+nb,{...b,mins:z}]]:[])],p.title+' is cut at '+clock(c))}
const after=p=>[...onDay('fixed',day),...onDay('placed',day)].filter(x=>x.id!==p.id&&x.start>=p.start+p.mins).sort((a,b)=>a.start-b.start)[0];
const most=p=>Math.max(p.start+p.mins,Math.min(after(p)?.start??Z,Z,p.start+480)); // the latest it can end
function resize(p,to){const n=after(p),end=p.start+p.mins;
 if(to>end&&most(p)===end){draw();return toast(n?.start===end?n.title+' comes right after it':'It can’t get longer')}
 to=Math.max(Math.min(to,most(p)),Math.min(end,p.start+15));if(to===end)return draw();
 commit([['placed/'+p.id,{...clean(p),mins:to-p.start,at:new Date().toISOString()}]],p.title+' now ends at '+clock(to))}
function toss(from,x){ // thrown to the top. From the day only that block goes, and a task that is used once goes with its last block
 if(from==='box')return commit([['bricks/'+x.id,null]],x.title+' is deleted');
 const b=all('bricks')[x.brick],last=b?.once&&!(b.row&&x.done)&&!list('placed').some(p=>p.brick===x.brick&&p.id!==x.id);
 commit([['placed/'+x.id,null],...(last?[['bricks/'+x.brick,null]]:[])],x.title+(last||!b?' is deleted':' is off this day'))}
function tick(p){const now=today(),b=all('bricks')[p.brick],r=b?.row&&all('rows')[b.row],at=new Date().toISOString();
 if(r)return tickPart(p,b.row,r,now,at);
 const ops=[['placed/'+p.id,{...clean(p),done:!p.done,at}]];
 if(b?.once){const{doneOn,...x}=b;ops.push(['bricks/'+p.brick,p.done?{...x,done:false}:{...x,done:true,doneOn:now}])}commit(ops,p.done?p.title+' is open again':p.title+' is done')}
const burned=(r,d,n)=>{const h={...r.hist};h[d]=num(h[d],0)+n;if(!h[d])delete h[d];return h};
function finish(r,on,now){ // a whole file ticked or unticked; left stays, so that an untick brings it back
 if(on)return{...r,done:true,doneOn:now,hist:burned(r,now,leftOf(r))};
 const{doneOn,...x}=r;return{...x,done:false,hist:burned(r,doneOn||now,-Math.max(0,num(r.left,num(r.mins,0))))}}
function tickPart(p,id,r,now,at){ // a block of a file takes its length off the time left, and the file is finished at zero
 let next,q={...clean(p),done:!p.done,at};delete q.auto;
 if(!p.done){const n=Math.min(leftOf(r),p.mins);q.burn=n;q.burnOn=now;next=r.done?r:leftOf(r)>n?{...r,left:leftOf(r)-n,hist:burned(r,now,n)}:finish(r,true,now)}
 else{const n=num(p.burn,0);delete q.burn;delete q.burnOn;next=r.done?finish(r,false,now):{...r,left:leftOf(r)+n,hist:burned(r,p.burnOn||now,-n)}}
 commit([['placed/'+p.id,q],...fileOps(id,next,p.id)],p.done?p.title+' is open again':next.done?p.title+' is finished':`${p.title}, ${hm(leftOf(next))} left`)}
const blockLen=r=>Math.max(15,Math.min(120,Math.ceil((leftOf(r)||30)/15)*15));
function fileOps(id,next,skip){ // what else changes with a file: its block in the box, and its blocks from today on
 const k='today-'+id,b=all('bricks')[k],now=today(),ops=[['rows/'+id,next]],mine=list('placed').filter(p=>p.brick===k&&p.id!==skip&&p.date>=now);
 if(b){const{doneOn,...x}=b;ops.push(['bricks/'+k,next.done?{...x,done:true,doneOn:now}:{...x,done:false,mins:blockLen(next)}])}
 for(const p of mine){if(next.done&&!p.done)ops.push(['placed/'+p.id,p.date===now?{...clean(p),done:true,auto:true}:null]);
  if(!next.done&&p.auto){const{auto,...x}=clean(p);ops.push(['placed/'+p.id,{...x,done:false}])}}
 return ops}

/* ---------- drawing ---------- */
const inner=(t,s)=>`<span><b>${esc(t)}</b>${s?`<small>${esc(s)}</small>`:''}</span>`;
const box=x=>`top:${(x.start-A)*PX}px;height:${x.mins*PX-1}px`;
const dueLine=d=>{const n=days(today(),d);return n<0?'was due '+short(d):'due '+short(d)};
function trayList(){const now=today(),pl=list('placed'),mon=monday(day),sun=plus(mon,6);
 return list('bricks').filter(b=>!b.done&&!(b.once&&pl.some(p=>p.brick===b.id&&(p.done?!b.row:p.date>=now)))).map(b=>({...b,mins:Math.max(5,num(b.mins,30)),used:new Set(pl.filter(p=>p.brick===b.id&&p.date>=mon&&p.date<=sun).map(p=>p.part||p.id)).size})).sort((a,b)=>String(a.due||'9').localeCompare(b.due||'9')||num(a.order,99)-num(b.order,99)||String(a.title).localeCompare(b.title))}
function draw(){
 if(drag||press){dirty=true;return}dirty=false;
 const now=today(),pl=onDay('placed',day),fx=onDay('fixed',day).filter(x=>x.start+x.mins>A),mon=monday(day),keep=document.activeElement?.id;
 $('title').textContent=fmt(day,{weekday:'short',day:'numeric',month:'long'}).replace(',','');
 const tot=pl.reduce((s,p)=>s+p.mins,0),dn=pl.filter(p=>p.done).length;
 $('sum').textContent=!ready?'Getting your blocks…':pl.length?`${pl.length} block${pl.length>1?'s':''}, ${len(tot)}${dn?`, ${dn} done`:''}`:'Nothing placed yet';
 $('jump').hidden=day===now;$('undo').disabled=!undo.length;
 const first=day===mon,last=day===plus(mon,6); // from the edge of the week an arrow goes one day on, else a whole week
 $('week').innerHTML=`<button class="nav" id="prev" data-day="${plus(day,first?-1:-7)}" aria-label="${first?'Day':'Week'} before">‹</button>`+[0,1,2,3,4,5,6].map(i=>{const d=plus(mon,i),n=onDay('placed',d);
  return `<button id="d${i}" data-day="${d}" class="${d===now?'today':''}" ${d===day?'aria-current="date"':''} aria-label="${fmt(d,{weekday:'long',day:'numeric',month:'long'})}, ${n.length} blocks">${fmt(d,{weekday:'short'})}<b>${at(d).getDate()}</b><i>${n.slice(0,4).map(p=>`<s class="${COL[p.color]||'y'}"></s>`).join('')}</i></button>`}).join('')+`<button class="nav" id="next" data-day="${plus(day,last?1:7)}" aria-label="${last?'Day':'Week'} after">›</button>`;
 $('lane').innerHTML=fx.map(x=>{const s=Math.max(A,x.start);return `<div class="fixed" style="${box({start:s,mins:x.start+x.mins-s})}"><b>${esc(x.title)}</b>${x.mins>=30?`<small>${clock(x.start)} to ${clock(x.start+x.mins)}</small>`:''}</div>`}).join('')
 +pl.map((p,i)=>`<button class="brick ${COL[p.color]||'y'}${p.done?' done':''}${p.mins<30?' low':''}" id="p-${esc(p.id)}" data-placed="${esc(p.id)}" style="${box(p)};z-index:${1000-i}" aria-label="${esc(p.title)}, ${clock(p.start)} to ${clock(p.start+p.mins)}${p.done?', done':''}">${inner(p.title,p.mins>=30?`${clock(p.start)} to ${clock(p.start+p.mins)}`:'')}</button>`).join('')
 +pl.filter(p=>!p.done).map(p=>`<button class="grow ${COL[p.color]||'y'}" id="g-${esc(p.id)}" data-grow="${esc(p.id)}" style="top:${(p.start+p.mins-A)*PX-23}px" aria-label="15 minutes longer: ${esc(p.title)}. Drag to change its length"><i><svg viewBox="0 0 20 18" aria-hidden="true"><path d="M5.5 7 10 11 14.5 7"/></svg></i></button>`).join('')
 +(day===now?'<div id="now"></div>':'');
 const tr=trayList();if(aim&&!tr.some(b=>b.id===aim))aim=null;
 const left=$('tray').scrollLeft;
 $('tray').innerHTML=sections(tr,secOf,b=>b.due).map(([k,bs])=>`<div class="gr" role="group" aria-label="${esc(k)}"><h3>${esc(k)}</h3><div>`+bs.map(b=>`<button class="brick ${COL[b.color]||'y'}" id="b-${esc(b.id)}" data-brick="${esc(b.id)}" aria-pressed="${b.id===aim}" style="min-width:${Math.min(190,84+b.mins*.7)}px">${inner(b.title,len(b.mins)+(b.perWeek?`, ${b.used} of ${b.perWeek} this week`:'')+(b.due?', '+dueLine(b.due):''))}</button>`).join('')+'</div></div>').join('')||`<p>${ready?'The box is empty. Make a block to start.':'Getting your blocks…'}</p>`;
 $('tray').scrollLeft=left;
 const a=tr.find(b=>b.id===aim);$('rest').hidden=!!a;$('aimed').hidden=!a;$('plate').classList.toggle('aim',!!a);
 if(a)$('aimtext').textContent='Tap a time for it';
 $('h-box').textContent=cutting?'Tap where to cut':'Your blocks';$('cut').setAttribute('aria-pressed',cutting);$('plate').classList.toggle('cut',cutting);
 nowLine();if(tab==='list')drawList();if(keep)$(keep)?.focus({preventScroll:true})}
function nowLine(){const n=new Date(),m=n.getHours()*60+n.getMinutes(),e=$('now');if(e){e.style.top=(m-A)*PX+'px';e.hidden=m<A}}
function look(){const f=onDay('placed',day)[0],n=new Date();$('scroll').scrollTop=((day===today()?Math.min(n.getHours()*60+n.getMinutes(),Z-120):f?f.start:540)-A-45)*PX}
function go(d){day=d;draw();look()}
$('hours').innerHTML=Array.from({length:19},(_,i)=>`<div class="h" style="top:${12+i*60*PX}px"><span>${clock(A+i*60)}</span></div>`).join('');

/* ---------- dragging: mouse moves at once; touch lifts after a short hold, or straight away when pulled up out of the box ---------- */
const item=el=>el.dataset.brick?{from:'box',x:trayList().find(b=>b.id===el.dataset.brick)}:{from:'plate',x:onDay('placed',day).find(p=>p.id===el.dataset.placed)};
document.addEventListener('pointerdown',e=>{
 if(drag||press||e.button||!e.isPrimary)return;if(e.target.closest('[data-grow],#cut'))return grab(e);
 const el=e.target.closest('[data-brick],[data-placed]');if(!el||cutting&&el.dataset.placed)return;
 moved=0;const it=item(el);if(!it.x)return;
 press={...it,el,pid:e.pointerId,touch:e.pointerType!=='mouse',x0:e.clientX,y0:e.clientY,px:e.clientX,py:e.clientY};
 if(press.touch)press.timer=setTimeout(lift,230)});
function lift(){
 const p=press;if(!p)return;clearTimeout(p.timer);press=null;
 const r=p.el.getBoundingClientRect(),lane=$('lane').getBoundingClientRect(),h=p.x.mins*PX-1,w=p.from==='box'?Math.min(lane.width,250):r.width;
 const g=document.createElement('div');g.id='ghost';g.className='brick '+(COL[p.x.color]||'y')+(p.x.mins<30?' low':'');
 g.innerHTML=inner(p.x.title,p.x.mins>=30?len(p.x.mins):'');g.style.cssText=`width:${w}px;height:${h}px;right:auto`;document.body.append(g);
 p.el.classList.add('up');aim=null;
 const bin=document.createElement('div'),t=$('week').getBoundingClientRect(),l=document.querySelector('header').getBoundingClientRect().left;
 bin.id='bin';bin.textContent='Throw here to delete';bin.style.cssText=`left:${l}px;height:${t.top}px`;document.body.append(bin);
 drag={...p,g,gx:p.from==='box'?w/2:p.x0-r.left,gy:p.from==='box'?Math.min(h/2,32)+(p.touch?22:0):p.y0-r.top,inside:p.from==='plate',start:null,top:$('scroll').scrollTop};
 navigator.vibrate?.(8);move(p.px,p.py);requestAnimationFrame(edge)}
function grab(e){ // the scissors, or the handle that makes a block longer or shorter: these move at once
 const g=e.target.closest('[data-grow]'),x=g&&onDay('placed',day).find(p=>p.id===g.dataset.grow);if(g&&!x)return;moved=0;
 drag={tool:g?'grow':'cut',x,pid:e.pointerId,x0:e.clientX,y0:e.clientY,px:e.clientX,py:e.clientY,inside:!!g,up:e.pointerType==='mouse'?0:44,
  gy:g?e.clientY-$('lane').getBoundingClientRect().top-(x.start+x.mins-A)*PX:0};
 requestAnimationFrame(edge)}
const mark=(top,h,text,no)=>{let s=$('slot');if(!s){s=document.createElement('div');s.id='slot';s.append(document.createElement('b'));$('lane').append(s)}
 s.className=(h?'':'line')+(no?' no':'');s.style.top=top+'px';s.style.height=h+'px';s.firstChild.textContent=text};
function moveTool(x,y){
 const d=drag;d.px=x;d.py=y;if(!d.on&&Math.hypot(x-d.x0,y-d.y0)<6)return;d.on=true;
 const top=$('lane').getBoundingClientRect().top;
 if(d.tool==='grow'){const end=d.x.start+d.x.mins;const m=A+(y-d.gy-top)/PX;
  d.to=Math.abs(m-end)<SNAP/2?end:A+Math.round((m-A)/SNAP)*SNAP;const to=Math.max(Math.min(d.to,most(d.x)),Math.min(end,d.x.start+15));
  if(to!==end)mark((Math.min(to,end)-A)*PX,Math.abs(to-end)*PX-1,clock(to));else $('slot')?.remove();return}
 if(!d.g){d.g=$('cut').firstElementChild.cloneNode(true);d.g.id='snip';document.body.append(d.g);aim=null;navigator.vibrate?.(8)}
 y-=d.up;d.g.style.left=x+'px';d.g.style.top=y+'px'; // above the finger, so that the line can be seen
 const s=$('scroll').getBoundingClientRect(),over=x>=s.left&&x<=s.right&&y>=s.top&&y<=s.bottom,m=A+(y-top)/PX;if(over&&d.py<s.bottom-70)d.inside=true;
 d.m=m;d.x=over?onDay('placed',day).find(p=>m>=p.start&&m<p.start+p.mins):null;
 if(!d.x)return $('slot')?.remove();
 const c=cutAt(d.x,m),no=typeof c==='string';mark(((no?d.x.start+d.x.mins/2:c)-A)*PX,0,no?c:clock(c),no)}
function endTool(d,ok){
 moved=Date.now();d.g?.remove();$('slot')?.remove();
 if(ok&&d.tool==='grow')return resize(d.x,d.on?d.to:d.x.start+d.x.mins+15);
 if(ok&&!d.on){cutting=!cutting;return draw()}
 if(ok&&d.x)return cut(d.x,d.m);
 draw()}
function move(x,y){
 if(drag.tool)return moveTool(x,y);
 const d=drag;d.px=x;d.py=y;d.g.style.left=x-d.gx+'px';d.g.style.top=y-d.gy+'px';
 const s=$('scroll').getBoundingClientRect(),b=$('box').getBoundingClientRect(),over=x>=s.left&&x<=s.right&&y>=s.top&&y<=s.bottom;
 d.back=d.from==='plate'&&x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom;$('box').classList.toggle('back',d.back);
 const bin=$('bin').getBoundingClientRect();d.gone=y<bin.bottom&&x>=bin.left;$('bin').classList.toggle('on',d.gone);
 if(over&&y<s.bottom-70)d.inside=true;
 let slot=$('slot');d.start=null;
 if(over){const want=A+Math.round((y-d.gy-$('lane').getBoundingClientRect().top)/PX/SNAP)*SNAP;d.start=fit(day,Math.min(Math.max(want,A),Z-d.x.mins),d.x.mins,d.x.id,d.x.mins+45)}
 if(d.start===null){slot?.remove();return}
 if(!slot){slot=document.createElement('div');slot.id='slot';slot.append(document.createElement('b'));$('lane').append(slot)}
 slot.style.top=(d.start-A)*PX+'px';slot.style.height=d.x.mins*PX-1+'px';slot.firstChild.textContent=clock(d.start)}
function edge(){ // scroll the day while a block is held near its top or bottom
 if(!drag)return;const s=$('scroll'),r=s.getBoundingClientRect(),y=drag.py,t=y-r.top,b=r.bottom-y;let v=0;
 if(drag.inside&&!drag.back){if(t<56&&t>-60)v=-(56-t)/6;else if(b<56&&b>-10)v=(56-b)/6}
 if(v){const was=s.scrollTop;s.scrollTop+=Math.max(-14,Math.min(14,v));if(s.scrollTop!==was)move(drag.px,drag.py)}
 requestAnimationFrame(edge)}
function end(ok){
 clearTimeout(press?.timer);press=null;const d=drag;drag=null;if(d?.tool)return endTool(d,ok);
 if(d){moved=Date.now();d.g.remove();$('bin').remove();$('slot')?.remove();$('box').classList.remove('back');d.el.classList.remove('up');
  if(ok&&Math.hypot(d.px-d.x0,d.py-d.y0)<6){if(d.from==='box'){aim=d.x.id;return draw()}draw();return open({kind:'placed',id:d.x.id})} // a slow tap is still a tap
  if(ok&&d.gone){$('scroll').scrollTop=d.top;return toss(d.from,d.x)} // the way up scrolled the day
  if(ok&&d.back)return putBack(d.x);
  if(ok&&d.start!==null)return d.from==='box'?place(d.x,d.start):d.start!==d.x.start?shift(d.x,d.start):draw();
  if(ok&&d.inside)toast('There is no room there');}
 if(d||dirty)draw()}
document.addEventListener('pointermove',e=>{
 if(drag)return e.pointerId===drag.pid&&move(e.clientX,e.clientY);
 if(!press||e.pointerId!==press.pid)return;press.px=e.clientX;press.py=e.clientY;
 const dx=e.clientX-press.x0,dy=e.clientY-press.y0,far=Math.hypot(dx,dy);
 if(!press.touch){if(far>4)lift()}
 else if(press.from==='box'&&dy<-8&&-dy>Math.abs(dx)&&getComputedStyle(press.el).touchAction==='pan-x')lift();
 else if(far>10)end(false)});
document.addEventListener('pointerup',e=>{if((drag||press)?.pid===e.pointerId)end(true)});
document.addEventListener('pointercancel',e=>{if((drag||press)?.pid===e.pointerId)end(false)});
document.addEventListener('touchmove',e=>{if(drag&&e.cancelable)e.preventDefault()},{passive:false});
document.addEventListener('contextmenu',e=>{if(e.target.closest('.brick'))e.preventDefault()});

/* ---------- taps ---------- */
document.addEventListener('click',e=>{
 if(Date.now()-moved<350)return;const t=e.target,b=t.closest('button');
 if(b?.id==='cut'){cutting=!cutting;return draw()} // from the keyboard
 if(b?.dataset.grow){const p=onDay('placed',day).find(p=>p.id===b.dataset.grow);return p&&resize(p,p.start+p.mins+15)}
 if(b?.dataset.brick){cutting=false;aim=aim===b.dataset.brick?null:b.dataset.brick;draw();return}
 if(b?.dataset.placed&&cutting){const p=onDay('placed',day).find(p=>p.id===b.dataset.placed);return p&&cut(p,e.detail?A+(e.clientY-$('lane').getBoundingClientRect().top)/PX:p.start+p.mins/2)}
 if(b?.dataset.placed)return open({kind:'placed',id:b.dataset.placed});
 if(b?.dataset.day)return go(b.dataset.day);
 if(aim&&t.closest('#plate')){const x=trayList().find(k=>k.id===aim),want=A+Math.floor((e.clientY-$('lane').getBoundingClientRect().top)/PX/SNAP)*SNAP,s=fit(day,Math.min(Math.max(want,A),Z-x.mins),x.mins,null,x.mins+45);
  return s===null?toast('There is no room there'):place(x,s)}});
$('undo').onclick=back;$('jump').onclick=()=>go(today());
$('new').onclick=()=>open({kind:'brick',id:null});$('edit').onclick=()=>open({kind:'brick',id:aim});$('stop').onclick=()=>{aim=null;draw()};
$('auto').onclick=()=>{const x=trayList().find(k=>k.id===aim),n=new Date(),from=day===today()?Math.ceil((n.getHours()*60+n.getMinutes())/SNAP)*SNAP:540;
 const g=gaps(day).map(([a,b])=>[Math.max(a,from),b]).find(([a,b])=>b-a>=x.mins);if(!g)return toast('No gap left that fits it today');place(x,g[0]);$('scroll').scrollTop=(g[0]-A-45)*PX};

/* ---------- the sheet ---------- */
function open(s){
 if(s.kind==='row'||s.kind==='deadline')return openItem(s);
 const v=s.v||(s.kind==='placed'?onDay('placed',day).find(p=>p.id===s.id):s.id?trayList().find(b=>b.id===s.id):{title:'',mins:60,color:'yellow',once:false});if(!v)return;
 sheet={...s,v:{...v}};const P=s.kind==='placed';
 $('form').innerHTML=`<h2 id="s-title" tabindex="-1" autofocus>${P?esc(v.title):s.id?'Edit block':'New block'}</h2>`
 +(P?`<div class="two"><label>Starts<input type="time" id="f-start" step="900" value="${hhmm(v.start)}"></label><label>Day<input type="date" id="f-date" value="${esc(v.date)}"></label></div>`:`<label>Name<input type="text" id="f-title" maxlength="60" value="${esc(v.title)}"></label>`)
 +`<div class="f">Length<div class="step"><button type="button" data-step="-15" aria-label="15 minutes less">−</button><output id="f-len">${len(v.mins)}</output><button type="button" data-step="15" aria-label="15 minutes more">+</button></div></div>`
 +(P?'':`<div class="two"><label>Section<select id="f-sec">${[...new Set([...SECS,...list('bricks').filter(b=>!b.done).map(secOf),secOf(v)])].map(k=>`<option ${k===secOf(v)?'selected':''}>${esc(k)}</option>`).join('')}</select></label><label>Due day, if any<input type="date" id="f-due" value="${esc(v.due||'')}"></label></div><div class="f">Color<div class="sw">${Object.keys(COL).map(c=>`<label class="${COL[c]}"><input type="radio" name="color" value="${c}" aria-label="${c}" ${v.color===c?'checked':''}><i></i></label>`).join('')}</div></div><label class="chk"><input type="checkbox" id="f-once" ${v.once?'checked':''}>Use it only once</label>`)
 +`<p id="err" role="alert"></p><div class="row"><button class="solid" id="save">Save</button>${P?`<button type="button" data-act="tick">${v.done?'Not done':'Done'}</button><button type="button" data-act="back">Put back</button>`:s.id?'<button type="button" data-act="drop">Delete</button>':''}<button type="button" data-act="close">Close</button></div>`;
 if(!$('sheet').open)$('sheet').showModal()}
function read(){const v=sheet.v;if($('f-title'))v.title=$('f-title').value;if($('f-once'))v.once=$('f-once').checked;if($('f-sec'))v.section=$('f-sec').value;if($('f-due'))v.due=$('f-due').value;const c=$('form').querySelector('[name=color]:checked');if(c)v.color=c.value;
 if($('f-start')?.value)v.start=mins($('f-start').value);if($('f-date')?.value)v.date=$('f-date').value}
$('form').oninput=e=>{sheet.kind==='row'||sheet.kind==='deadline'?readItem(e.target.id):read();$('err').textContent=''};
$('sheet').onclose=()=>{sheet=null};
$('form').onclick=e=>{const b=e.target.closest('button');if(!b)return;
 if(b.dataset.step&&sheet.kind==='row'){const v=sheet.v,s=+b.dataset.step;v.left=Math.min(1200,Math.max(0,s>0?(Math.floor(v.left/15)+1)*15:(Math.ceil(v.left/15)-1)*15));$('f-len').textContent=hm(v.left);return}
 if(b.dataset.step){const v=sheet.v,s=+b.dataset.step;v.mins=Math.min(480,Math.max(15,s>0?(Math.floor(v.mins/15)+1)*15:(Math.ceil(v.mins/15)-1)*15));$('f-len').textContent=len(v.mins)}
 const a=b.dataset.act,id=sheet?.id;if(!a)return;$('sheet').close();
 if(a==='rowtick')tickRow(id);if(a==='tobox')toBox(id);if(a==='gone')dropDeadline(id);
 if(a==='tick'||a==='back'){const p=list('placed').find(x=>x.id===id);if(p)a==='tick'?tick(p):putBack(p)}
 if(a==='drop'){aim=null;const b=all('bricks')[id];if(b)commit([['bricks/'+id,null]],b.title+' is deleted')}};
$('form').onsubmit=e=>{e.preventDefault();if(sheet.kind==='row'||sheet.kind==='deadline')return saveItem();read();const{kind,id,v}=sheet;
 if(kind==='placed'){
  const p=list('placed').find(x=>x.id===id);if(!p)return $('sheet').close();
  const s=fit(v.date,Math.min(Math.max(v.start,A),Z-v.mins),v.mins,id,v.mins+45);
  if(s===null){$('err').textContent='It doesn’t fit there. Try a shorter length or another time.';return}
  $('sheet').close();return shift(p,s,v.date,v.mins)}
 const title=v.title.trim();if(!title){$('err').textContent='Give the block a name.';$('f-title').focus();return}
 const old=id?all('bricks')[id]:{by:'me',order:50,createdAt:new Date().toISOString()};
 const to=id||mint('b'),{due,...rest}=old;$('sheet').close();commit([['bricks/'+to,{...rest,...(v.due&&{due:v.due}),title,mins:v.mins,color:v.color,once:!!v.once,section:v.section||secOf(old)}]],title+' is in the box');if(!id)$('b-'+to)?.scrollIntoView({inline:'center',block:'nearest'})};

/* ---------- the list: what is left today, deadlines, courses, clear-by ---------- */
const TICK='<i><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5 8.5 15 16 5.5"/></svg></i>';
const stamp=s=>{const d=new Date(s);return isNaN(d)?'':short(iso(d))+(String(s).length>10?', '+clock(d.getHours()*60+d.getMinutes()):'')};
const opened=new Set(store('opened')||[]);
const tk=(path,on,name,col='n')=>`<button class="tk ${col}" role="checkbox" id="k-${esc(path.replace('/','-'))}" data-tick="${esc(path)}" aria-checked="${!!on}" aria-label="${esc(name)}">${TICK}</button>`;
const li=(path,x,line,col)=>`<li class="${x.done?'done':''}">${tk(path,x.done,x.title,col)}<button class="tx" id="t-${esc(path.replace('/','-'))}" data-open="${esc(path)}"><b>${esc(x.title)}</b>${line?`<small>${esc(line)}</small>`:''}</button></li>`;
function freeLine(){const e=$('free');if(e)e.textContent=freeText()}
function pace(rs){ // time burned a day: the last 7 days, or as few as 5 when the record is younger
 const now=today(),from=plus(now,-6),b={};let first=now;
 for(const r of rs)for(const d in r.hist||{}){b[d]=(b[d]||0)+num(r.hist[d],0);if(d<first)first=d}
 const n=Math.min(7,Math.max(5,days(first,now)+1));let t=0;for(const d in b)if(d>=from&&d<=now)t+=b[d];return Math.max(0,t/n)}
function drawList(){
 const now=today(),paper=$('paper'),top=paper.scrollTop,i=info(),dl=deadlines(),{ev,its,open,mins:mm}=leftToday(dl),mnow=minute(),wait=!ready?'<p class="lead">Getting your list…</p>':'';
 const hd=`<h1>${fmt(now,{weekday:'short',day:'numeric',month:'long'}).replace(',','')}</h1><p class="lead" id="free">${esc(freeText())}</p>`;
 const a=`<section aria-labelledby="l-now"><div class="hd"><h2 id="l-now">${open?`${open} left today, ${hm(mm)}`:ready?'Nothing left today':'Left today'}</h2><button id="addtask">Add a task</button></div>${wait}
${ev.length?`<ul class="its">${ev.map(x=>`<li class="ev${x.start+x.mins<=mnow?' past':''}"><b>${esc(x.title)}</b><small>${span(x)}</small></li>`).join('')}</ul>`:''}
${sections(its,x=>x.k).map(([k,xs])=>`<h3>${esc(k)}</h3><ul class="its">${xs.map(x=>li(x.path,x.x,x.line,COL[x.color]||(x.color?'y':undefined))).join('')}</ul>`).join('')}</section>`;
 const b=dl.length?`<section aria-labelledby="l-due"><h2 id="l-due">Deadlines</h2><ul class="its">${dl.map(d=>{const n=days(now,d.date),t=[`${d.about?'about ':''}${short(d.date)}${d.end?' to '+short(d.end):''}`,!d.done&&when(d),d.at,d.yours&&'your note'].filter(Boolean).join(' · '),x=`<b>${esc(d.name)}</b><small class="${n<=2&&!d.done?'soon':''}">${esc(t)}</small>`;
  return `<li class="${d.done?'done ':''}">${tk(d.path,d.done,d.name,COL[d.color]||'n')}<button class="tx" id="t-${esc(d.path.replace('/','-'))}" data-open="${esc(d.path)}">${x}</button></li>`}).join('')}</ul></section>`:ready?'<p class="lead">No deadlines right now.</p>':'';
 const cs=courses();
 const fold=c=>{const rs=rowsOf(c.id),un=rs.filter(r=>!r.done),dn=rs.filter(r=>r.done),k='c-'+c.id,all=opened.has(k+'-done');
  const it=r=>li('rows/'+r.id,r,rowLine(r));
  return `<details data-k="${esc(k)}" ${opened.has(k)?'open':''}><summary id="s-${esc(k)}"><span>${esc(c.title)}</span><em>${sumLeft(un)?hm(sumLeft(un))+' left':un.length?plural(un.length,'open item'):rs.length?'0 left':''}</em><small>${esc([rs.length?`${dn.length} of ${rs.length} done`:'No files yet',c.next].filter(Boolean).join(' · '))}</small></summary><div class="in">${un.length?`<ul class="its">${un.map(it).join('')}</ul>`:''}${dn.length&&un.length?`<button class="more" id="m-${esc(k)}" data-more="${esc(k)}-done" aria-expanded="${all}">${all?'Hide':'Show'} ${dn.length} finished</button>`:''}${dn.length&&(all||!un.length)?`<ul class="its">${dn.map(it).join('')}</ul>`:''}</div></details>`};
 const co=cs.filter(c=>group(c)==='course'),cr=co.flatMap(c=>rowsOf(c.id)),tot=sumLeft(cr);
 const fin=i.finals&&i.finals>now?Math.max(1,days(now,i.finals)):0,pc=pace(cr),by=p=>{const n=Math.ceil(tot/p);return[short(plus(now,n)),inDays(n)]};
 const c=`<section aria-labelledby="l-co"><h2 id="l-co">Courses</h2>${co.length?`<p class="big">${tot?hm(tot)+' left':cr.length?'Nothing left':'No files yet'}</p>${fin?`<p class="lead">Finals ${inDays(fin)}, from ${short(i.finals)}${tot?`. That is ${hm(Math.ceil(tot/Math.max(1,fin/7)/5)*5)} a week.`:''}</p>`:''}${co.map(fold).join('')}`:'<p class="lead">No courses yet. Each one gets its own section here when its practice files arrive.</p>'}</section>`
 +(tot?`<section aria-labelledby="l-cl"><h2 id="l-cl">Clear by</h2><dl class="clr">${[[pc>=5?`Your average, ${hm(Math.round(pc/5)*5)} a day`:'',pc],['1 h a day',60],['2 h a day',120],['3 h 30 a day',210]].filter(x=>x[0]).map(([t,p])=>`<dt>${t}</dt><dd>${by(p)[0]}</dd><dd>${by(p)[1]}</dd>`).join('')}</dl>${pc<5?'<p class="sub">Your own average shows once you tick files or lower the time left.</p>':''}</section>`:'')
 +(i.copied?`<p class="end">Your backup is the ${backup?`<a href="${esc(backup)}" target="_blank" rel="noopener">Notion Today page</a>`:'Notion Today page'}, last copied ${esc(stamp(i.copied))}.</p>`:'');
 paper.firstElementChild.innerHTML=`<div>${hd}${b}${a}</div><div>${c}${reminders.on===null?'':`<p class="end"><button class="more" id="remind">Turn ${reminders.on?'off':'on'} notifications</button></p>`}<p class="end"><button class="more" id="signout">Sign out</button></p></div>`;paper.scrollTop=top}
document.addEventListener('toggle',e=>{const k=e.target.dataset?.k;if(!k||!e.target.isConnected)return;e.target.open?opened.add(k):opened.delete(k);store('opened',[...opened])},true);

function tickRow(id){const r=all('rows')[id];if(r)commit(fileOps(id,finish(r,!r.done,today())),r.title+(r.done?' is open again':' is finished'))}
function tickAny(path){const[c,id]=path.split('/'),x=all(c)[id];if(!x)return;
 if(c==='rows')tickRow(id);
 if(c==='placed')tick({...x,id});
 if(c==='bricks'||c==='deadlines'){const{doneOn,...b}=x;commit([[path,x.done?{...b,done:false}:{...b,done:true,doneOn:today()}]],(x.title||x.what)+(x.done?' is open again':' is done'))}}
const inBox=id=>{const b=all('bricks')['today-'+id];return list('placed').some(p=>p.brick==='today-'+id&&p.date>=today()&&!p.done)?'day':b&&!b.done?'box':''};
function toBox(id){const r=all('rows')[id],c=all('courses')[r?.course],in1=inBox(id);if(!r||in1==='day')return;const t=((c?c.title+' ':'')+r.title).slice(0,60);
 if(in1)return commit([['bricks/today-'+id,null]],t+' is out of the box');
 commit([['bricks/today-'+id,{title:t,section:'Studies',mins:blockLen(r),color:'yellow',once:true,order:0,by:'list',row:id}]],t+' is in the box')}
function dropDeadline(id){const d=all('deadlines')[id];if(d)commit([['deadlines/'+id,{...d,gone:true,mine:true}]],(d.what||'Deadline')+' is off the list')}
const nums=s=>{const o=new Set();for(const m of String(s).matchAll(/(\d+)\s*(?:-|–|—|to)\s*(\d+)|(\d+)(?![a-z\d])/gi)){if(m[3])o.add(+m[3]);else for(let i=+m[1];i<=Math.min(+m[2],+m[1]+99);i++)o.add(i)}return o};
const exLeft=(ex,did)=>{const o=nums(did);return Object.entries(ex).reduce((s,[n,m])=>s+(o.has(+n)?0:num(m,0)),0)};
const drive=u=>/^https:\/\/(drive|docs)\.google\.com\/[^\s"<>]*$/.test(u||'')?u:'';
function openItem(s){
 const R=s.kind==='row',x=s.id?all(R?'rows':'deadlines')[s.id]:null;if(R&&!x)return;
 const v=s.v||(R?{did:x.did||'',left:Math.max(0,num(x.left,num(x.mins,0)))}:{course:x?.course||'',what:x?.what||'',date:x?.date||today(),end:x?.end||''});sheet={...s,v:{...v}};
 if(R){const b=inBox(s.id),u=drive(x.url),done=x.done;
  $('form').innerHTML=`<h2 id="s-title" tabindex="-1" autofocus>${esc(x.title)}</h2>${x.note?`<p>${esc(x.note)}</p>`:''}${u?`<a href="${esc(u)}" target="_blank" rel="noopener">Open the file</a>`:''}`
  +(done?'':`<label>Did<input type="text" id="f-did" maxlength="120" placeholder="Ex 1-3, 5" value="${esc(v.did)}"></label><div class="f">Time left<div class="step"><button type="button" data-step="-15" aria-label="15 minutes less">−</button><output id="f-len">${hm(v.left)}</output><button type="button" data-step="15" aria-label="15 minutes more">+</button></div></div>`)
  +`<p id="err" role="alert"></p><div class="row">${done?'':'<button class="solid" id="save">Save</button>'}<button type="button" data-act="rowtick">${done?'Not finished':'Finished'}</button>${done?'':`<button type="button" data-act="tobox" ${b==='day'?'disabled':''}>${b==='day'?'In your day':b==='box'?'Take out of the box':'Put in the box'}</button>`}<button type="button" data-act="close">Close</button></div>`}
 else $('form').innerHTML=`<h2 id="s-title" tabindex="-1" autofocus>${s.id?'Deadline':'New deadline'}</h2><label>What<input type="text" id="f-what" maxlength="80" value="${esc(v.what)}"></label><div class="two"><label>Course<input type="text" id="f-course" maxlength="20" value="${esc(v.course)}"></label><label>Day<input type="date" id="f-date" value="${esc(v.date)}"></label></div><p id="err" role="alert"></p><div class="row"><button class="solid" id="save">Save</button>${s.id?'<button type="button" data-act="gone">Remove</button>':''}<button type="button" data-act="close">Close</button></div>`;
 if(!$('sheet').open)$('sheet').showModal()}
function readItem(from){const v=sheet.v;
 if(sheet.kind==='row'){const x=all('rows')[sheet.id];if($('f-did'))v.did=$('f-did').value;if(from==='f-did'&&x?.ex){v.left=exLeft(x.ex,v.did);$('f-len').textContent=hm(v.left)}return}
 v.what=$('f-what').value;v.course=$('f-course').value;v.date=$('f-date').value}
function saveItem(){readItem();const{kind,id,v}=sheet;
 if(kind==='row'){const r=all('rows')[id];$('sheet').close();if(!r||r.done)return;return commit(fileOps(id,{...r,did:v.did.trim(),left:v.left,hist:burned(r,today(),leftOf(r)-v.left)}),r.title+(v.left?`, ${hm(v.left)} left`:' has nothing left. Tick it when the file is finished'))}
 const what=v.what.trim();if(!what||!v.date){$('err').textContent=what?'Pick a day.':'Say what is due.';return $(what?'f-date':'f-what').focus()}
 const old=id?all('deadlines')[id]:{by:'me'},{end,about,...x}=old;$('sheet').close();
 commit([['deadlines/'+(id||mint('d')),{...(v.date===old.date?old:x),mine:true,what,course:v.course.trim(),date:v.date}]],what+', '+short(v.date))}
document.addEventListener('click',e=>{const b=e.target.closest('#list button,#tabs button');if(!b)return;
 if(b.dataset.tab)return show(b.dataset.tab);
 if(b.dataset.tick)return tickAny(b.dataset.tick);
 if(b.dataset.more){const k=b.dataset.more;opened.has(k)?opened.delete(k):opened.add(k);store('opened',[...opened]);return drawList()}
 if(b.id==='signout')return leave();
 if(b.id==='remind'){b.disabled=true;return void reminders.turn(!reminders.on).then(s=>{draw();if(s)toast(s)})}
 if(b.id==='addtask')return open({kind:'brick',id:null,v:{title:'',mins:30,color:'green',once:true}});
 if(b.dataset.open){const[c,id]=b.dataset.open.split('/'),x=all(c)[id];if(!x)return;
  if(c==='rows')return open({kind:'row',id});if(c==='deadlines')return open({kind:'deadline',id});
  if(!x.done||c==='placed')open({kind:c==='placed'?'placed':'brick',id,v:{...x,id,mins:Math.max(5,num(x.mins,30))}})}});
let spot=null,side=0;
function show(t){ // switch tabs; the day keeps its place, and the notes at the bottom follow
 if(document.body.dataset.tab==='blocks'){spot=$('scroll').scrollTop;side=$('tray').scrollLeft}
 tab=t;sessionStorage.setItem('tab',t);aim=null;cutting=false;document.body.dataset.tab=t;const L=t==='list';
 for(const b of $('tabs').children)b.dataset.tab===t?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current');
 $('toast').hidden=true;if(L)$('foot').append($('toast'));else $('box').prepend($('toast'))
 draw();if(!L){if(spot===null)look();else $('scroll').scrollTop=spot;$('tray').scrollLeft=side}}

async function leave(){ // clears what this device keeps, then ends the session
 if(Object.keys(out).length&&!confirm('Some changes are not saved yet. Sign out and lose them?'))return;
 left=true;for(const k of['base','out','opened','tab','backup'])localStorage.removeItem(k);await signOut()}

/* ---------- start ---------- */
let seen=today();
function wake(){if(seen!==today()){if(day===seen)day=today();seen=today();draw()}else{nowLine();if(tab==='list')freeLine()}}
setInterval(wake,30000);document.addEventListener('visibilitychange',()=>{if(!document.hidden){wake();flush()}});addEventListener('online',flush);
show(tab);reminders.look().then(draw,()=>{});
{
 const old=()=>{late=true;if(!Object.keys(out).length)note()}; // a change that waits says so itself
 const slow=setTimeout(()=>{old();if(!ready)$('sum').textContent='Your blocks are taking a while to load'},10000);
 const got={};
 const hear=(c,q)=>q.onSnapshot(s=>{
  if(s.metadata.fromCache&&(!s.docs.length||ready))return;
  base[c]=Object.fromEntries(s.docs.map(d=>[d.id,d.data()]));
  if(!s.metadata.fromCache){got[c]=1;if(got.bricks&&got.placed){ready=true;late=false;clearTimeout(slow);if(!Object.keys(out).length)note()}}
  store('base',base);draw()},()=>{old();clearTimeout(slow)});
 hear('bricks',db.collection('bricks'));
 hear('placed',db.collection('placed').where('date','>=',plus(today(),-42)));
 hear('fixed',db.collection('fixed').where('date','>=',plus(today(),-7)));
 for(const c of['courses','rows','deadlines','today'])hear(c,db.collection(c));
 flush()}
}
