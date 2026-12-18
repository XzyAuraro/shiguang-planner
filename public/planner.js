const masteryLevels=['薄弱','一般','熟练']
const examModes=['','闭卷','开卷','半开卷','机考','口试']
const colors=[['book','#516ab5','#ecf0fc'],['flask','#23775e','#e3f5ed'],['pen','#a16124','#fff1db'],['graph','#855795','#f6ebf8'],['code','#357493','#e6f3fa'],['box','#447758','#e5f2e6']]
const dateOK=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s

function normalizePrefs(raw={}){
 const p=raw&&typeof raw==='object'?raw:{}
 const mix=['interleave','focused','urgent'].includes(p.mixMode)?p.mixMode:'interleave'
 const prac=['review_then_practice','interleaved_practice','practice_heavy'].includes(p.practiceStyle)?p.practiceStyle:'review_then_practice'
 const sm=Number.isInteger(Number(p.sessionMinutes))?Math.max(30,Math.min(180,Number(p.sessionMinutes))):60
 const parseM=(v,fb)=>{
  if(Number.isInteger(v)&&v>=360&&v<=1430)return v
  if(typeof v==='string'&&/^([01]?\d|2[0-3]):[0-5]\d$/.test(v)){const t=mins(v);if(t>=360&&t<=1430)return t}
  return fb
 }
 const dailyStart=parseM(p.dailyStart,540)
 const dailyEnd=Math.max(dailyStart+120,parseM(p.dailyEnd,1340))
 const prioritySubjects=Array.isArray(p.prioritySubjects)?p.prioritySubjects.map(x=>String(x||'').replace(/[<>&]/g,'').trim()).filter(Boolean).slice(0,12):[]
 return {mixMode:mix,practiceStyle:prac,sessionMinutes:sm,dailyStart,dailyEnd,prioritySubjects}
}

function prefsSummaryText(raw){
 const p=normalizePrefs(raw)
 const mixLabel={interleave:'多科交叉',focused:'按科目集中',urgent:'考期冲刺'}[p.mixMode]
 const pracLabel={review_then_practice:'先复习再刷题',interleaved_practice:'边复习边刷题',practice_heavy:'以刷题为主'}[p.practiceStyle]
 const parts=[mixLabel,pracLabel]
 if(p.dailyStart!==540||p.dailyEnd!==1340)parts.push(`${clock(p.dailyStart)}–${clock(p.dailyEnd)}`)
 if(p.prioritySubjects.length)parts.push('优先 '+p.prioritySubjects.slice(0,2).join('、'))
 return parts.join(' · ')
}

function buildCourseJobs(s,name,d,total,learned,strength,prefs,priorityRank){
 const isHeavy=prefs.practiceStyle==='practice_heavy'
 const isInterleavedPrac=prefs.practiceStyle==='interleaved_practice'
 const chMin=Math.max(30,Math.round(([90,60,45][strength]*(isHeavy?0.75:1))/5)*5)
 const reviewItems=[]
 const practiceItems=[]
 const remChapters=Math.max(0,+total-+learned)
 const step=strength===0?2:3

 let countSincePrac=0
 for(let k=+learned+1;k<=+total;k++){
  reviewItems.push({n:'第 '+k+' 章',chapter:k,m:chMin})
  countSincePrac++
  if(isInterleavedPrac&&countSincePrac>=step&&k<+total){
   reviewItems.push({n:'阶段刷题与巩固（至第 '+k+' 章）',m:strength===0?50:40})
   countSincePrac=0
  }
 }
 if(+learned>0)reviewItems.push({n:'已学章节回顾与自测',m:[60,40,20][strength]})

 if(strength===0)practiceItems.push({n:'薄弱知识点专项训练',m:isHeavy?75:60})
 practiceItems.push({n:'历年题与错题订正',m:isHeavy?[120,100,65][strength]:[90,75,45][strength]})
 if(isHeavy)practiceItems.push({n:'真题模拟与错题复盘',m:[75,60,40][strength]})
 practiceItems.push({n:'考前重点回顾',m:[45,30,20][strength]})

 const allItems=[...reviewItems,...practiceItems]
 const maxDay=Math.max(0,d-1)
 const out=[]
 allItems.forEach((x,k)=>{
  let target
  if(allItems.length===1)target=0
  else if(prefs.practiceStyle==='review_then_practice'&&reviewItems.length&&practiceItems.length&&maxDay>=3){
   const split=Math.max(1,Math.floor(maxDay*0.7))
   if(k<reviewItems.length){
    target=reviewItems.length===1?0:Math.floor(k*split/Math.max(1,reviewItems.length-1))
   }else{
    const pk=k-reviewItems.length
    const pSpan=Math.max(0,maxDay-split)
    target=split+(practiceItems.length===1?pSpan:Math.floor(pk*pSpan/Math.max(1,practiceItems.length-1)))
   }
  }else{
   target=Math.floor(k*maxDay/(allItems.length-1))
  }
  const priBoost=priorityRank>=0?(priorityRank-20)*0.01:0
  out.push({...x,id:s+'-'+k,s,d:target,rank:target*10+strength+priBoost+k/1000,order:k})
 })
 return out
}

function generate(begin,hours,courses,rawPrefs){
 ensure(dateOK(begin),'请选择复习开始日期。')
 ensure(hours>=0.5&&hours<=10&&Number.isInteger(hours*2),'每日学时可填 0.5 到 10 小时，以半小时为单位。')
 ensure(courses.length&&courses.length<=24,'请填写 1 至 24 门科目。')
 const prefs=normalizePrefs(rawPrefs)
 const catalog={},jobs=[],exams=[],checks=[],names=new Set()
 let last=0
 courses=courses.map((item,i)=>{
  let {name,exam,time,total,learned,mastery}=item
  name=name.trim()
  const line='第 '+(i+1)+' 门课',s='k'+i,d=distance(exam,begin)
  ensure(name&&name.length<=40&&!/[<>&]/.test(name),line+'请填写有效的科目名称。')
  ensure(!names.has(name),name+' 重复，请合并或区分科目名称。')
  names.add(name)
  ensure(dateOK(exam)&&d>=0&&d<=180,name+' 考试日期应在开始日及之后的 180 天内。')
  ensure(total!==''&&Number.isInteger(+total)&&+total>=1&&+total<=150,name+' 总章节数应为 1–150。')
  ensure(learned!==''&&Number.isInteger(+learned)&&+learned>=0&&+learned<=+total,name+' 已学章节数需在 0 和总章节数之间。')
  const strength=masteryLevels.indexOf(mastery)
  ensure(strength!==-1,name+' 的掌握程度请选择薄弱、一般或熟练。')
  ensure(!time||/^([01]?\d|2[0-3]):[0-5]\d$/.test(time),name+' 请按 HH:MM 填写考试时间。')
  const cleanMeta=x=>typeof x==='string'?x.replace(/[<>&]/g,'').trim().slice(0,40):''
  const rawDur=Number(item.duration),baseDur=Number.isInteger(rawDur)&&rawDur>=15&&rawDur<=480?rawDur:120
  const t=time?mins(time):null,m=t==null?baseDur:Math.min(baseDur,1440-t)
  ensure(t===null||!exams.some(e=>e.d===d&&e.t!==null&&t<e.t+e.m&&e.t<t+m),name+' 和另一场考试重叠，请检查时间（默认每场 2 小时）。')
  const location=cleanMeta(item.location),mode=cleanMeta(item.mode),note=cleanMeta(item.note)
  const examEntry={s,d,t,m}
  if(location)examEntry.location=location
  if(mode)examEntry.mode=mode
  if(note)examEntry.note=note
  exams.push(examEntry)
  last=Math.max(last,d)
  catalog[s]=[name,...colors[i%colors.length]]
  const priIdx=prefs.prioritySubjects.findIndex(ps=>name.includes(ps)||ps.includes(name))
  const courseJobs=buildCourseJobs(s,name,d,+total,+learned,strength,prefs,priIdx)
  jobs.push(...courseJobs)
  checks.push([Math.max(0,d-1),name+' · 考前准备',[courseJobs.at(-1).id]])
  const saved={s,name,exam,time:time||'',total:+total,learned:+learned,mastery}
  if(baseDur!==120)saved.duration=baseDur
  if(location)saved.location=location
  if(mode)saved.mode=mode
  if(note)saved.note=note
  return saved
 })
 ensure(jobs.length<=650,'未完成章节过多，请分阶段制定计划。')
 catalog.x=['其他','star','#5d7373','#edf2f2'];catalog.r=['休息','coffee','#747b76','#f4f5f3']
 exams.sort((a,b)=>a.d-b.d||(a.t??1440)-(b.t??1440))
 checks.sort((a,b)=>a[0]-b[0])
 const stageHint=rawPrefs?`当前复习风格：${prefsSummaryText(prefs)}。可在右下角找小精灵随时调整。`:'先完成未学章节，再结合历年题查漏补缺。'
 const meta={origin:begin,last,hours,courses,catalog,checks,stages:[[last,'我的复习计划',stageHint]],examNote:'每场考试默认预留 2 小时，点击可修改。未填时间时保留整个考试日。'}
 if(rawPrefs)meta.prefs=prefs
 const v={version:1,meta,jobs,exams,plan:[],pending:[],rules:{}}
 const budget=range(last+1).map(d=>Math.min(hours*60,studySlots(v,d,prefs.dailyStart,prefs.dailyEnd).reduce((n,[a,b])=>n+b-a,0)))
 for(let j of [...jobs].sort((a,b)=>b.d-a.d||b.rank-a.rank)){
  let remaining=j.m
  for(let k=j.d;k>=0&&remaining>0;k--){
   const take=Math.min(budget[k],remaining)
   remaining-=take;budget[k]-=take;j.d=k
  }
 }
 return schedule(v)
}

function studySlots(v,d,start,end){
 const exams=v.exams.filter(x=>x.d===d)
 if(exams.some(x=>x.t==null))return []
 return windows(start,end,[...exams.map(x=>({t:Math.max(0,x.t-30),m:x.m+60})),...breaks(v,d),...v.plan.filter(b=>b.done&&b.d===d)])
}

function customSchedule(v,from){
 const retained=v.plan.filter(b=>b.done||b.d<from)
 v.plan=retained
 const prefs=normalizePrefs(v.meta.prefs)
 const hasCustomPrefs=!!v.meta.prefs
 const ex=Object.fromEntries(v.exams.map(e=>[e.s,e]))
 const due=j=>ex[j.s]?.d??v.meta.last
 const priMap={}
 if(prefs.prioritySubjects.length){
  for(const c of v.meta.courses||[]){
   const idx=prefs.prioritySubjects.findIndex(ps=>c.name.includes(ps)||ps.includes(c.name))
   if(idx>=0)priMap[c.s]=idx
  }
 }
 const priRank=s=>Object.hasOwn(priMap,s)?priMap[s]:99
 const queue=v.jobs.map(j=>({...j,left:j.m-sum(retained.filter(b=>b.id===j.id))})).filter(j=>j.left>0)

 for(let d=from;d<=v.meta.last;d++){
  const r=rule(v,d)
  const pool=hasCustomPrefs&&prefs.mixMode==='focused'
   ?queue.filter(j=>j.left&&due(j)>=d&&(j.n!=='考前重点回顾'||d>=due(j)-2))
   :queue.filter(j=>j.left&&j.d<=d&&due(j)>=d)
  const tasks=pool.length?pool:queue.filter(j=>j.left&&due(j)>=d)

  if(hasCustomPrefs&&prefs.mixMode==='focused'){
   tasks.sort((a,b)=>priRank(a.s)-priRank(b.s)||due(a)-due(b)||a.order-b.order||a.rank-b.rank)
  }else if(hasCustomPrefs&&prefs.mixMode==='urgent'){
   tasks.sort((a,b)=>due(a)-due(b)||priRank(a.s)-priRank(b.s)||a.d-b.d||a.rank-b.rank)
  }else{
   tasks.sort((a,b)=>priRank(a.s)-priRank(b.s)||due(a)-due(b)||a.d-b.d||a.rank-b.rank)
  }

  const base=Math.max(0,v.meta.hours*60-sum(retained.filter(b=>b.d===d)))
  let capacity=v.rules[d]&&!v.rules[d].keepBudget?Infinity:base
  const stop=r.style==='extend'?1430:r.end
  let lastSubj=null
  let focusSubj=null

  for(let [start,end] of studySlots(v,d,r.start,stop)){
   while(start<end&&capacity>0){
    const eligible=tasks.filter(j=>j.left&&(!ex[j.s]||due(j)>d||(ex[j.s].t!=null&&start<ex[j.s].t-30)))
    if(!eligible.length)break
    let j=eligible[0]
    let sliceCap=Infinity

    if(hasCustomPrefs&&prefs.mixMode==='interleave'){
     const urgent=eligible.find(x=>due(x)<=d+1)
     if(urgent){
      j=urgent
     }else{
      const alt=lastSubj?eligible.find(x=>x.s!==lastSubj):null
      j=alt||eligible[0]
      const hasOtherSubjs=new Set(eligible.map(x=>x.s)).size>1
      if(hasOtherSubjs)sliceCap=prefs.sessionMinutes||60
     }
    }else if(hasCustomPrefs&&prefs.mixMode==='focused'){
     if(focusSubj){
      const same=eligible.find(x=>x.s===focusSubj)
      if(same)j=same
      else focusSubj=eligible[0].s
     }else focusSubj=eligible[0].s
    }

    const m=Math.min(j.left,capacity,end-start,sliceCap)
    v.plan.push({id:j.id,d,t:start,m})
    j.left-=m;start+=m;capacity-=m;lastSubj=j.s
   }
  }
 }
 v.pending=queue.filter(j=>j.left>0).map(j=>({id:j.id,m:j.left,d:due(j)}))
 v.plan.sort((a,b)=>a.d-b.d||a.t-b.t)
 return v
}

// Apply structured AI Sprite preference/schedule changes while strictly preserving completed progress!
function applyAiPlanChanges(changes={}){
 const summary=[]
 const cPrefs=changes.prefs&&typeof changes.prefs==='object'?changes.prefs:{}

 if(building){
  wizardPrefs=normalizePrefs({...wizardPrefs,...cPrefs})
  if(Number.isFinite(Number(changes.hours))&&changes.hours>=0.5&&changes.hours<=10){
   const hrInput=$('#hours')
   if(hrInput)hrInput.value=String(changes.hours)
   summary.push(`每日学习 ${changes.hours} 小时`)
  }
  if(changes.subjectMastery&&typeof changes.subjectMastery==='object'){
   for(const [k,val] of Object.entries(changes.subjectMastery)){
    if(!masteryLevels.includes(val))continue
    const target=wizardCourses.find(c=>c.name===k||c.name.includes(k)||k.includes(c.name))
    if(target){target.mastery=val;summary.push(`「${target.name}」改为${val}`)}
   }
  }
  if(Object.keys(cPrefs).length)summary.push(prefsSummaryText(wizardPrefs))
  if(window._refreshWizardUi)window._refreshWizardUi()
  return {applied:summary.length>0,summary}
 }

 if(!state)return {applied:false,summary:[]}
 const v=clone(state)
 const curDay=Math.min(v.meta.last,Math.max(0,today()))

 if(v.meta.courses){
  const mergedPrefs=normalizePrefs({...(v.meta.prefs||{}),...cPrefs})
  const prevPrefs=v.meta.prefs?normalizePrefs(v.meta.prefs):null
  const rebuildNeeded=
   (cPrefs.practiceStyle&&cPrefs.practiceStyle!==prevPrefs?.practiceStyle)||
   (changes.subjectMastery&&Object.keys(changes.subjectMastery).length>0)||
   (cPrefs.prioritySubjects&&cPrefs.prioritySubjects.length>0)

  v.meta.prefs=mergedPrefs
  v.meta.stages=[[v.meta.last,'我的复习计划',`当前复习风格：${prefsSummaryText(mergedPrefs)}。可在右下角找小精灵随时调整。`]]
  if(Object.keys(cPrefs).length)summary.push(prefsSummaryText(mergedPrefs))

  if(Number.isFinite(Number(changes.hours))&&changes.hours>=0.5&&changes.hours<=10&&Number.isInteger(changes.hours*2)){
   v.meta.hours=Number(changes.hours)
   summary.push(`每日学时 ${v.meta.hours} 小时`)
  }

  if(changes.subjectMastery&&typeof changes.subjectMastery==='object'){
   for(const [k,val] of Object.entries(changes.subjectMastery)){
    if(!masteryLevels.includes(val))continue
    const course=v.meta.courses.find(c=>c.name===k||c.name.includes(k)||k.includes(c.name))
    if(course){course.mastery=val;summary.push(`「${course.name}」设为${val}`)}
   }
  }

  if(rebuildNeeded){
   // Preserve ALL completed study blocks and rebuild only uncompleted jobs with new style/mastery!
   const doneBlocks=v.plan.filter(b=>b.done)
   const doneByJob=new Map()
   for(const b of doneBlocks)doneByJob.set(b.id,(doneByJob.get(b.id)||0)+b.m)
   const oldJobsById=Object.fromEntries(v.jobs.map(j=>[j.id,j]))

   // Keep frozen records for jobs that already have done time, and identify which chapters are already finished.
   const preservedJobs=[]
   const doneChaptersBySubj={}
   for(const [jid,dm] of doneByJob.entries()){
    const oj=oldJobsById[jid]
    if(!oj)continue
    preservedJobs.push({...oj,m:dm})
    if(oj.chapter){
     if(!doneChaptersBySubj[oj.s])doneChaptersBySubj[oj.s]=new Set()
     if(dm>=oj.m)doneChaptersBySubj[oj.s].add(oj.chapter)
    }
   }

   const newJobs=[...preservedJobs]
   const newChecks=[]
   const exBySubj=Object.fromEntries(v.exams.map(e=>[e.s,e]))

   for(const c of v.meta.courses){
    const d=exBySubj[c.s]?.d??v.meta.last
    const strength=Math.max(0,masteryLevels.indexOf(c.mastery))
    const priIdx=mergedPrefs.prioritySubjects.findIndex(ps=>c.name.includes(ps)||ps.includes(c.name))
    const doneCh=doneChaptersBySubj[c.s]||new Set()
    const fresh=buildCourseJobs(c.s,c.name,d,c.total,c.learned,strength,mergedPrefs,priIdx)
     .filter(j=>!(j.chapter&&doneCh.has(j.chapter)))
     .map((j,idx)=>({...j,id:`${c.s}-r${Date.now().toString(36).slice(-3)}-${idx}`,d:Math.max(curDay,j.d)}))
    newJobs.push(...fresh)
    const lastId=(fresh.at(-1)||preservedJobs.find(x=>x.s===c.s))?.id
    if(lastId)newChecks.push([Math.max(0,d-1),c.name+' · 考前准备',[lastId]])
   }

   v.jobs=newJobs
   v.checks=newChecks.sort((a,b)=>a[0]-b[0])
   v.meta.checks=v.checks
   v.plan=doneBlocks
  }
 }

 if(changes.todayRule&&typeof changes.todayRule==='object'){
  const baseR=rule(v,curDay)
  const st=typeof changes.todayRule.start==='string'&&/^([01]?\d|2[0-3]):[0-5]\d$/.test(changes.todayRule.start)?mins(changes.todayRule.start):baseR.start
  const en=typeof changes.todayRule.end==='string'&&/^([01]?\d|2[0-3]):[0-5]\d$/.test(changes.todayRule.end)?mins(changes.todayRule.end):baseR.end
  const style=changes.todayRule.style==='extend'?'extend':'carry'
  if(st<en&&en<=1430){
   v.rules[curDay]={start:st,end:en,style}
   summary.push(`今日作息 ${clock(st)}–${clock(en)}`)
  }
 }

 const res=schedule(v,curDay)
 verify(res)
 commit(res,'小精灵已更新复习计划')
 return {applied:true,summary}
}

if(typeof window!=='undefined'){
 window.applyAiPlanChanges=applyAiPlanChanges
 window.getPlannerAiContext=()=>({
  building,
  today:isoNow(),
  hours:building?Number($('#hours')?.value||4):(state?.meta?.hours||4),
  prefs:building?wizardPrefs:normalizePrefs(state?.meta?.prefs),
  courses:building
   ?wizardCourses.filter(c=>c.name).map(c=>({name:c.name,exam:c.exam,time:c.time,total:Number(c.total)||0,learned:Number(c.learned)||0,mastery:c.mastery||'一般'}))
   :(state?.meta?.courses||[])
 })
}

let building=false,ocrAssetsPromise=null
let wizardCourses=[],wizardPrefs=normalizePrefs()
const headings=['科目','考试日期','考试时间','总章节数','已学章节数','掌握程度']

function loadOcrAssets(){
 if(ocrAssetsPromise)return ocrAssetsPromise
 ocrAssetsPromise=(async()=>{
  if(!document.querySelector('link[href="/ocr.css"]')){
   const link=document.createElement('link')
   link.rel='stylesheet';link.href='/ocr.css'
   document.head.appendChild(link)
  }
  const loadScript=src=>new Promise((resolve,reject)=>{
   if(document.querySelector(`script[src="${src}"]`)){resolve();return}
   const s=document.createElement('script')
   s.src=src;s.onload=resolve;s.onerror=()=>reject(Error('无法加载截图识别组件，请检查网络后重试。'))
   document.head.appendChild(s)
  })
  await loadScript('/exam-parser.js')
  await loadScript('/ocr-ui.js')
 })().catch(err=>{ocrAssetsPromise=null;throw err})
 return ocrAssetsPromise
}

function fmtShortDate(iso){
 if(!dateOK(iso))return '待设日期'
 const [,m,d]=iso.split('-')
 return Number(m)+'月'+Number(d)+'日'
}

function renderCourseCard(c,idx){
 const [ic,fg,bg]=colors[idx%colors.length]
 const hasChapters=c.total!==''&&Number.isInteger(+c.total)&&+c.total>=1
 const timeStr=c.time?(c.endTime?`${c.time}–${c.endTime}`:c.time):'时间待定'
 const metaLine=[fmtShortDate(c.exam),timeStr,c.location,c.note].filter(Boolean).join(' · ')
 const statusHtml=hasChapters
  ?`<span class="cPill ok">共 ${esc(c.total)} 章 · 已学 ${esc(c.learned||0)} 章</span><span class="cPill mastery-${masteryLevels.indexOf(c.mastery||'一般')}">${esc(c.mastery||'一般')}</span>`
  :`<span class="cPill todo">待填章节数 · 点击设置</span>`
 return `<div class="courseCard${c.imported?' imported':''}${hasChapters?'':' needs-fill'}" data-idx="${idx}">
  <button type="button" class="courseCardMain" data-a="editCourse:${idx}">
   <span class="tile" style="color:${fg};background:${bg}">${icon(ic,20)}</span>
   <div class="courseCardBody">
    <div class="courseCardTop"><strong>${esc(c.name||'未命名科目')}</strong>${c.mode?`<span class="cMode">${esc(c.mode)}</span>`:''}</div>
    <div class="courseCardMeta">${esc(metaLine)}</div>
    <div class="courseCardPills">${statusHtml}</div>
   </div>
   <span class="courseCardArrow">${icon('right',16)}</span>
  </button>
  ${ib('dropCourse:'+idx,'close','删除这门课')}
 </div>`
}

function parseTable(text){
 let lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/).filter(x=>x.trim())
 ensure(lines.length,'没有找到表格内容。')
 const split=row=>row.split(row.includes('\t')?'\t':/[,，]/).map(x=>x.trim().replace(/^"|"$/g,''))
 let head=split(lines[0]),index=headings.map(x=>head.indexOf(x))
 if(head.includes('科目')){
  lines.shift()
  ensure(index[1]>=0,'表头需要包含考试日期。')
 }else index=head.length===5?[0,1,-1,2,3,4]:[0,1,2,3,4,5]
 ensure(lines.length&&lines.length<=24,'请导入 1–24 门课，每门课一行。')
 return lines.map((line,i)=>{
  let cells=split(line),[name,exam,time,total,learned,mastery]=index.map(k=>cells[k]||'')
  const iso=exam.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/)
  ensure(iso&&name,'第 '+(i+1)+' 行请填写科目和完整考试日期，如 2027-01-10。')
  exam=iso[1]+'-'+pad(iso[2])+'-'+pad(iso[3])
  ensure(dateOK(exam),name+' 考试日期无效。')
  time=time.replace(/^(\d):/,'0$1:').replace(/^(\d\d:\d\d):00$/,'$1')
  ensure(!time||/^([01]\d|2[0-3]):[0-5]\d$/.test(time),name+' 时间请填 HH:MM 或留空。')
  ensure(!mastery||masteryLevels.includes(mastery),name+' 掌握程度请填薄弱、一般或熟练。')
  ensure((!total||/^\d+$/.test(total))&&(!learned||/^\d+$/.test(learned)),name+' 章节数请填整数。')
  return {name,exam,time,total,learned:learned||0,mastery:mastery||'一般'}
 })
}

function wizard(){
 building=true
 modal.close()
 $('nav').innerHTML=''
 statusBar()
 wizardCourses=state?.meta?.courses?clone(state.meta.courses).map(c=>({...c,imported:false})):[]
 wizardPrefs=normalizePrefs(state?.meta?.prefs)

 $('#main').innerHTML=`<section class="hero startHero">${scenery()}<div class="tag">${icon('flag',16)}个人复习计划</div>
 <h1>创建你的复习计划</h1><p>上传教务系统考试截图或添加科目，点进卡片设置章节与掌握程度。</p></section>
 <section class="card onboard">
 <div class="setupTitle"><h2>${icon('book',21)}考试与科目</h2><div class="actions">${button('example','下载模板','save','link') }${button('batch','导入表格','grid')}</div></div>
 <div class="ocrBanner" id="ocrQuickDrop">
  <div class="ocrBannerText">
   <span class="ocrBannerIcon">${icon('image',20)}</span>
   <div><strong>上传教务系统考试截图，自动识别科目与时间</strong><p class="hint">本地 OCR 识字 + AI 语义整理 · 支持多图连传、拖入或按 Ctrl + V 粘贴。</p></div>
  </div>
  ${button('screenshot','上传考试截图','image','primary ocrBannerBtn')}
 </div>
 <div id="ocrGuide" class="ocrGuide" hidden></div>
 <div class="courseListHead" id="courseListHead"></div>
 <div id="courseList" class="courseList"></div>
 <div class="newCourse">${button('moreCourse','手动添加科目','plus','link')}</div>
 <div class="availability">${field('开始复习','begin',state?.meta?.origin||isoNow(),'date')}${field('每天可学（小时）','hours',state?.meta?.hours||4,'number','min="0.5" max="10" step="0.5"')}
 <div class="prefSummaryBox">
  <div><small class="muted">复习排布风格</small><strong id="wizardPrefText">${esc(prefsSummaryText(wizardPrefs))}</strong></div>
  ${button('openSprite','找小精灵调整','star','btn prefSpriteBtn')}
 </div></div>
 <p class="error" id="setupErr" role="alert"></p>
 <div class="actions endSetup">${state?button('cancelBuild','返回原计划'):button('settings','账号与备份','settings','link')}${button('reviewPlan','预览计划','right','primary')}</div></section>`

 function fail(e){$('#setupErr').textContent=e.message}

 function renderCourseList(){
  const headEl=$('#courseListHead')
  const listEl=$('#courseList')
  const prefEl=$('#wizardPrefText')
  if(prefEl)prefEl.textContent=prefsSummaryText(wizardPrefs)
  if(!listEl||!headEl)return
  const todoIdx=wizardCourses.findIndex(c=>!(c.total!==''&&Number.isInteger(+c.total)&&+c.total>=1))
  const todoCount=wizardCourses.filter(c=>!(c.total!==''&&Number.isInteger(+c.total)&&+c.total>=1)).length
  if(wizardCourses.length){
   headEl.innerHTML=`<div class="courseListStats"><span>共 <b>${wizardCourses.length}</b> 门科目</span>${todoCount?`<span class="cPill todo">${todoCount} 门待填章节</span>`:`<span class="cPill ok">章节已全部完善</span>`}</div>`+
    (todoIdx>=0?button('editCourse:'+todoIdx,'逐个补填章节 →','','btn quickFillBtn'):'')
   listEl.innerHTML=wizardCourses.map((c,i)=>renderCourseCard(c,i)).join('')
  }else{
   headEl.innerHTML=''
   listEl.innerHTML=`<div class="courseEmpty"><p>还没有添加考试科目</p><span class="muted">点击上方「上传考试截图」自动导入，或点下方「手动添加科目」</span></div>`
  }
 }
 window._refreshWizardUi=renderCourseList
 renderCourseList()

 function openCourseEditor(idx,isNew=false){
  const item=isNew?{name:'',exam:'',time:'',duration:120,location:'',mode:'',note:'',total:'',learned:0,mastery:'一般'}:wizardCourses[idx]
  if(!item)return
  let curMastery=item.mastery||'一般'
  const nextTodo=isNew?-1:wizardCourses.findIndex((c,i)=>i!==idx&&!(c.total!==''&&Number.isInteger(+c.total)&&+c.total>=1))
  const nextIdx=nextTodo>=0?nextTodo:(!isNew&&idx+1<wizardCourses.length?idx+1:-1)
  const modeOpts=examModes.map(m=>`<option value="${esc(m)}" ${(item.mode||'')===m?'selected':''}>${m||'未指定'}</option>`).join('')

  modal.classList.add('course-sheet')
  openBox(isNew?'添加科目':(item.name||'编辑科目'),
   `<div class="cs-section">
     <div class="cs-sec-title">复习进度</div>
     <div class="fieldline">
      <label>总章节数<div class="cs-stepper"><button type="button" class="cs-step" data-step="total:-1">−</button><input id="csTotal" type="number" min="1" max="150" placeholder="如 10" value="${esc(item.total)}"><button type="button" class="cs-step" data-step="total:1">+</button></div></label>
      <label>已学章节数<div class="cs-stepper"><button type="button" class="cs-step" data-step="learned:-1">−</button><input id="csLearned" type="number" min="0" max="150" value="${esc(item.learned??0)}"><button type="button" class="cs-step" data-step="learned:1">+</button></div></label>
     </div>
     <div class="cs-mastery-wrap">
      <span class="cs-label">掌握程度</span>
      <div class="cs-seg" id="csMasterySeg">${masteryLevels.map(m=>`<button type="button" class="cs-seg-btn${m===curMastery?' on':''}" data-m="${m}">${m}</button>`).join('')}</div>
      <small class="muted" id="csMasteryHint">${curMastery==='薄弱'?'将多安排专项训练与较长章节复习时间':curMastery==='熟练'?'压缩基础回顾时间，重点刷题保状态':'均衡分配章节复习与历年题练习'}</small>
     </div>
    </div>
    <div class="cs-section">
     <div class="cs-sec-title">考试信息</div>
     ${field('科目名称','csName',item.name,'text','maxlength="40" placeholder="如：高等数学(上)"')}
     ${fieldline(field('考试日期','csExam',item.exam,'date'),field('考试时间（选填）','csTime',item.time,'time'))}
     ${fieldline(field('考试时长（分钟）','csDur',item.duration||120,'number','min="15" max="480" step="5"'),`<label>考试形式<select id="csMode">${modeOpts}</select></label>`)}
     ${fieldline(field('考场地点（选填）','csLoc',item.location||'','text','maxlength="36" placeholder="如：综合楼C座 C206"'),field('备注 / 座位号','csNote',item.note||'','text','maxlength="40" placeholder="如：座位号 23"'))}
    </div>
    <p class="error" id="csErr" role="alert"></p>
    <div class="cs-footer">
     ${isNew?'<span></span>':button('csDelete','删除这门课','','link cs-del')}
     <div class="actions">
      ${button('csSave','保存','','btn')}
      ${nextIdx>=0?button('csSaveNext','保存并下一门 →','','primary'):button('csSaveDone','完成','check','primary')}
     </div>
    </div>`)

  modal.addEventListener('close',()=>modal.classList.remove('course-sheet'),{once:true})
  if(!isNew&&!item.total)setTimeout(()=>$('#csTotal')?.focus(),80)
  else if(isNew)setTimeout(()=>$('#csName')?.focus(),80)

  const body=modal.querySelector('.body')
  body.onclick=e=>{
   const stepBtn=e.target.closest('[data-step]')
   if(stepBtn){
    const [which,delta]=stepBtn.dataset.step.split(':')
    const inp=$(which==='total'?'#csTotal':'#csLearned')
    const cur=inp.value===''?(which==='total'?8:0):Number(inp.value)
    const next=Math.max(which==='total'?1:0,Math.min(150,cur+Number(delta)))
    inp.value=String(next)
    return
   }
   const segBtn=e.target.closest('[data-m]')
   if(segBtn){
    curMastery=segBtn.dataset.m
    modal.querySelectorAll('.cs-seg-btn').forEach(b=>b.classList.toggle('on',b.dataset.m===curMastery))
    $('#csMasteryHint').textContent=curMastery==='薄弱'?'将多安排专项训练与较长章节复习时间':curMastery==='熟练'?'压缩基础回顾时间，重点刷题保状态':'均衡分配章节复习与历年题练习'
    return
   }
   const actBtn=e.target.closest('[data-a]')
   if(!actBtn)return
   const a=actBtn.dataset.a
   if(a==='csDelete'){
    wizardCourses.splice(idx,1)
    modal.close();renderCourseList()
    return
   }
   if(a==='csSave'||a==='csSaveDone'||a==='csSaveNext'){
    const name=value('csName').trim()
    const exam=value('csExam').trim()
    const time=value('csTime').trim()
    const total=value('csTotal').trim()
    const learned=value('csLearned').trim()||'0'
    const durVal=Number(value('csDur'))||120
    const errEl=$('#csErr')
    if(!name||/[<>&]/.test(name)){errEl.textContent='请填写有效的科目名称。';return}
    if(!dateOK(exam)){errEl.textContent='请选择有效的考试日期。';return}
    if(total!==''&&(!/^\d+$/.test(total)||+total<1||+total>150)){errEl.textContent='总章节数应为 1–150 的整数。';return}
    if(!/^\d+$/.test(learned)||+learned<0||(total!==''&&+learned>+total)){errEl.textContent='已学章节数需在 0 和总章节数之间。';return}
    const updated={
     name,exam,time,
     endTime:time&&durVal>=15&&durVal<=480?clock(Math.min(1439,mins(time)+durVal)):'',
     duration:durVal>=15&&durVal<=480?durVal:120,
     location:value('csLoc').trim(),
     mode:value('csMode'),
     note:value('csNote').trim(),
     total,learned:+learned,mastery:curMastery,imported:false
    }
    if(isNew){
     if(wizardCourses.length>=24){errEl.textContent='最多添加 24 门课。';return}
     wizardCourses.push(updated)
    }else{
     wizardCourses[idx]=updated
    }
    renderCourseList()
    if(a==='csSaveNext'&&nextIdx>=0){
     openCourseEditor(nextIdx,false)
    }else{
     modal.close()
    }
   }
  }
 }

 async function openScreenshotImporter(initialFiles=[]){
  $('#setupErr').textContent=''
  try{
   await loadOcrAssets()
   window.ScreenshotOCR.open({
    initialFiles,
    getBaseDate:()=>value('begin')||isoNow(),
    getExistingNames:()=>wizardCourses.map(c=>c.name).filter(Boolean),
    getExistingCount:()=>wizardCourses.length,
    onFallbackTable:()=>importTable(),
    onConfirm:list=>{
     ensure(wizardCourses.length+list.length<=24,'总科目数超过 24 门。')
     const startIdx=wizardCourses.length
     wizardCourses.push(...list.map(c=>({...c,imported:true})))
     renderCourseList()
     const guide=$('#ocrGuide')
     if(guide){
      guide.hidden=false
      guide.innerHTML=`<span>${icon('check',16)}已导入 <b>${list.length}</b> 门考试，点进任意科目卡片（或点下方「逐个补填章节」）即可清爽设置章节数与掌握程度。</span>`
     }
     $('#courseListHead')?.scrollIntoView({behavior:'smooth',block:'center'})
     toast(`已导入 ${list.length} 门考试，点击科目补充章节`,false)
    }
   })
  }catch(err){fail(err)}
 }

 const dropBanner=$('#ocrQuickDrop')
 if(dropBanner){
  dropBanner.ondragover=e=>{e.preventDefault();dropBanner.classList.add('dragging')}
  dropBanner.ondragleave=()=>dropBanner.classList.remove('dragging')
  dropBanner.ondrop=e=>{
   e.preventDefault();dropBanner.classList.remove('dragging')
   const files=[...(e.dataTransfer?.files||[])]
   if(files.length)openScreenshotImporter(files)
  }
 }
 window._openWizardScreenshot=openScreenshotImporter
 window._appendWizardCourses=list=>{
  ensure(wizardCourses.length+list.length<=24,'总科目数超过 24 门。')
  wizardCourses.push(...list.map(c=>({...c,imported:true})))
  renderCourseList()
 }

 $('#main').onclick=e=>{
  let btn=e.target.closest('button')
  if(!btn||!building)return
  let k=btn.dataset.a
  if(!k)return
  $('#setupErr').textContent=''
  try{
   if(k.startsWith('dropCourse:')){
    wizardCourses.splice(Number(k.split(':')[1]),1)
    renderCourseList()
   }
   if(k.startsWith('editCourse:')){
    openCourseEditor(Number(k.split(':')[1]),false)
   }
   if(k==='moreCourse'){
    ensure(wizardCourses.length<24,'最多添加 24 门课。')
    openCourseEditor(-1,true)
   }
   if(k==='openSprite'){
    window.StudySprite?.open()
   }
   if(k==='cancelBuild'){building=false;render();pull(true)}
   if(k==='example'){
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob(['\uFEFF'+headings.join(',')+'\r\n'],{type:'text/csv;charset=utf-8'}))
    a.download='考试日程与章节模板.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)
   }
   if(k==='batch')importTable()
   if(k==='screenshot')openScreenshotImporter()
   if(k==='reviewPlan'){
    ensure(wizardCourses.length,'请先上传考试截图或添加至少 1 门科目。')
    const missingIdx=wizardCourses.findIndex(c=>!(c.total!==''&&Number.isInteger(+c.total)&&+c.total>=1))
    if(missingIdx>=0){
     $('#setupErr').textContent=`「${wizardCourses[missingIdx].name}」还未填写总章节数，已为你打开设置。`
     openCourseEditor(missingIdx,false)
     return
    }
    let v=generate(value('begin'),Number(value('hours')),wizardCourses,wizardPrefs)
    verify(v)
    let info=v.meta.courses.map(c=>{
      let m=sum(v.jobs.filter(j=>j.s===c.s))
      return `<div class="row"><div class="desc"><strong>${esc(c.name)}</strong><small class="muted">${c.exam}${c.time?' '+c.time:''}${c.location?' · '+esc(c.location):''} · ${c.mastery} · 还剩 ${c.total-c.learned} 章</small></div><b>${dur(m)}</b></div>`
    }).join('')
    let first=v.plan[0]?.d
    let firstDay=first==null?'':`<div class="preview"><b>首次学习 · 第 ${first+1} 天</b>${forDay(v,first).map(b=>`<div><span>${clock(b.t)}–${clock(b.t+b.m)}</span><span>${esc(v.meta.catalog[job(v,b.id).s][0]+' · '+job(v,b.id).n)}</span></div>`).join('')}</div>`
    openBox('预览复习计划',hint(wizardCourses.length+' 门考试 · '+(v.meta.last+1)+' 天 · 预计需要 '+dur(sum(v.jobs))+' · '+esc(prefsSummaryText(wizardPrefs)))+'<div>'+info+'</div>'+firstDay+
      (v.pending.length?'<div class="notice warn">考前还差 '+dur(sum(v.pending))+'，建议提前开始或增加每日学时。保存后会保留未排任务。</div>':'')+
      (state?hint('保存将替换本账号当前计划和学习记录。可先在设置里导出备份。'):'')+
      fieldline(button('close','返回修改'),button('createPlan',state?'确认替换':'创建计划','check','primary')))
    $('[data-a="createPlan"]').onclick=()=>{
     building=false;day=0;origin='';view=0
     commit(v,'个人计划已创建');window.scrollTo(0,0)
    }
   }
  }catch(err){fail(err)}
 }
}

if(typeof window!=='undefined'&&!window._wizardPasteBound){
 window._wizardPasteBound=true
 window.addEventListener('paste',e=>{
  if(!building||modal.open||!window._openWizardScreenshot)return
  const files=[]
  for(const item of e.clipboardData?.items||[]){
   if(item.kind==='file'&&item.type.startsWith('image/')){
    const f=item.getAsFile()
    if(f)files.push(new File([f],'粘贴截图.png',{type:f.type||'image/png'}))
   }
  }
  if(files.length){e.preventDefault();window._openWizardScreenshot(files)}
 })
}

function importTable(){
 openBox('导入考试日程',hint('上传 UTF-8 CSV，或复制 Excel 单元格粘贴到下方。支持只导入科目、考试日期和时间，章节信息可稍后补填。')+
 '<div class="preview">'+headings.join(' / ')+'<br>日期格式 YYYY-MM-DD，时间格式 HH:MM。<br>掌握程度填薄弱、一般或熟练。已学章节数留空按 0 计算，掌握程度留空按一般安排。</div>'+
 '<label>选择 CSV 文件<input id="tableFile" type="file" accept=".csv,.tsv,text/csv"></label><label>或粘贴表格<textarea rows="5" placeholder="在这里粘贴表格内容" id="paste"></textarea></label><p id="tableErr" role="alert" class="error"></p>'+
 fieldline(button('close','取消'),button('fillTable','填入表单','','primary')))
 $('#tableFile').onchange=async e=>{
  const file=e.target.files[0]
  if(!file)return
  if(file.size>160000){$('#tableErr').textContent='表格过大，请只保留考试和进度列。';return}
  $('#paste').value=await file.text()
 }
 $('[data-a="fillTable"]').onclick=()=>{
  try{
   const list=parseTable(value('paste'))
   window._appendWizardCourses(list)
   modal.close()
  }catch(err){$('#tableErr').textContent=err.message}
 }
}
