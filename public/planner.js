const masteryLevels=['薄弱','一般','熟练']
const colors=[['book','#516ab5','#ecf0fc'],['flask','#23775e','#e3f5ed'],['pen','#a16124','#fff1db'],['graph','#855795','#f6ebf8'],['code','#357493','#e6f3fa'],['box','#447758','#e5f2e6']]
const dateOK=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s
function generate(begin,hours,courses){
 ensure(dateOK(begin),'请选择复习开始日期。')
 ensure(hours>=0.5&&hours<=10&&Number.isInteger(hours*2),'每日学时可填 0.5 到 10 小时，以半小时为单位。')
 ensure(courses.length&&courses.length<=24,'请填写 1 至 24 门科目。')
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
  let items=[]
  for(let k=+learned+1;k<=+total;k++)items.push({n:'第 '+k+' 章',chapter:k,m:[90,60,45][strength]})
  if(+learned>0)items.push({n:'已学章节回顾与自测',m:[60,40,20][strength]})
  if(strength===0)items.push({n:'薄弱知识点专项训练',m:60})
  items.push({n:'历年题与错题订正',m:[90,75,45][strength]},{n:'考前重点回顾',m:[45,30,20][strength]})
  items.forEach((x,k)=>{
   let target=items.length===1?0:Math.floor(k*Math.max(0,d-1)/(items.length-1))
   jobs.push({...x,id:s+'-'+k,s,d:target,rank:target*10+strength+k/1000,order:k})
  })
  checks.push([Math.max(0,d-1),name+' · 考前准备',[jobs.at(-1).id]])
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
 const meta={origin:begin,last,hours,courses,catalog,checks,stages:[[last,'我的复习计划','先完成未学章节，再结合历年题查漏补缺。']],examNote:'每场考试默认预留 2 小时，点击可修改。未填时间时保留整个考试日。'}
 const v={version:1,meta,jobs,exams,plan:[],pending:[],rules:{}}
 // Move work earlier where the target day's capacity would be exceeded.
 const budget=range(last+1).map(d=>Math.min(hours*60,studySlots(v,d,540,1340).reduce((n,[a,b])=>n+b-a,0)))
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
 const ex=Object.fromEntries(v.exams.map(e=>[e.s,e]))
 const due=j=>ex[j.s]?.d??v.meta.last
 const queue=v.jobs.map(j=>({...j,left:j.m-sum(retained.filter(b=>b.id===j.id))})).filter(j=>j.left>0)
 for(let d=from;d<=v.meta.last;d++){
  const r=rule(v,d),tasks=queue.filter(j=>j.left&&j.d<=d&&due(j)>=d)
  tasks.sort((a,b)=>due(a)-due(b)||a.d-b.d||a.rank-b.rank)
  const base=Math.max(0,v.meta.hours*60-sum(retained.filter(b=>b.d===d)))
  let capacity=v.rules[d]?Infinity:base
  const stop=r.style==='extend'?1430:r.end
  for(let [start,end] of studySlots(v,d,r.start,stop)){
   while(start<end&&capacity>0){
    const j=tasks.find(j=>j.left&&(!ex[j.s]||due(j)>d||(ex[j.s].t!=null&&start<ex[j.s].t-30)))
    if(!j)break
    const m=Math.min(j.left,capacity,end-start)
    v.plan.push({id:j.id,d,t:start,m});j.left-=m;start+=m;capacity-=m
   }
  }
 }
 v.pending=queue.filter(j=>j.left>0).map(j=>({id:j.id,m:j.left,d:due(j)}))
 v.plan.sort((a,b)=>a.d-b.d||a.t-b.t)
 return v
}
let building=false,ocrAssetsPromise=null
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
function courseFields(c={},imported=false){
 const metaParts=[]
 if(c.time&&c.endTime)metaParts.push(`${c.time}–${c.endTime}`+(c.duration?`（${c.duration} 分钟）`:''))
 else if(c.duration&&c.duration!==120)metaParts.push(`预计 ${c.duration} 分钟`)
 if(c.location)metaParts.push(c.location)
 if(c.mode)metaParts.push(c.mode)
 if(c.note)metaParts.push(c.note)
 return `<div class="course${imported?' imported':''}" data-duration="${esc(c.duration||'')}" data-location="${esc(c.location||'')}" data-mode="${esc(c.mode||'')}" data-note="${esc(c.note||'')}">
 <label>科目<input name="course" maxlength="40" placeholder="填写科目名称" value="${esc(c.name)}"></label>
 <label>考试日期<input name="exam" type="date" value="${esc(c.exam)}"></label>
 <label>考试时间 <small>选填</small><input name="time" type="time" value="${esc(c.time)}"></label>
 <label>总章节数<input name="total" type="number" min="1" max="150" placeholder="共几章" value="${esc(c.total)}"></label>
 <label>已学章节数<input name="learned" type="number" min="0" value="${esc(c.learned??0)}"></label>
 <label>掌握程度<select name="mastery">${options(masteryLevels.map(x=>[x,x]),c.mastery||'一般')}</select></label>
 ${ib('dropCourse','close','删除这门课')}
 ${metaParts.length?`<div class="courseMeta"><span>${esc(metaParts.join(' · '))}</span></div>`:''}</div>`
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
 $('#main').innerHTML=`<section class="hero startHero">${scenery()}<div class="tag">${icon('flag',16)}个人复习计划</div>
 <h1>创建你的复习计划</h1><p>上传教务系统考试截图或填入科目与进度，自动生成每天的复习安排。</p></section>
 <section class="card onboard">
 <div class="setupTitle"><h2>${icon('book',21)}考试与章节</h2><div class="actions">${button('example','下载模板','save','link') }${button('batch','导入表格','grid')}</div></div>
 <div class="ocrBanner" id="ocrQuickDrop">
  <div class="ocrBannerText">
   <span class="ocrBannerIcon">${icon('image',20)}</span>
   <div><strong>上传教务系统考试截图，自动识别科目与时间</strong><p class="hint">纯浏览器本地识别，不上传学号与姓名 · 支持多图连传、拖入图片或直接按 Ctrl + V 粘贴截图。</p></div>
  </div>
  ${button('screenshot','上传考试截图','image','primary ocrBannerBtn')}
 </div>
 <div id="ocrGuide" class="ocrGuide" hidden></div>
 <p class="hint">每门课填一行。也可从 Excel 粘贴或导入 CSV，导入考试日程后再补充各科总章节数和掌握程度。</p>
 <div id="courses">${courseFields()}</div>
 <div class="newCourse">${button('moreCourse','添加科目','plus','link')}</div>
 <div class="availability">${field('开始复习','begin',isoNow(),'date')}${field('每天可学（小时）','hours',4,'number','min="0.5" max="10" step="0.5"')}
 <p class="hint">已学章节按从第 1 章起连续计算。薄弱科目会多安排专项练习，熟练科目会压缩回顾时间。</p></div>
 <p class="error" id="setupErr" role="alert"></p>
 <div class="actions endSetup">${state?button('cancelBuild','返回原计划'):button('settings','账号与备份','settings','link')}${button('reviewPlan','预览计划','right','primary')}</div></section>`
 function fail(e){$('#setupErr').textContent=e.message}
 function existingCourseRows(){
  const els=[...document.querySelectorAll('.course')]
  const isSingleBlank=els.length===1&&![...els[0].querySelectorAll('input')].some(el=>el.value&&el.value!=='0')
  return {els,isSingleBlank}
 }
 async function openScreenshotImporter(initialFiles=[]){
  $('#setupErr').textContent=''
  try{
   await loadOcrAssets()
   window.ScreenshotOCR.open({
    initialFiles,
    getBaseDate:()=>value('begin')||isoNow(),
    getExistingNames:()=>[...document.querySelectorAll('.course [name="course"]')].map(el=>el.value.trim()).filter(Boolean),
    getExistingCount:()=>{const {els,isSingleBlank}=existingCourseRows();return isSingleBlank?0:els.length},
    onFallbackTable:()=>importTable(),
    onConfirm:list=>{
     const {els,isSingleBlank}=existingCourseRows()
     ensure((isSingleBlank?0:els.length)+list.length<=24,'总科目数超过 24 门。')
     if(isSingleBlank)els[0].remove()
     $('#courses').insertAdjacentHTML('beforeend',list.map(c=>courseFields(c,true)).join(''))
     const guide=$('#ocrGuide')
     if(guide){
      guide.hidden=false
      guide.innerHTML=`<span>${icon('check',16)}已从截图导入 <b>${list.length}</b> 门考试，请补充每门课的「总章节数」「已学章节数」与「掌握程度」，再点击右下角「预览计划」。</span>`
     }
     const firstTotal=$('#courses .course.imported [name="total"]')
     if(firstTotal){firstTotal.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>firstTotal.focus(),220)}
     toast(`已导入 ${list.length} 门考试，请补充章节信息`,false)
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
 $('#main').onclick=e=>{
  let btn=e.target.closest('button')
  if(!btn||!building)return
  let k=btn.dataset.a
  $('#setupErr').textContent=''
  try{
   if(k==='dropCourse'){
    btn.closest('.course').remove()
    if(!$('.course'))$('#courses').innerHTML=courseFields()
   }
   if(k==='moreCourse'){
    ensure(document.querySelectorAll('.course').length<24,'最多添加 24 门课。')
    $('#courses').insertAdjacentHTML('beforeend',courseFields())
    $('.course:last-child input').focus()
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
    let rows=[...document.querySelectorAll('.course')].map(el=>{
     const val=n=>el.querySelector('[name="'+n+'"]').value
     const durNum=Number(el.dataset.duration)
     return {
      name:val('course'),exam:val('exam'),time:val('time'),total:val('total'),learned:val('learned'),mastery:val('mastery'),
      duration:Number.isInteger(durNum)&&durNum>0?durNum:undefined,
      location:el.dataset.location||'',mode:el.dataset.mode||'',note:el.dataset.note||''
     }
    })
    let v=generate(value('begin'),Number(value('hours')),rows)
    verify(v)
    let info=v.meta.courses.map(c=>{
      let m=sum(v.jobs.filter(j=>j.s===c.s))
      return `<div class="row"><div class="desc"><strong>${esc(c.name)}</strong><small class="muted">${c.exam}${c.time?' '+c.time:''}${c.location?' · '+esc(c.location):''} · ${c.mastery} · 还剩 ${c.total-c.learned} 章</small></div><b>${dur(m)}</b></div>`
    }).join('')
    let first=v.plan[0]?.d
    let firstDay=first==null?'':`<div class="preview"><b>首次学习 · 第 ${first+1} 天</b>${forDay(v,first).map(b=>`<div><span>${clock(b.t)}–${clock(b.t+b.m)}</span><span>${esc(v.meta.catalog[job(v,b.id).s][0]+' · '+job(v,b.id).n)}</span></div>`).join('')}</div>`
    openBox('预览复习计划',hint(rows.length+' 门考试 · '+(v.meta.last+1)+' 天 · 预计需要 '+dur(sum(v.jobs)))+'<div>'+info+'</div>'+firstDay+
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
   const first=$('.course')
   const empty=document.querySelectorAll('.course').length===1&&![...first.querySelectorAll('input')].some(el=>el.value&&el.value!=='0')
   ensure((empty?0:document.querySelectorAll('.course').length)+list.length<=24,'总科目数超过 24 门。')
   if(empty)first.remove()
   $('#courses').insertAdjacentHTML('beforeend',list.map(courseFields).join(''))
   modal.close()
  }catch(err){$('#tableErr').textContent=err.message}
 }
}
