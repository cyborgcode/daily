// The pure rules of the page: dates, sections, what is left, deadlines. The page and the MCP server both use them.

export const A=360,Z=1440; // the plate runs 6 AM to midnight
export const pad=n=>String(n).padStart(2,'0'),iso=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
export const at=s=>new Date(s+'T12:00:00'),plus=(s,n)=>{const d=at(s);d.setDate(d.getDate()+n);return iso(d)};
export const fmt=(s,o)=>at(s).toLocaleDateString('en-GB',o);
export const clock=m=>{m%=1440;const h=Math.floor(m/60);return(h%12||12)+(m%60?':'+pad(m%60):'')+(h<12?' AM':' PM')};
export const num=(v,d)=>Number.isFinite(+v)?+v:d;
export const hm=m=>m<60?m+' min':Math.floor(m/60)+' h'+(m%60?' '+pad(m%60):'');
export const plural=(n,w)=>n+' '+w+(n===1?'':'s'),days=(a,b)=>Math.round((at(b)-at(a))/864e5),inDays=n=>n<=0?'today':n===1?'tomorrow':`in ${n} days`;
export const short=d=>fmt(d,{weekday:'short',day:'numeric',month:'short'}).replace(',','');
export const leftOf=r=>r.done?0:Math.max(0,num(r.left,num(r.mins,0))),sumLeft=a=>a.reduce((s,r)=>s+leftOf(r),0);
export const group=c=>c.section==='other'?'other':'course';
export const byDate=(a,b)=>!!a.low-!!b.low||String(b.date||'').localeCompare(String(a.date||''))||num(a.order,99)-num(b.order,99)||String(a.title).localeCompare(b.title);
export const rowLine=r=>[r.slides&&'slides',r.done?'finished':leftOf(r)?hm(leftOf(r))+(num(r.mins,0)>leftOf(r)?' left':''):'',r.did&&'did: '+r.did,r.low&&'optional, do it last',r.note].filter(Boolean).join(' · ');
export const SECS=['Studies','Papers','Personal'],secOf=b=>b?.section||(b?.by==='list'?'Studies':'Personal');
export const span=x=>`${clock(x.start)} to ${clock(x.start+x.mins)}`;
// the nearest due day first, then Studies, Papers, Personal
export function sections(items,sec,due=()=>''){const m=new Map();for(const x of items){const k=sec(x);if(!m.has(k))m.set(k,[]);m.get(k).push(x)}
 const o=k=>SECS.includes(k)?SECS.indexOf(k):3,d=k=>m.get(k).map(due).filter(Boolean).sort()[0]||'9';
 return[...m.keys()].sort((a,b)=>d(a).localeCompare(d(b))||o(a)-o(b)||a.localeCompare(b)).map(k=>[k,m.get(k)])}

// The rules that need the documents: all(collection) gives {id: data}, today() the date, minute() the minutes after midnight.
export function rules({all,today,minute}){
const list=c=>Object.entries(all(c)).map(([id,v])=>({...v,id}));
const onDay=(c,d)=>list(c).filter(x=>x.date===d).map(x=>({...x,start:num(x.start,A),mins:Math.max(5,num(x.mins,30))})).sort((a,b)=>a.start-b.start);
const secPlaced=p=>{const b=all('bricks')[p.brick];return b?secOf(b):p.section||'Personal'};
const info=()=>all('today').info||{};
const rowsOf=c=>list('rows').filter(r=>r.course===c).sort(byDate);
const courses=()=>list('courses').sort((x,y)=>num(x.order,99)-num(y.order,99)||String(x.title).localeCompare(y.title));
function deadlines(){ // graded ones copied from Notion, other dates, and tasks with a due day, soonest first
 const now=today(),pend=list('placed').filter(p=>p.date>=now);
 const a=list('deadlines').filter(d=>!d.gone&&d.date&&(d.done?d.doneOn===now:(d.end||d.date)>=now)).map(d=>({...d,path:'deadlines/'+d.id,name:[d.course,d.what].filter(Boolean).join(' ')}));
 const b=list('bricks').filter(b=>b.once&&b.due&&(!b.done||b.doneOn===now)).map(b=>{const p=pend.find(p=>p.brick===b.id&&!!p.done===!!b.done);return{date:b.due,done:b.done,path:p?'placed/'+p.id:'bricks/'+b.id,name:b.title,color:b.color||'yellow',at:p&&!p.done?`in your day ${p.date===now?'':short(p.date)+' '}at ${clock(p.start)}`:''}});
 return[...a,...b].sort((x,y)=>!!x.done-!!y.done||x.date.localeCompare(y.date))}
const when=d=>{const n=days(today(),d.date),m=d.end?days(today(),d.end):n;if(m<0)return plural(-m,'day')+' ago';return d.end&&m>n?(n<=0?m===1?'today or tomorrow':`within ${m} days`:`in ${n} to ${m} days`):inDays(n)};
function freeText(){const now=today(),m=minute(),e=onDay('fixed',now),i=info();
 if(!e.length)return i.calendar&&now>i.calendar?'Calendar times not updated for today':'Nothing on your calendar today';
 const end=Math.max(...e.map(x=>x.start+x.mins));return end>m?'Free after '+clock(end):'Free for the rest of the day'}
function leftToday(dl=deadlines()){ // calendar times and placed blocks in order, then single tasks with no time
 const now=today(),i=info(),ev=onDay('fixed',now),all0=onDay('placed',now),pend=list('placed').filter(p=>p.date>=now),top1=new Set(dl.map(d=>d.path));
 const pl=all0.filter(p=>!top1.has('placed/'+p.id));
 const once=list('bricks').filter(b=>b.once&&!b.due&&(b.done?b.doneOn===now:!pend.some(p=>p.brick===b.id))&&!all0.some(p=>p.brick===b.id));
 const pick=i.start?.date===now?(i.start.rows||[]).map(id=>list('rows').find(r=>r.id===id)).filter(r=>r&&!r.done&&!once.some(b=>b.id==='today-'+r.id)&&!all0.some(p=>p.brick==='today-'+r.id)):[];
 const name=r=>{const c=all('courses')[r.course];return c&&group(c)==='course'?c.title+' ':''};
 const its=[...pl.map(p=>({k:secPlaced(p),t:p.start,done:p.done,path:'placed/'+p.id,x:p,line:span(p),color:p.color||'yellow'})),
  ...pick.map(r=>({k:'Studies',t:2000,done:r.done,path:'rows/'+r.id,x:{...r,title:name(r)+r.title},line:'start with this, '+rowLine(r)})),
  ...once.map(b=>{const r=b.row&&list('rows').find(r=>r.id===b.row);return{k:secOf(b),t:3000+num(b.order,99),done:b.done,n:b.title,...(r?{path:'rows/'+r.id,x:{...r,title:name(r)+r.title},line:rowLine(r),color:'yellow'}:{path:'bricks/'+b.id,x:b,line:hm(num(b.mins,30)),color:b.color||'yellow'})}})]
  .sort((a,b)=>!!a.done-!!b.done||a.t-b.t||String(a.n||'').localeCompare(b.n||''));
 const open=its.filter(x=>!x.done).length,mins=[...pl,...once].filter(x=>!x.done).reduce((s,x)=>s+(x.row&&all('rows')[x.row]?leftOf(all('rows')[x.row]):num(x.mins,0)),0)+sumLeft(pick);
 return{ev,its,open,mins}}
return{list,onDay,secPlaced,info,rowsOf,courses,deadlines,when,freeText,leftToday}}
