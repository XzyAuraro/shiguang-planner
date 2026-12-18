
'use strict';

const $=s=>document.querySelector(s), esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const pad=n=>String(n).padStart(2,'0'), clock=t=>pad(Math.floor(t/60))+':'+pad(t%60), mins=s=>s?Number(s.split(':')[0])*60+Number(s.split(':')[1]):NaN
const dur=m=>[m>=60?Math.floor(m/60)+' 小时':'',m%60?m%60+' 分钟':''].filter(Boolean).join(' ')||'0 分钟'
let origin='',last=0,limitDay=0,sub={},stages=[],checks=[],days=[],subjects=[],dates=[]
const range=n=>Array.from({length:n},(_,i)=>i),sum=a=>a.reduce((p,b)=>p+b.m,0)
const isoNow=()=>{const z=new Date();return [z.getFullYear(),pad(z.getMonth()+1),pad(z.getDate())].join('-')}
const distance=(a,b)=>Math.round((Date.parse(a)-Date.parse(b))/86400000)
const date=d=>{const z=new Date(origin+'T12:00:00');z.setDate(z.getDate()+d);return z}
const md=d=>(date(d).getMonth()+1)+'月'+date(d).getDate()+'日',short=d=>(date(d).getMonth()+1)+'.'+pad(date(d).getDate()),week=d=>'星期'+'日一二三四五六'[date(d).getDay()]
const today=()=>origin?distance(isoNow(),origin):0
const period=()=>date(0).getFullYear()+' 年 '+md(0)+' — '+date(last).getFullYear()+' 年 '+md(last)
const phase=d=>stages.findIndex(x=>d<=x[0])
function bindPlan(){
 const meta=state.meta,changed=origin!==meta.origin
 origin=meta.origin;last=meta.last;limitDay=meta.courses?last:last-1
 sub=meta.catalog;stages=meta.stages;checks=meta.checks
 days=range(last+1)
 subjects=Object.entries(sub).filter(([s])=>s!=='r').map(([s,x])=>[s,x[0]])
 dates=days.slice(0,limitDay+1).map(d=>[d,md(d)+' '+week(d)])
 if(changed||day>last)day=Math.min(last,Math.max(0,today()))
 real=today()
}
function restorePlan(){
 if(state.meta.courses)return generate(state.meta.origin,state.meta.hours,state.meta.courses,state.meta.prefs)
 return schedule({...clone(state.meta.base),meta:state.meta})
}
const job=(v,id)=>v.jobs.find(x=>x.id===id), title=j=>sub[j.s][0]+' · '+j.n
const examTime=e=>e.t??(e.s==='h'?825:540)
function fixed(v,d){
 let arr=v.exams.filter(e=>e.d===d).map(e=>({...e,t:examTime(e),unknown:e.t==null,exam:true}))
 if(!v.meta.courses&&[6,13].includes(d)){
 let t=Math.max(1005,...arr.map(b=>b.t+b.m));if(t<1095)arr.push({s:'r',d,t,m:1095-t,rest:true})
 }
 return arr
}
const rule=(v,d)=>v.rules[d]||{start:v.meta.courses?(Number.isInteger(v.meta.prefs?.dailyStart)?v.meta.prefs.dailyStart:540):600,end:v.meta.courses?(Number.isInteger(v.meta.prefs?.dailyEnd)?v.meta.prefs.dailyEnd:1340):1340,style:'carry'}
function windows(start,end,blocks){
 let p=start,a=[]
 for(let b of blocks.slice().sort((x,y)=>x.t-y.t)){
 if(b.t>p&&p<end)a.push([p,Math.min(end,b.t)])
 p=Math.max(p,b.t+b.m)
 }
 if(p<end)a.push([p,end])
 return a
}
function breaks(v,d){
 let noon=v.exams.some(e=>e.d===d&&examTime(e)===780)
 return [[noon?720:750,noon?105:75,'午饭、休息'],[975,30,'课间休息'],[1095,75,'晚饭、休息'],[1260,20,'晚间休息']].map(([t,m,n])=>({t,m,n}))
}
function schedule(v,from=0){
 if(v.meta.courses)return customSchedule(v,from)
 const keep=v.plan.filter(b=>b.done||b.d<from)
 v.plan=keep
 const queue=v.jobs.map(j=>({...j,left:j.m-sum(keep.filter(b=>b.id===j.id))})).filter(j=>j.left>0)
 const ex=Object.fromEntries(v.exams.map(e=>[e.s,e]))
 const last=j=>j.daily?j.d:ex[j.s]?.d??31
 const put=(j,d,t,m)=>{v.plan.push({id:j.id,d,t,m});j.left-=m}
 for(let d=from;d<32;d++){
 let tasks=queue.filter(j=>!j.daily&&j.left>0&&j.d<=d&&last(j)>=d)
 tasks.sort((a,b)=>(last(a)!==d)-(last(b)!==d)||a.d-b.d||a.rank-b.rank)
 let daily=queue.find(j=>j.daily&&j.d===d)
 let blocked=[...fixed(v,d),...breaks(v,d),...keep.filter(b=>b.d===d)]
 if(d===11)blocked.push({t:930,m:75})
 if(d===6)blocked.push({t:825,m:270})
 if(d===13)blocked.push({t:0,m:1170})
 let {start,end,style}=rule(v,d)
 let limit=style==='extend'?1430:(!v.rules[d]&&tasks.some(j=>j.d<d)?1400:end)

 let need=tasks.reduce((n,j)=>n+j.left,0)+(daily?.left||0)
 let cap=windows(start,end,blocked).reduce((n,[l,h])=>n+h-l,0)
 end=Math.min(limit,end+Math.max(0,need-cap))
 if(daily){
 let slots=windows(start,end,blocked)
 // Reserve the daily hour before distributing study work.
 let fit=slots.filter(([a,b])=>b-a>=daily.left)

 if(fit.length){
 let [a,b]=d>=21?fit[0]:fit.at(-1)
 let t=d>=21?a:Math.min(b-daily.left,Math.max(a,end-daily.left))
 blocked.push({t,m:daily.left});put(daily,d,t,daily.left)
 }else{
 for(let [a,b] of slots.reverse()){if(!daily.left)break;let m=Math.min(b-a,daily.left);blocked.push({t:b-m,m});put(daily,d,b-m,m)}
 }
 }
 let free=windows(start,end,blocked)
 // Preserve the earlier plan's reserved first evening session.
 let reservedJob=tasks.find(j=>j.id==='0-3'),exercise=tasks.find(j=>j.id==='0-2')
 let room=free.reduce((n,[a,b])=>n+b-a,0)
 if(d===0&&reservedJob&&exercise&&reservedJob.rank===3&&exercise.rank===2){
 let reserved=Math.max(0,60-(reservedJob.m-reservedJob.left)),before=tasks.filter(j=>j.rank<2).reduce((n,j)=>n+j.left,0)
 if(room-before>=reserved)exercise.allow=room-before-reserved
 }
 for(let [a,b] of free){
 while(a<b){
 let j=tasks.find(j=>j.left>0&&j.allow!==0&&(last(j)>d||!ex[j.s]||a<examTime(ex[j.s]))&&(j.rank!==d*10+3||d<17||d>19||a>=1170))
 if(!j)break
 let m=Math.min(j.allow??Infinity,j.left,b-a,last(j)===d&&ex[j.s]?examTime(ex[j.s])-a:Infinity)
 put(j,d,a,m);a+=m;if(j.allow!=null)j.allow-=m
 }
 }
 if(exercise)delete exercise.allow
 }
 v.plan.sort((a,b)=>a.d-b.d||a.t-b.t)
 v.pending=queue.filter(j=>j.left>0).map(j=>({id:j.id,m:j.left,d:last(j)}))
 return v
}

const paths={
book:'M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15',
cal:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M8 14h2m4 0h2m-8 3h2',
grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
flag:'M5 22V4q3-3 8 0 3 2 7 0v10q-4 2-8 0-4-2-7 0',
check:'m5 12 4 4 10-10',cloud:'M7 18H6a4 4 0 0 1-.5-8 7 7 0 0 1 13.6-1 5 5 0 0 1 .2 9H17m-9-4 3 3 5-6',
settings:'m10 2-.6 2.2-2.6 1.5-2.2-.5-2 3.6 1.6 1.7v3l-1.6 1.7 2 3.6 2.2-.5 2.6 1.5L10 22h4l.6-2.2 2.6-1.5 2.2.5 2-3.6-1.6-1.7v-3l1.6-1.7-2-3.6-2.2.5-2.6-1.5L14 2zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
left:'m15 6-6 6 6 6',right:'m9 6 6 6-6 6',plus:'M12 5v14M5 12h14',close:'M6 6l12 12M6 18 18 6',
time:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
adjust:'M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
pen:'m16 4 4 4M4 16 17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM13 21h8',
flask:'M9 3h6M10 3v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8m-5 3h.1m3 1h.1',
audio:'M3 16v-4a9 9 0 0 1 18 0v4M5 13h3v7H5q-2 0-2-2v-3q0-2 2-2m14 0h-3v7h3q2 0 2-2v-3q0-2-2-2',
graph:'M9 6a3 3 0 1 1 6 0 3 3 0 0 1-6 0M2 18a3 3 0 1 1 6 0 3 3 0 1 1-6 0m14 0a3 3 0 1 1 6 0 3 3 0 1 1-6 0M6 15l4-6m4 0 4 6M8 18h8',
music:'M9 18V6l12-3v12M9 18a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0m12-3a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
hex:'M12 2 21 7v10l-9 5-9-5V7zM7 9l5-3m5 3v6m-5 3-5-3',
code:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
test:'m13 3 8 8m-7-7L3 15a4.2 4.2 0 0 0 6 6L20 10M9 10h10',
box:'M12 2 21 7v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
star:'m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',coffee:'M3 9h14v6a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zm14 1h2a3 3 0 0 1 0 6h-2M6 3v2m4-2v2m4-2v2',
more:'M5 12h.1M12 12h.1M19 12h.1',undo:'M3 4v7h7M3 11Q7 3 15 6t5 12Q17 22 10 20',
list:'M9 6h12M9 12h12M9 18h12M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2',
target:'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 9-9m-4 4V3m0 4h4',
save:'M4 4h13l4 4v12H3V4zM8 4v6h8V4M8 20v-6h8v6',
image:'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm1 11 4-4 3 3 4-5 3 6M8.5 9.5a1 1 0 1 0 0 .01'}
function icon(n,k=18){return `<svg aria-hidden="true" width="${k}" height="${k}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="${n==='more'?3.5:1.8}"><path d="${paths[n]}"/></svg>`}
function tile(s,n){let x=sub[s];return `<span class="tile" style="color:${x[2]};background:${x[3]}">${icon(n||x[1],22)}</span>`}
function scenery(){
 let seed=152,rand=()=>((seed=seed*16807%2147483647)/2147483647)
 function pine(x,y,h,c){return `<g transform="translate(${x} ${y}) scale(${h/100})" fill="${c}"><path d="M-1 1V-23L-24-17-10-38-20-34-8-55-15-52-6-71-10-68 0-100 10-69 7-70 16-51 8-54 21-34 12-36 25-17 1-23V1Z"/><path fill="#1e5246" opacity=".2" d="M0-100 10-69 7-70 16-51 8-54 21-34 12-36 25-17 0-23Z"/></g>`}
 function grove(x,y,h,c){return range(9).map(i=>pine(x+i*h*.23,y+rand()*8,h*(.38+rand()*.72),c)).join('')}
 return `<svg class="scene" viewBox="0 0 780 220" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
 <defs>
 <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#daeee6"/><stop offset=".71" stop-color="#fff5d8"/></linearGradient>
 <linearGradient id="hill" x2=".75" y2=".6"><stop stop-color="#d8e8b5"/><stop offset="1" stop-color="#7daa75"/></linearGradient>
 <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".74" numOctaves="3" stitchTiles="stitch"/></filter>
 </defs>
 <path fill="url(#sky)" d="M0 0h780v220H0z"/>
 <circle cx="500" cy="77" r="42" fill="#ffd883"/>
 <g fill="#fffef2" opacity=".88"><path d="M190 68q25-2 35-9 14-10 27-8 29-30 70-4 20-4 31 6 12 6 55 8zM505 44q26 0 47-10 18-12 36-7 34-26 61 1 22-4 34 5l39 5zM408 99l44-8 70 4 19 4z"/></g>
 <path fill="#c1dccd" d="M0 114Q107 74 206 92T350 104L399 90Q426 81 457 100L514 111Q540 101 578 79T656 73Q702 82 780 47V220H0Z"/>
 <path fill="#9fc8b6" d="M0 102Q84 84 155 110T293 119Q357 89 409 109T525 138Q570 120 624 99T721 91L780 74V220H0Z"/>
 <path fill="#75aa93" d="M0 133Q94 104 180 126T326 127Q375 116 460 149L639 138 780 86V220H0Z"/>
 ${grove(585,129,35,'#619a83')}${grove(648,116,41,'#619a83')}${grove(235,145,29,'#73a38a')}
 <path fill="#548e78" d="M335 177Q530 159 607 125T780 94V220H335Z"/>
 <path fill="url(#hill)" d="M0 155Q142 121 247 139T441 177Q578 98 780 142V220H0Z"/>
 ${grove(322,167,38,'#649574')}${pine(375,169,61,'#558868')}${pine(391,169,45,'#447d65')}
 <path fill="#ccd98e" d="M160 220Q456 126 559 136Q661 119 780 151V220Z"/>
 <path fill="#fff1c7" d="M547 138Q479 143 548 155T530 185Q442 197 496 220H388Q362 188 500 180T525 158Q462 143 547 138Z"/>
 ${pine(569,139,51,'#39735c')}${pine(585,138,68,'#346e5a')}${pine(607,138,39,'#548663')}
 <g transform="translate(508 101)"><path fill="#fffbda" d="M0 18 17 0 35 18v21H0Z"/><path fill="#efd4a6" d="M35 18h27v21H35z"/><path fill="#855746" d="M43-4h6v14h-6z"/><path fill="#c56b45" d="M-4 20 14-1h33l19 21H34L16 4 2 20Z"/><path fill="#734f39" d="M12 26h8v13h-8zM43 25h6v7h-6zm10 0h6v7h-6z"/><circle cx="16" cy="16" r="3" fill="#aa714b"/></g>
 <path fill="#80ac75" d="M0 146Q192 123 423 189L473 193Q278 196 256 220H0ZM525 220Q695 170 780 183V220Z"/>
 <path fill="#619766" d="M0 186Q191 151 376 206L413 220H0ZM552 173Q697 169 780 129V220H629Z"/>
 <g stroke="#805e40" stroke-width="2" opacity=".75"><path d="m595 151 141 16m-139-11 141 17M599 146v14m19-12v15m22-13v17m23-14v17m26-14v18"/></g>
 ${grove(642,174,69,'#3e795e')}${pine(714,175,117,'#306e58')}${pine(756,172,154,'#265946')}${pine(682,182,92,'#28674f')}
 <path fill="#39795c" d="M524 220Q669 155 780 160V220Z"/>
 <path fill="#285f4c" d="M605 220Q696 174 780 183V220Z"/>
 ${range(125).map(i=>{let x=rand()*780,y=170+rand()*55;if(x>355&&x<572)return '';return `<path d="M${x} ${y}l${2+rand()*5} -1" stroke="${i%3?'#fff1ac':'#ebc36a'}" opacity=".8" stroke-width="${1+rand()}" stroke-linecap="round"/>`}).join('')}
 <g fill="none" stroke="#416b5c" stroke-linecap="round" stroke-width="2"><path d="M367 53q6 0 10 5 3-7 10-8m8-12q5 0 8 4 2-5 8-6m-4 27q4 0 7 4 2-5 7-6"/></g>
 <rect width="780" height="220" filter="url(#grain)" opacity=".10"/></svg>`
}
const clone=x=>JSON.parse(JSON.stringify(x))
let state,historyList=[],notifyTimer,view=0,day=0,real=today(),showBreaks=false
const modal=$('#modal')
const forDay=(v,d)=>v.plan.filter(b=>b.d===d), doneFor=(v,id)=>sum(v.plan.filter(b=>b.done&&b.id===id))
const button=(a,t,n='',cl='btn',extra='')=>`<button type="button" class="${cl}" data-a="${a}" ${extra}>${n?icon(n):''}${t}</button>`
const ib=(a,n,t,extra='')=>button(a,'',n,'icon',`aria-label="${t}" title="${t}" ${extra}`)
const head=(t,right='',n='')=>`<div class="head"><h2>${n?icon(n,20):''}${t}</h2>${right}</div>`
const card=(t,content,right='',n='')=>`<section class="card">${head(t,right,n)}${content}</section>`
const badge=(s,w=false)=>`<span class="badge ${w?'warn':''}">${s}</span>`
function toast(msg,undo=true){clearTimeout(notifyTimer);$('#toast').innerHTML=esc(msg)+(undo?button('undo','撤销','',''):'');notifyTimer=setTimeout(()=>$('#toast').innerHTML='',4600)}
function commit(v,msg){historyList=state?[state,...historyList].slice(0,18):[];building=false;state=v;save();modal.close();render();toast(msg,!!historyList.length)}
function undo(){if(!historyList.length)return;state=historyList.shift();save();modal.close();render();toast('已撤销上一步',false)}
function progress(arr){
 let count=arr.filter(b=>b.done),all=sum(arr),m=sum(count),per=all?Math.round(m/all*100):0
 return card(day===today()?'今日进度':'当日进度',`<div class="progress"><div class="ring"><svg width="100%" height="100%" viewBox="0 0 110 110"><circle cx="55" cy="55" r="49" fill="none" stroke="#e7f1eb" stroke-width="9"/><circle cx="55" cy="55" r="49" fill="none" stroke="#358864" stroke-width="9" stroke-linecap="round" pathLength="100" stroke-dasharray="${per} 100" opacity="${per?1:0}"/></svg><div><b>${per}<small>%</small></b><span>时长完成率</span></div></div><div class="stats"><div>完成任务<strong>${count.length} / ${arr.length} 项</strong></div><div>计划学习<strong>${dur(all)}</strong></div><div>已学时长<strong>${dur(m)}</strong></div></div></div>`,'','target')
}
function examRows(list,full=false){
 return `<div class="rows">${list.map(e=>{
 let diff=e.d-day
 let modeTag=e.mode?' · '+esc(e.mode):e.s==='h'?' · 开卷':''
 let locTag=e.location?' · '+esc(e.location):''
 let noteTag=full&&e.note?' · '+esc(e.note):''
 return `<button data-a="${full?'exam:'+e.s:'day:'+e.d}" class="row">${tile(e.s)}<div class="desc"><strong>${sub[e.s][0]}${modeTag}</strong><span class="muted">${md(e.d)}${full?' '+week(e.d):''} · ${e.t==null?'时间待定':clock(e.t)+(full?'–'+clock(e.t+e.m):'')}${locTag}${noteTag}</span></div><span class="count">${diff>0?'还有 <b>'+diff+'</b> 天':diff===0?'当天考试':'已过 '+(-diff)+' 天'}</span>${full?icon('pen',16):''}</button>`
 }).join('')}</div>`
}
function timeRow(b){
 let j=b.id?job(state,b.id):b, index=state.plan.indexOf(b),now=new Date(),ct=now.getHours()*60+now.getMinutes(),active=day===today()&&!b.done&&b.t<=ct&&ct<b.t+b.m&&!b.unknown
 let examMode=b.mode?'（'+b.mode+'）':b.s==='h'?'（开卷）':''
 let name=b.exam?sub[b.s][0]+'考试'+examMode:b.rest?b.n||'考后休息':title(j)
 let info=b.unknown?'时段暂留，点击设置时间':b.exam?'固定考试 · 预计 '+dur(b.m)+(b.location?' · '+b.location:''):dur(b.m)
 if(b.id&&b.m<j.m)info+=' · 分段'
 if(b.d>j.d)info+=' · '+short(j.d)+' 顺延'
 if(j.daily&&day>=21)info+=' · 建议'
 let event=b.id?'edit:'+index:b.exam?'exam:'+j.s:'routine'
 return `<div class="block ${active?'current':''} ${b.done?'finished':''}"><div class="hour">${b.unknown?'待定':clock(b.t)}<small>${b.unknown?'':clock(b.t+b.m)}</small></div><div class="track"></div><div class="slot">${tile(j.s,j.id==='0-2'?'pen':'')}<button data-a="${event}" class="desc"><strong>${esc(name)}</strong><span class="meta">${icon('time',14)}${info}</span></button>${active?badge('当前时段'):b.exam?badge('考试',true):''}
 ${b.id?`<button class="tick" role="checkbox" aria-label="完成 ${esc(name)}" aria-checked="${!!b.done}" data-a="tick:${index}"><span>${b.done?icon('check',16):''}</span></button><button class="icon more" aria-label="编辑 ${esc(name)}" data-a="${event}">${icon('more')}</button>`:b.exam?ib(event,'right','考试设置'):''}</div></div>`
}
function goal(d,arr){
 if(arr.length&&arr.every(b=>b.done))return '当日学习任务已完成，留点时间休息和复盘。'
 let names=[...new Set(arr.filter(b=>!b.done).map(b=>sub[job(state,b.id).s][0]))]
 let exams=state.exams.filter(e=>e.d===d).map(e=>sub[e.s][0])
 let next=arr.find(b=>!b.done&&job(state,b.id).s!=='i')
 let rest=next?names.filter(s=>s!==sub[job(state,next.id).s][0]):[]
 return exams.length?exams.join('、')+'考试。'+(names.length?'待学 · '+names.join('、'):''):next?'先学'+esc(title(job(state,next.id)))+(rest.length?'，再复习'+rest.join('、'):'')+'。':names.length?'待学 · '+names.join('、'):'查看本阶段目标与考试安排。'
}
function pendingNotice(){
 let list=state.pending
 return list.length?`<div class="notice warn">${list.length} 项任务在截止前还差 ${dur(sum(list))}，未自动移过考试。${button('pending','查看缺口','','')}</div>`:''
}
function dayPage(){
 let arr=forDay(state,day),p=phase(day),stage=stages[p]
 let picker=`<div class="flex picker">${ib('day:'+(day-1),'left','前一天',day===0?'disabled':'')}${ib('dates','cal','选择日期') }${ib('day:'+(day+1),'right','后一天',day===last?'disabled':'')}${day!==today()&&days.includes(today())?button('home','今天','','back'):''}</div>`
 let hero=`<section class="hero">${scenery()}<div class="tag">${icon('flag',16)}${stage[1]}<i></i>复习第 ${day+1} 天</div><div class="flex datebar"><h1>${md(day)}</h1><span class="weekday">${week(day)}</span>${picker}</div><p>${goal(day,arr)}</p></section>`
 let rows=[...arr,...fixed(state,day)]
 if(showBreaks&&day<=limitDay)rows.push(...breaks(state,day).filter(b=>!rows.some(z=>clash(z,b))).map(b=>({...b,rest:true,s:'r'})))
 let act=day>limitDay?'':`<div class="actions">${button('record','记录学习','pen')}${button('adjust','调整计划','adjust','primary')}</div>`
 let foot=day>limitDay?'':`<div class="foot">${button('add','添加任务','plus','link') }${button('breaks',showBreaks?'隐藏休息':'显示休息','coffee','link')}</div>`
 let warning=state.meta.courses?'每天计划学习 '+state.meta.hours+' 小时。考试和已完成时段会在调整时保留。':state.meta.notes[day>=10&&day<=13?1:day>=21?2:0]
 let earlier=state.plan.filter(b=>b.d<day&&!b.done)
 let backlog=earlier.length&&day<=today()&&day<=limitDay?`<div class="notice warn">之前还有 ${earlier.length} 个时段未勾选。${button('catch','处理未完成任务','','')}</div>`:''
 return hero+`<div class="cols"><div class="stack">${pendingNotice()}${backlog}${card('学习时间表','<div class="schedule">'+(rows.length?rows.sort((a,b)=>a.t-b.t).map(timeRow).join(''):'<p class="hint pad">今天没有安排任务，可以添加学习内容或留作休息。</p>')+'</div>'+foot,act,'time')}
 ${card('阶段目标',`<div class="pad hint" style="padding-top:0">${stage[2]}<br>${warning}</div>`,button('routine','每日作息','coffee','link'),'flag')}</div>
 <aside>${day<=limitDay?progress(arr):''}${card('近期考试',examRows(state.exams.filter(e=>e.d>=day).slice(0,4)),button('nav:2','查看全部 '+icon('right',14),'','link'),'cal')}</aside></div>`
}
function calendar(){
 let html=`<div class="grid">${[...'一二三四五六日'].map(x=>'<center class="muted">'+x+'</center>').join('')}${'<span></span>'.repeat((date(0).getDay()+6)%7)}`
 return html+days.map(d=>{
 let es=state.exams.filter(e=>e.d===d),arr=forDay(state,d),m=sum(arr.filter(b=>!b.done))
 return button('day:'+d,short(d)+'<small>'+(es.length?es.length+' 场考试':m?(m/60).toFixed(1).replace('.0','')+' h':arr.length?'已完成':'休息')+'</small>','','day '+(es.length?'examday ':'')+(d===day?'selected':''))
 }).join('')+'</div>'
}
function milestone(v,[d,label,ids]){
 let ids2=ids.map(id=>job(v,id)).filter(Boolean),jobs=v.jobs.filter(j=>ids2.some(k=>k.s===j.s&&(v.meta.courses||k.rank>=j.rank)))
 let done=jobs.length&&jobs.every(j=>doneFor(v,j.id)>=j.m),pending=jobs.some(j=>v.pending.some(b=>b.id===j.id))
 let end=Math.max(-1,...v.plan.filter(b=>jobs.some(j=>j.id===b.id)).map(b=>b.d))
 return {d,label,done,end,pending:pending||!ids2.length}
}
function overview(){
 let subs=Object.keys(sub).filter(s=>state.jobs.some(j=>j.s===s)).map(s=>{
 let jobs=state.jobs.filter(j=>j.s===s),m=sum(jobs),n=jobs.reduce((a,j)=>a+doneFor(state,j.id),0),pct=Math.round(n/m*100)
 let c=state.meta.courses?.find(c=>c.s===s),chapters=jobs.filter(j=>c?j.chapter:/^第 [1-9] 章$/.test(j.n))
 return `<button class="row" data-a="subject:${s}">${tile(s)}<div class="desc"><strong>${sub[s][4]||sub[s][0]}</strong><div class="bar" style="width:100%"><i style="width:${pct}%"></i></div><small class="muted">${dur(n)} / ${dur(m)}${c||chapters.length?' · '+((c?.learned||0)+chapters.filter(j=>doneFor(state,j.id)===j.m).length)+' / '+(c?.total||chapters.length)+' 章'+(c?' · '+c.mastery:''):''}</small></div><b>${pct}%</b>${icon('right',15)}</button>`
 }).join('')
 let targets=checks.map(c=>{
 let {d,label,done,end,pending}=milestone(state,c)
 return `<button data-a="day:${d}" class="row"><b style="min-width:46px">${short(d)}</b><div class="desc">${label}</div>${badge(pending?'待安排':done?'已完成':end>d?'延至 '+short(end):'预计 '+short(end),pending||!done&&end>d)}</button>`
 }).join('')
 return `<div class="pagehead"><div><h1>复习总览</h1><p class="muted">${period()}</p></div>${button('home','回到今天','cal')}</div>${pendingNotice()}<div class="cols"><div class="stack">${card('复习日历','<div class="pad">'+calendar()+'</div>','<small class="muted">显示剩余学时 · 点击查看当日</small>','cal')}${card('进度检查','<div class="rows">'+targets+'</div>','<small class="muted">原定日期与当前预计进度</small>','flag')}</div><div class="stack">${card('科目进度','<div class="rows">'+subs+'</div>','','book')}</div></div>`
}
function examsPage(){return `<div class="pagehead"><div><h1>考试日历</h1><p class="muted">以 ${md(day)} 为基准 · 点击考试可修改时间</p></div>${button('home','回到今天','cal')}</div><div class="cols">${card('全部考试',examRows(state.exams,true),'共 '+state.exams.length+' 场','cal')}<div class="stack">${card('备考提醒',`<div class="pad hint" style="padding-top:0">${esc(state.meta.examNote)}</div>`,'','flag')}${pendingNotice()}</div></div>`}
function render(){
 if(!account||building)return
 if(!state)return wizard()
 bindPlan()
 $('#main').onclick=null
 $('nav').innerHTML=['每日计划','复习总览','考试日历'].map((t,i)=>button('nav:'+i,t,['list','grid','cal'][i],i===view?'on':'')).join('')
 statusBar()
 $('#main').innerHTML=[dayPage,overview,examsPage][view]()
}

const clash=(a,b)=>a.t<b.t+b.m&&b.t<a.t+a.m
const options=(choices,selected)=>choices.map(([x,y])=>`<option value="${esc(x)}" ${x==selected?'selected':''}>${esc(y)}</option>`).join('')
const select=(text,id,list,val)=>`<label>${text}<select id="${id}">${options(list,val)}</select></label>`
const field=(text,id,v,type='text',extra='')=>`<label>${text}<input id="${id}" type="${type}" value="${esc(v)}" ${extra}></label>`
const minutes=(text,m)=>field(text,'amount',m,'number','min="1" max="1440" step="1"')
const fieldline=(...content)=>'<div class="fieldline">'+content.join('')+'</div>'
const hint=s=>'<p class="hint">'+s+'</p>'
function openBox(t,html){
 modal.innerHTML=head(t,ib('close','close','关闭'))+'<div class="body">'+html+'</div>'
 if(!modal.open)modal.showModal()
 modal.scrollTop=0
}
const value=id=>$('#'+id).value, amount=()=>Number(value('amount'))
function ensure(ok,msg){if(!ok)throw Error(msg)}
function validTime(t){ensure(Number.isInteger(t)&&t>=0&&t<1440,'请填写有效时间。')}
function validMinutes(m){ensure(Number.isInteger(m)&&m>=1&&m<=1440,'时长需为 1 至 1440 的整数分钟。')}
function preview(v,d){
 let arr=forDay(v,d),after=forDay(v,d+1),delta=sum(after)-sum(forDay(state,d+1))
 let last=Math.max(0,...arr.map(b=>b.t+b.m))
 let later=v.plan.filter(b=>b.d>d&&b.d>job(v,b.id).d&&!b.done)
 let slip=checks.map(c=>milestone(v,c)).filter(x=>!x.done&&x.end>x.d)
 let info=[...arr,...fixed(v,d).filter(b=>b.exam)].sort((a,b)=>a.t-b.t).map(b=>`<div><span>${b.unknown?'时间待定':clock(b.t)+'–'+clock(b.t+b.m)}</span><span>${b.exam?sub[b.s][0]+'考试':esc(title(job(v,b.id)))}${b.done?' ✓':''}</span></div>`).join('')
 let moved=arr.length||d<=limitDay?`<b>${md(d)} · ${dur(sum(arr))}${last?' · '+clock(last)+' 结束':''}</b>${info}`:''
 if(d<limitDay)moved+=`<p><b>${md(d+1)} · ${dur(sum(after))}</b>${delta?'（'+(delta>0?'增加':'减少')+dur(Math.abs(delta))+'）':''}</p>`
 if(d===0&&job(v,'0-3')&&job(v,'0-3').d===0&&sum(arr.filter(b=>b.id==='0-3'))<60)moved+=hint('今晚预留任务不足 1 小时，可延长当天或调整任务顺序。')
 if(later.length)moved+=hint('顺延至 '+md(Math.max(...later.map(b=>b.d)))+'，包括 '+[...new Set(later.map(b=>sub[job(v,b.id).s][0]))].join('、')+'。')
 if(slip.length)moved+=hint('检查节点顺延 · '+slip.map(x=>x.label+' → '+short(x.end)).join('，'))
 if(v.pending.length)moved+=`<p class="error">截止前排不下 ${dur(sum(v.pending))} · ${v.pending.slice(0,3).map(b=>esc(title(job(v,b.id)))).join('、')}。保存后可在「查看缺口」处理。</p>`
 return moved
}
function form(t,html,apply,msg,compute,d=day,init){
 openBox(t,html+'<div class="preview" id="preview"></div><p class="error" role="alert"></p><div class="actions">'+button('close','取消')+button('submit',apply,'','primary')+'</div>')
 let submit=modal.querySelector('[data-a="submit"]'),candidate
 function update(){
  try{
   candidate=compute(clone(state))
   $('#preview').innerHTML=preview(candidate,d)
   $('.error[role=alert]').textContent='';submit.disabled=false
  }catch(e){submit.disabled=true;$('#preview').innerHTML='请检查输入';$('.error[role=alert]').textContent=e.message}
 }
 if(init)init(update)
 modal.querySelector('.body').addEventListener('input',update)
 submit.onclick=()=>{update();if(!submit.disabled)commit(candidate,msg)}
 update()
}
function adjust(){
 let r=rule(state,day)
 form('调整计划 · '+md(day),fieldline(field('开始学习','start',clock(r.start),'time'),field('计划结束','end',clock(r.end),'time'))+
 select('时间不够时','style',[['carry','按时收工，未学内容分到后面几天'],['extend','优先延长当天，最晚学到 23:50']],r.style)+hint(state.meta.courses?'当天以所选学习时段为准，覆盖默认每日学时。考试和已完成时段会保留。':'锁定考试和已完成时段，优先保留每日练习。补课最晚排到 23:20。'),'应用调整','时间表与后续进度已更新',v=>{
 let start=mins(value('start')),end=mins(value('end')),style=value('style')
 validTime(start);validTime(end);ensure(start<end&&end<=1430,'结束时间须晚于开始时间，且不晚于 23:50。')
 v.rules[day]={start,end,style}
 return schedule(v,day)
 })
}
function record(index){
 let source=state.plan[index]||forDay(state,day).find(b=>!b.done)
 let optionsFor=s=>state.jobs.filter(j=>j.s===s&&(!j.daily||j.d===day)).map(j=>[j, j.m-sum(state.plan.filter(b=>b.id===j.id&&(b.done||b.d<day)))]).filter(x=>x[1]>0).sort((a,b)=>a[0].d-b[0].d)
 let picked=source?job(state,source.id).s:'x'
 let html=fieldline(select('实际学了哪一科','subj',subjects,picked),field('学习开始时间','time',clock(source?.t??rule(state,day).start),'time'))+
 select('抵扣对应待办','task',[],'')+`<div id="custom">${field('实际内容','name','','text','maxlength="70" placeholder="如：复习矩阵运算"')}</div>`+minutes('实际学习分钟数',source?.m??60)+'<label id="finishBox"><input type="checkbox" id="finish">已学完这项任务，取消剩余时长</label>'+hint('选已有任务会扣除相应时长，超出部分记作加练。选计划外学习，原待办会自动让出这一时段。')
 form('记录学习 · '+md(day),html,'保存并重排','已记录学习，剩余任务已重排',v=>{
 let s=value('subj'),id=value('task'),t=mins(value('time')),m=amount()
 validTime(t);validMinutes(m)
 ensure(t+m<=1440,'结束时间不能跨天。')
 ensure(![...fixed(v,day),...forDay(v,day).filter(b=>b.done)].some(b=>clash(b,{t,m})),'与考试、考后休息或已完成记录重叠，请修改时段。')
 let j=job(v,id),extra=0
 if(!j){let n=value('name').trim();ensure(n,'请填写实际学习的内容。');j={id:'u'+Date.now(),s,n,d:day,rank:day*10+7,m,recordOnly:true};v.jobs.push(j)}
 else{let used=sum(v.plan.filter(b=>b.id===j.id&&(b.done||b.d<day)));extra=$('#finish').checked&&!j.daily?used+m-j.m:Math.max(0,used+m-j.m);j.m+=extra}
 v.plan.push({id:j.id,t,d:day,m,done:true,logged:true,extra})
 return schedule(v,day)
 },day,()=>{
 const custom=()=>{$('#custom').hidden=!!value('task');$('#finishBox').hidden=!value('task')||!!job(state,value('task'))?.daily;$('#finish').checked=false}
 function refresh(){
 let list=optionsFor(value('subj'))
 $('#task').innerHTML=options([...list.map(([j,m])=>[j.id,short(j.d)+' · '+j.n.replace('（视精力而定）','')+'（剩 '+m+' 分钟）']),['','计划外学习，另记一项']],source?.id??list[0]?.[0].id)
 custom()
 }
 $('#subj').oninput=refresh;$('#task').oninput=custom;refresh()
 })
}
function edit(index){
 let b=state.plan[index],j=b&&job(state,b.id),isAdd=!j
 if(b?.done){
 openBox('学习记录',`<b>${esc(title(j))}</b><p>${md(day)}　${clock(b.t)} – ${clock(b.t+b.m)} · ${dur(b.m)}</p>${button('tick:'+index,b.logged?'撤销记录并重排':'标为未完成')}`);return
 }
 let left=j?j.m-sum(state.plan.filter(z=>z.id===j.id&&(z.done||z.d<day))):60
 let html=(j?fieldline(button('record:'+index,'改记实际学习','pen'),!j.daily&&day<limitDay?button('later:'+index,'推到明天','right'):''):'')+
 (j?hint('科目 · '+sub[j.s][0]+'　'+(j.daily?'每日保留至少 60 分钟。':'修改会同步更新未完成部分。')):select('科目','subj',subjects,subjects[0][0]))+
 field('学习内容','name',j?.n||'','text','maxlength="70"')+
 fieldline(minutes('剩余分钟数',left),j?.daily?'':select('安排日期','date',dates.slice(day),day))+
 (j?.daily?'':select('学习顺序','priority',[['keep',j?'沿用原顺序':'排在当日常规任务后'],['first','优先安排'],['last','当日最后安排']], 'keep'))+
 (j&&!j.daily?button('remove:'+index,'移除未学部分','','link'):'')
 form(j?'编辑任务':'添加任务',html,'保存任务','任务和后续安排已更新',v=>{
 let n=value('name').trim(),m=amount(),d=j?.daily?day:+value('date'),s=j?.s||value('subj')
 ensure(n,'请填写学习内容。');validMinutes(m)
 ensure(d<=(v.exams.find(e=>e.s===s)?.d??limitDay),'该科目当天已过考试日期。')
 let target=j?job(v,j.id):{id:'u'+Date.now(),s,rank:d*10+5}
 if(isAdd)v.jobs.push(target)
 if(j?.daily)ensure(m+j.m-left>=60,'每日练习至少保留 60 分钟。')
 else{
 let pref=value('priority')
 if(pref!=='keep')target.rank=d*10+(pref==='first'?-0.8:7)
 if(isAdd||d!==day||pref!=='keep')target.d=d
 }
 Object.assign(target,{n,m:m+(j?j.m-left:0)})
 return schedule(v,day)
 })
}
function exam(s){
 let e=state.exams.find(z=>z.s===s)
 let extra=[e.location?'地点：'+esc(e.location):'',e.mode?'形式：'+esc(e.mode):'',e.note?'备注：'+esc(e.note):''].filter(Boolean)
 form(sub[s][0]+' · '+md(e.d),fieldline(field('考试开始','time',e.t==null?'':clock(e.t),'time'),minutes('预计分钟数',e.m))+(extra.length?`<div class="preview">${extra.join(' · ')}</div>`:'')+hint('考试日期固定，时长可按准考证调整。'+(state.meta.courses?'不确定时可以留空，保留整个考试日。':'')),'保存时间','已更新考试时段',v=>{
 let z=v.exams.find(x=>x.s===s),t=mins(value('time')),m=amount()
 if((v.meta.courses||['i','h'].includes(s))&&!value('time'))t=null;else validTime(t)
 validMinutes(m);z.t=t;z.m=m
 if(v.meta.courses){let c=v.meta.courses.find(c=>c.s===s);c.time=t==null?'':clock(t);c.duration=m}
 ensure(examTime(z)+m<=1440,'考试不能跨天。')
 ensure(![...fixed(v,e.d).filter(b=>b.exam&&b.s!==s),...forDay(v,e.d).filter(b=>b.done)].some(b=>clash({t:examTime(z),m},b)),'与其他考试或已完成学习重叠。')
 return schedule(v,e.d)
 },e.d)
}
function catchup(){
 let unfinished=state.plan.filter(b=>b.d<day&&!b.done&&!job(state,b.id).daily)
 if(!unfinished.length){openBox('之前的练习',hint('每日固定练习独立计算，过去的练习请回到原日期补记。')+button('dates','选择日期'));return}
 let html=hint('以下时段将移到 '+md(day)+' 起的空位。已过考试的内容不会挤占后续时间。')+hint('共 '+unfinished.length+' 段 · '+dur(sum(unfinished)))
 form('顺延之前的未完成任务',html,'从当天开始重排','未完成任务已顺延',v=>{
 v.plan=v.plan.filter(b=>b.done||b.d>=day||job(v,b.id).daily)
 return schedule(v,day)
 })
}
function ask(t,msg,cb){
 openBox(t,hint(msg)+fieldline(button('close','取消'),button('confirm','确认','','primary')))
 modal.querySelector('[data-a="confirm"]').onclick=cb
}
function verify(v){
 const meta=v?.meta
 ensure(v?.version===1&&meta&&dateOK(meta.origin)&&Number.isInteger(meta.last)&&meta.last>=0&&meta.last<=180&&Array.isArray(v.exams)&&v.exams.length&&v.jobs.length<=800&&v.rules&&Array.isArray(v.pending)&&v.plan.length<=1800,'格式错误')
 const catalog=meta.catalog
 const clean=x=>typeof x==='string'&&!/[<>&]/.test(x)
 ensure(Object.entries(catalog).every(([s,a])=>/^[a-z][0-9]{0,2}$/.test(s)&&Array.isArray(a)&&a.every(clean)&&/^#[a-f0-9]{6}$/i.test(a[2])&&/^#[a-f0-9]{6}$/i.test(a[3])),'科目异常')
 ensure(meta.checks.every(([d,n,ids])=>Number.isInteger(d)&&clean(n)&&Array.isArray(ids))&&meta.stages.every(a=>clean(a[1])&&clean(a[2]))&&(meta.courses?meta.courses.every(c=>masteryLevels.includes(c.mastery)&&Number.isInteger(c.total)&&Number.isInteger(c.learned))&&Number.isFinite(meta.hours):meta.notes.every(clean)),'计划信息异常')
 const valid=(x,n=1440)=>Number.isInteger(x)&&x>=0&&x<=n
 for(let e of v.exams)ensure(Object.hasOwn(catalog,e.s)&&valid(e.d,meta.last)&&(e.t===null||valid(e.t))&&valid(e.m)&&e.m>0&&(!e.location||clean(e.location))&&(!e.mode||clean(e.mode))&&(!e.note||clean(e.note)),'考试异常')
 for(let j of v.jobs)ensure(typeof j.n==='string'&&typeof j.id==='string'&&Object.hasOwn(catalog,j.s)&&valid(j.d,meta.last)&&valid(j.m,100000)&&Number.isFinite(j.rank),'任务异常')
 for(let b of [...v.pending,...v.plan])ensure(job(v,b.id)&&valid(b.d,meta.last)&&valid(b.m,100000)&&b.m>0,'时间异常')
 for(let b of v.plan)ensure(valid(b.t)&&b.t+b.m<=1440&&b.d<=meta.last,'时间异常')
 for(let r of Object.values(v.rules))ensure(valid(r.start)&&valid(r.end)&&r.end>r.start,'设置异常')
 for(let j of v.jobs)ensure(sum([...v.plan,...v.pending].filter(b=>b.id===j.id))===j.m,'时长异常')
}

function action(s){
 if(!account)return
 if(building&&s==='home')return
 if(s==='share')return share()
 if(s==='copy'){navigator.clipboard.writeText(location.origin).then(()=>{$('[data-a="copy"]').textContent='网址已复制'}).catch(()=>$('#address').select());return}
 if(s==='logout')return logout()
 if(s==='sync'){if(conflict)chooseVersion();else if(dirty)flush();else settings();return}
 if(s==='useLocal'||s==='useRemote')return resolveConflict(s==='useLocal')
 if(s==='newPlan')return wizard()
 if(s==='settings')return settings()
 if(s==='close')return modal.close()
 if(s==='import')return $('#file').click()
 if(!state)return
 let [a,k]=s.split(':'),n=Number(k),v=clone(state),b=v.plan[n],j=b&&job(v,b.id)
 if(['home','day','nav'].includes(a)){
 if(a==='home')day=Math.max(0,Math.min(last,today()))
 if(a==='day'&&days.includes(n))day=n
 view=a==='nav'?n:0
 modal.close();render();window.scrollTo(0,0);return
 }
 switch(a){
 case 'adjust':adjust();break
 case 'record':record(n);break
 case 'catch':catchup();break
 case 'add':case 'edit':edit(n);break
 case 'tick':{
 let rescheduledAt=''
 if(b.logged){
 v.plan.splice(n,1)
 if(j.id.startsWith('u')&&j.m===b.m&&j.recordOnly)v.jobs.splice(v.jobs.indexOf(j),1)
 else if(b.extra)j.m-=b.extra
 schedule(v,day)
 }else{
 b.done=!b.done
 if(b.done&&day===today()){
  const now=new Date()
  const nowMin=now.getHours()*60+now.getMinutes()
  const nowSlot=Math.min(1430,Math.ceil(nowMin/5)*5)
  const restToday=v.plan.filter(x=>x.d===day&&!x.done)
  const behind=restToday.some(x=>x.t<nowSlot-5)
  if(nowSlot>b.t+b.m+10&&behind){
   const r=rule(v,day)
   const stop=r.style==='extend'?1430:r.end
   if(nowSlot+15<=stop){
    v.rules[day]={...r,start:Math.max(r.start,nowSlot),keepBudget:v.rules[day]?!!v.rules[day].keepBudget:true}
    schedule(v,day)
    rescheduledAt=clock(nowSlot)
   }else if(day<v.meta.last){
    v.plan=v.plan.filter(x=>x.d!==day||x.done)
    schedule(v,day+1)
    rescheduledAt='明天'
   }
  }
 }
 }
 commit(v,b.logged?'记录已撤销':b.done?(rescheduledAt?`已完成 · ${dur(b.m)}，剩余任务已按 ${rescheduledAt} 自动重排`:'已完成 · '+dur(b.m)):'已标为未完成');break}
 case 'later':
 j.d=day+1
 if(v.exams.some(e=>e.s===j.s&&e.d<=day)){openBox('无法顺延',hint('这门课已到考试日。请缩短任务，或在当天调整开始时间。'));break}
 commit(schedule(v,day),'已顺延至明天，后续任务已重排');break
 case 'remove':
 ask('移除未学部分','将从计划中移除「'+esc(title(j))+'」还没学的部分，保留之前的学习记录。',()=>{
 j.m=sum(v.plan.filter(z=>z.id===j.id&&(z.done||z.d<day)))
 if(!j.m)v.jobs.splice(v.jobs.indexOf(j),1)
 commit(schedule(v,day),'已移除并更新后续安排')
 });break
 case 'dates':openBox('选择日期',hint(period()+' · 显示未完成学时')+calendar()+button('home','回到今天'));break
 case 'exam':exam(k);break
 case 'routine':
 if(state.meta.courses){openBox('每日作息',hint('默认从 09:00 开始，计划学习 '+state.meta.hours+' 小时，留出午饭、晚饭与课间休息。可用当天的调整计划改变时段。'));break}
 openBox('每日作息',hint('默认学习时段如下。调整开始和结束时间后，以日程为准。')+`<div class="preview">${[['09:30 – 10:00','起床、早餐'],['10:00 – 12:30','第一学习时段'],['12:30 – 13:45','午饭、休息'],['13:45 – 16:15','第二学习时段'],['16:15 – 16:45','休息'],['16:45 – 18:15','第三学习时段'],['18:15 – 19:30','晚饭、休息'],['19:30 – 21:00','第四学习时段'],['21:00 – 21:20','休息'],['21:20 – 22:20','固定练习'],['22:20 以后','自由时间、复盘'],['00:30 之前','睡觉']].map(x=>'<div><span>'+x[0]+'</span>'+x[1]+'</div>').join('')}</div>`+hint('13:00 考试时，午饭调整到 12:00。'));break
 case 'subject':
 openBox(sub[k][4]||sub[k][0],hint('点击对应时段查看当天安排。')+state.plan.filter(z=>job(state,z.id).s===k).map(z=>button('day:'+z.d,`<div class="desc"><strong>${esc(job(state,z.id).n)}</strong><span class="muted">${md(z.d)} · ${clock(z.t)} – ${clock(z.t+z.m)}</span></div>${badge(z.done?'已完成':'待学习')}`,'','row')).join(''));break
 case 'pending':
 openBox('截止前排不下的任务',hint('可回到对应日期调整作息，或点击下方任务改到更早的日期。每日固定练习仅安排在当天。')+state.pending.map((z,i)=>button('resolve:'+i,`<div class="desc">${esc(title(job(state,z.id)))}<span class="muted">截止 ${md(z.d)} · 缺 ${dur(z.m)}</span></div>${icon('right')}`,'','row')).join(''));break
 case 'resolve':{
 let z=v.pending[n],target=job(v,z.id)
 if(target.daily){action('day:'+target.d);adjust();break}
 openBox('提前安排',hint(esc(title(target))+' · 将该任务未完成部分优先排入所选日期。')+select('安排到','resolveDate',dates.slice(0,Math.min(z.d+1,dates.length)),Math.max(0,Math.min(target.d,z.d)-1))+button('resolveSave','重新安排','','primary'))
 modal.querySelector('[data-a="resolveSave"]').onclick=()=>{
 let d=+value('resolveDate'),old=target.d;target.d=d;target.rank=d*10-1
 schedule(v,Math.min(old,d));commit(v,v.pending.some(x=>x.id===target.id)?'仍有缺口，请再调整作息':'已提前安排')
 };break}
 case 'settings':settings();break
 case 'breaks':showBreaks=!showBreaks;render();break
 case 'undo':undo();break
 case 'export':{
 let link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob([JSON.stringify(state)],{type:'application/json'}))
 link.download='拾光计划-'+new Date().toISOString().slice(0,10)+'.json';link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),2000);break}
 case 'import':$('#file').click();break
 case 'reset':ask('恢复最初计划','这将清除当前的学习记录和调整，恢复创建时的安排。',()=>commit(restorePlan(),'已恢复原始安排'));break
 case 'close':modal.close();break
 }
}
document.addEventListener('click',e=>{
 let x=e.target.closest('[data-a]')
 if(x&&!x.disabled)action(x.dataset.a)
 else if(e.target===modal){let r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close()}
})
setInterval(()=>{
 if(!account||modal.open||building||!state)return
 if(today()!==real){if(day===real&&days.includes(today()))day=today();real=today()}
 if(view===0)render()
},60000)
