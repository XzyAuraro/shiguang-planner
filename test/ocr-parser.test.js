import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import vm from 'node:vm'

async function loadParser(){
 const code=await readFile('public/exam-parser.js','utf8')
 const sandbox={globalThis:{}}
 sandbox.window=sandbox.globalThis
 vm.runInNewContext(code,sandbox)
 return sandbox.globalThis.ExamParser
}

function blk(text,x0,y0,x1,y1,score=0.96){
 return {text,score,box:[x0,y0,x1,y1]}
}

test('date and time parsing supports all formats and cross-year inference',async()=>{
 const P=await loadParser()
 const opts={baseDate:'2026-12-18'}

 assert.equal(P.parseDateFromText('2026-12-29',opts).date,'2026-12-29')
 assert.equal(P.parseDateFromText('2026/12/29',opts).date,'2026-12-29')
 assert.equal(P.parseDateFromText('2026年12月29日',opts).date,'2026-12-29')

 const d1=P.parseDateFromText('12月29日',opts)
 assert.equal(d1.date,'2026-12-29')
 assert.equal(d1.yearInferred,true)

 const d2=P.parseDateFromText('12.29',opts)
 assert.equal(d2.date,'2026-12-29')
 assert.equal(d2.yearInferred,true)

 const d3=P.parseDateFromText('1月7日',opts)
 assert.equal(d3.date,'2027-01-07')
 assert.equal(d3.yearInferred,true)

 // Academic year & credit floats must not be misread as exam dates
 assert.equal(P.parseDateFromText('2026-2027学年第一学期',opts),null)
 assert.equal(P.parseDateFromText('3.5 学分',opts),null)
 assert.equal(P.parseDateFromText('2024010203',opts),null)

 const plain=x=>JSON.parse(JSON.stringify(x))
 assert.deepEqual(plain(P.parseTimeFromText('08:30-10:30')),{startTime:'08:30',endTime:'10:30',duration:120,matched:'08:30-10:30'})
 assert.deepEqual(plain(P.parseTimeFromText('13:00—15:00')),{startTime:'13:00',endTime:'15:00',duration:120,matched:'13:00—15:00'})
 assert.deepEqual(plain(P.parseTimeFromText('18:30至20:30')),{startTime:'18:30',endTime:'20:30',duration:120,matched:'18:30至20:30'})
 assert.equal(P.parseTimeFromText('上午8:30').startTime,'08:30')
 assert.equal(P.parseTimeFromText('下午1:00').startTime,'13:00')
 const pmRange=P.parseTimeFromText('下午1:00-3:00')
 assert.equal(pmRange.startTime,'13:00')
 assert.equal(pmRange.endTime,'15:00')
 assert.equal(pmRange.duration,120)
})

test('table layout parsing handles noise columns, same-day exams, cross-year and wrapped cells',async()=>{
 const P=await loadParser()
 const blocks=[
  blk('2026-2027学年第一学期期末考试安排',20,10,420,38),
  blk('学号：2024010815  姓名：王小明',20,44,320,66),
  // Header row
  blk('序号',20,80,65,104),
  blk('课程代码',80,80,170,104),
  blk('课程名称',190,80,360,104),
  blk('考试时间',380,80,610,104),
  blk('考试地点',630,80,780,104),
  blk('座位号',800,80,870,104),
  blk('考核方式',890,80,970,104),
  // Row 1 (wrapped course name + wrapped time)
  blk('1',25,120,55,144),
  blk('MATH1001',80,120,170,144),
  blk('高等数学',190,120,300,144),
  blk('2026-12-28',380,120,490,144),
  blk('教学楼101',630,120,760,144),
  blk('15',815,120,850,144),
  blk('闭卷',900,120,955,144),
  blk('(上)',190,148,235,170),
  blk('08:30-10:30',380,148,505,170),
  // Row 2 & Row 3 (same day, short date, two exams)
  blk('2',25,190,55,214),
  blk('CS204',80,190,150,214),
  blk('数据结构',190,190,300,214),
  blk('12月29日 08:30-10:30',380,190,600,214),
  blk('信息楼302',630,190,760,214),
  blk('22',815,190,850,214),
  blk('闭卷',900,190,955,214),

  blk('3',25,240,55,264),
  blk('ENG102',80,240,160,264),
  blk('大学英语(三)',190,240,330,264),
  blk('12.29 下午1:00-3:00',380,240,590,264),
  blk('博学楼203',630,240,760,264),
  blk('08',815,240,850,264),
  blk('闭卷',900,240,955,264),
  // Row 4 (cross-year Jan 7)
  blk('4',25,290,55,314),
  blk('POL101',80,290,155,314),
  blk('马克思主义基本原理',190,290,365,314),
  blk('1月7日 18:30至20:30',380,290,590,314),
  blk('逸夫楼B304',630,290,770,314),
  blk('31',815,290,850,314),
  blk('开卷',900,290,955,314),
 ]

 const res=P.parseOcrBlocks(blocks,{baseDate:'2026-12-18',imageWidth:1000,imageHeight:400})
 assert.equal(res.layout,'table')
 assert.equal(res.exams.length,4)
 assert.equal(res.exams[0].name,'高等数学(上)')
 assert.equal(res.exams[0].examDate,'2026-12-28')
 assert.equal(res.exams[0].startTime,'08:30')
 assert.equal(res.exams[0].endTime,'10:30')
 assert.equal(res.exams[0].duration,120)
 assert.equal(res.exams[0].location,'教学楼101')
 assert.equal(res.exams[0].mode,'闭卷')

 assert.equal(res.exams[1].name,'数据结构')
 assert.equal(res.exams[1].examDate,'2026-12-29')
 assert.equal(res.exams[1].yearInferred,true)

 assert.equal(res.exams[2].name,'大学英语(三)')
 assert.equal(res.exams[2].examDate,'2026-12-29')
 assert.equal(res.exams[2].startTime,'13:00')
 assert.equal(res.exams[2].endTime,'15:00')

 assert.equal(res.exams[3].name,'马克思主义基本原理')
 assert.equal(res.exams[3].examDate,'2027-01-07')
 assert.equal(res.exams[3].startTime,'18:30')
 assert.equal(res.exams[3].endTime,'20:30')
 assert.equal(res.exams[3].mode,'开卷')
})

test('mobile card layout ignores status bar clock and detects duplicates',async()=>{
 const P=await loadParser()
 const blocks=[
  // Phone status bar at y < 5.5% of 844px
  blk('09:41',20,12,75,32),
  blk('5G',310,12,340,32),
  blk('88%',345,12,380,32),
  blk('我的考试安排',120,56,270,84),
  blk('2026-2027学年第一学期',95,94,295,116),
  // Card 1
  blk('线性代数',30,150,140,178),
  blk('闭卷',310,152,355,176),
  blk('考试时间：12月30日 09:00-11:00',30,192,320,216),
  blk('考试地点：一教204 座位号：18',30,226,310,250),
  // Card 2 (cross-year)
  blk('大学物理(下)',30,300,170,328),
  blk('开卷',310,302,355,326),
  blk('时间：1月6日 下午2:00-4:00',30,342,300,366),
  blk('地点：理科楼C202',30,376,220,400),
 ]
 const res=P.parseOcrBlocks(blocks,{
  baseDate:'2026-12-18',
  imageWidth:390,
  imageHeight:844,
  existingNames:['线性代数'],
 })
 assert.equal(res.exams.length,2)
 assert.equal(res.exams[0].name,'线性代数')
 assert.equal(res.exams[0].examDate,'2026-12-30')
 assert.equal(res.exams[0].startTime,'09:00')
 assert.equal(res.exams[0].location,'一教204')
 assert.equal(res.exams[0].selected,false) // Auto-unchecked duplicate of existing form course
 assert.ok(res.exams[0].issues.some(i=>i.code==='duplicate_existing'))

 assert.equal(res.exams[1].name,'大学物理(下)')
 assert.equal(res.exams[1].examDate,'2027-01-06')
 assert.equal(res.exams[1].startTime,'14:00')
 assert.equal(res.exams[1].endTime,'16:00')
 assert.equal(res.exams[1].mode,'开卷')
 assert.equal(res.exams[1].selected,true)
})

test('generate and verify preserve custom exam duration and optional metadata cleanly',async()=>{
 const appCode=await readFile('public/app.js','utf8')
 const plannerCode=await readFile('public/planner.js','utf8')
 const run=`
  ${appCode.split('const paths=')[0]}
  ${plannerCode}
  function ensure(x,m){if(!x)throw Error(m)}
  const plan=generate('2026-12-18',4,[
   {name:'高等数学',exam:'2026-12-28',time:'08:30',duration:90,location:'教学楼101',mode:'闭卷',note:'座位号 15',total:10,learned:4,mastery:'薄弱'},
   {name:'大学英语',exam:'2026-12-28',time:'13:00',duration:120,location:'教学楼203',mode:'闭卷',total:8,learned:4,mastery:'一般'},
   {name:'跨年物理',exam:'2027-01-07',time:'18:30',duration:150,location:'理科楼A102',mode:'开卷',total:6,learned:2,mastery:'熟练'}
  ])
  JSON.stringify(plan)
 `
 const plan=JSON.parse(vm.runInNewContext(run))
 assert.equal(plan.exams.length,3)
 assert.equal(plan.exams[0].m,90)
 assert.equal(plan.exams[0].location,'教学楼101')
 assert.equal(plan.exams[0].mode,'闭卷')
 assert.equal(plan.exams[1].d,plan.exams[0].d) // same day two exams allowed without overlap
 assert.equal(plan.exams[2].m,150)
})

test('date-header grouped mobile schedule and headerless cropped table parsing',async()=>{
 const P=await loadParser()
 const groupedBlocks=[
  blk('12月29日 星期二',24,100,200,126),
  blk('08:30-10:30',24,142,140,166),
  blk('有机化学',160,142,260,166),
  blk('化院201',280,142,360,166),
  blk('14:00-16:00',24,190,140,214),
  blk('仪器分析',160,190,260,214),
  blk('化院305',280,190,360,214),
  blk('1月5日 星期二',24,250,180,276),
  blk('09:00-11:00',24,292,140,316),
  blk('物理化学(上)',160,292,285,316),
  blk('二教108',295,292,375,316),
 ]
 const g=P.parseOcrBlocks(groupedBlocks,{baseDate:'2026-12-18',imageWidth:390,imageHeight:844})
 assert.equal(g.exams.length,3)
 assert.equal(g.exams[0].name,'有机化学')
 assert.equal(g.exams[0].examDate,'2026-12-29')
 assert.equal(g.exams[1].name,'仪器分析')
 assert.equal(g.exams[1].examDate,'2026-12-29')
 assert.equal(g.exams[2].name,'物理化学(上)')
 assert.equal(g.exams[2].examDate,'2027-01-05')

 const headerless=[
  blk('2024010815',10,40,120,64),
  blk('CS201',140,40,200,64),
  blk('数据库系统原理',220,40,380,64),
  blk('2026-12-31',400,40,510,64),
  blk('09:00-11:00',530,40,650,64),
  blk('教三-402',670,40,760,64),
  blk('2024010815',10,90,120,114),
  blk('CS202',140,90,200,114),
  blk('操作系统',220,90,340,114),
  blk('2027/01/04',400,90,510,114),
  blk('14:30-16:30',530,90,650,114),
  blk('实验楼B201',670,90,780,114),
 ]
 const h=P.parseOcrBlocks(headerless,{baseDate:'2026-12-18',imageWidth:900,imageHeight:200})
 assert.equal(h.exams.length,2)
 assert.equal(h.exams[0].name,'数据库系统原理')
 assert.equal(h.exams[0].examDate,'2026-12-31')
 assert.equal(h.exams[0].location,'教三-402')
 assert.equal(h.exams[1].name,'操作系统')
 assert.equal(h.exams[1].examDate,'2027-01-04')
})

test('timeline card layout skips exam type label, joins wrapped titles and strips watermarks',async()=>{
 const P=await loadParser()
 const blocks=[
  blk('考试时间轴',40,70,180,96),
  blk('2026-2027学年秋',40,120,200,145),
  // Card 1: wrapped 2-line blue header + left timeline date + exam name noise + watermark
  blk('）习近平新时代中国特色社会主义思想',90,175,375,198),
  blk('20270106',12,205,72,226),
  blk('概论',90,205,140,228),
  blk('考试名称：期末考试',90,248,250,270),
  blk('202612',310,248,370,270),
  blk('考试时间：19周 2027-01-06 星期三 14:00-15:30',90,280,370,302),
  blk('地点：江安 综合楼C座 C206',90,312,300,334),
  blk('20261',325,312,375,334),
  blk('座位号：23',90,342,185,364),
  blk('准考证号：',90,370,180,390),
  blk('202',340,395,375,415),
  // Card 2
  blk('）高等物理（II）',90,435,280,460),
  blk('20270106',12,475,72,496),
  blk('考试名称：期末考试',90,475,250,498),
  blk('考试时间：19周 2027-01-06 星期三 19:00-21:00',90,508,370,530),
  blk('地点：江安 综合楼C座 C107 20261',90,540,340,562),
  blk('座位号：26',90,570,185,592),
 ]
 const res=P.parseOcrBlocks(blocks,{baseDate:'2026-12-18',imageWidth:390,imageHeight:844})
 assert.equal(res.exams.length,2)
 assert.equal(res.exams[0].name,'习近平新时代中国特色社会主义思想概论')
 assert.equal(res.exams[0].examDate,'2027-01-06')
 assert.equal(res.exams[0].startTime,'14:00')
 assert.equal(res.exams[0].endTime,'15:30')
 assert.equal(res.exams[0].duration,90)
 assert.equal(res.exams[0].location,'江安 综合楼C座 C206')
 assert.equal(res.exams[0].note,'座位号 23')
 assert.equal(res.exams[1].name,'高等物理(II)')
 assert.equal(res.exams[1].location,'江安 综合楼C座 C107')
 assert.equal(res.exams[1].duration,120)

 // Unchecking one of two duplicate-name items immediately clears the active conflict on the remaining item
 const dupList=[
  {id:'a',selected:true,name:'大学英语',examDate:'2027-01-06',startTime:'09:00',endTime:'11:00'},
  {id:'b',selected:true,name:'大学英语',examDate:'2027-01-07',startTime:'14:00',endTime:'16:00'},
 ]
 const ev1=P.evaluateItems(dupList,{baseDate:'2026-12-18'})
 assert.equal(ev1[0].isDuplicate,true)
 assert.equal(ev1[1].isDuplicate,true)
 assert.equal(ev1[1].isExtraDuplicate,true)
 dupList[1].selected=false
 const ev2=P.evaluateItems(dupList,{baseDate:'2026-12-18'})
 assert.equal(ev2[0].isDuplicate,false)
})

test('key-value chat screenshot skips course code, week line and keyboard noise',async()=>{
 const P=await loadParser()
 const blocks=[
  blk('支 刷码出站',40,20,200,44),
  blk('大学化学 (IV)',40,60,210,86),
  blk('果程代码：203010040-03 中',40,94,300,118),
  blk('考试日期：2027-01-09（星期六）',40,126,310,150),
  blk('考试时间：14:00-16:00',40,158,260,182),
  blk('考试周次：第19周',40,190,220,214),
  blk('考试地点：江安一教B座B501',40,222,300,246),
  blk('座位号：74',40,254,160,278),
  blk('6.有机化学(IV)',40,304,220,330),
  blk('课程代码：203314020-01',40,338,290,362),
  blk('考试日期：2027-01-13（星期三）',40,370,310,394),
  blk('考试时间：16:30-18:30',40,402,260,426),
  blk('考试周次：第20周',40,434,220,458),
  blk('考试地点：江安综合楼C座C304',40,466,320,490),
  blk('座位号：86',40,498,160,522),
  blk('Send a message',40,560,220,584),
  blk('我 你 不 这 他 好 笑 对 但是',20,620,360,644),
 ]
 const res=P.parseOcrBlocks(blocks,{baseDate:'2026-12-18',imageWidth:390,imageHeight:844})
 assert.equal(res.exams.length,2)
 assert.equal(res.exams[0].name,'大学化学 (IV)')
 assert.equal(res.exams[0].examDate,'2027-01-09')
 assert.equal(res.exams[0].startTime,'14:00')
 assert.equal(res.exams[0].endTime,'16:00')
 assert.equal(res.exams[0].location,'江安一教B座B501')
 assert.equal(res.exams[0].note,'座位号 74')
 assert.equal(res.exams[1].name,'有机化学(IV)')
 assert.equal(res.exams[1].examDate,'2027-01-13')
 assert.equal(res.exams[1].startTime,'16:30')
 assert.equal(res.exams[1].location,'江安综合楼C座C304')
 assert.equal(res.exams[1].note,'座位号 86')
})

test('preference-aware scheduler supports focused vs interleaved modes and interleaved practice',async()=>{
 const appCode=await readFile('public/app.js','utf8')
 const plannerCode=await readFile('public/planner.js','utf8')
 const base=`${appCode.split('const paths=')[0]}\n${plannerCode}\nfunction ensure(x,m){if(!x)throw Error(m)}`
 const courses=[
  {name:'高等数学',exam:'2027-01-10',time:'09:00',total:8,learned:0,mastery:'薄弱'},
  {name:'有机化学',exam:'2027-01-12',time:'14:00',total:8,learned:0,mastery:'一般'}
 ]
 const pInter=JSON.parse(vm.runInNewContext(`${base};JSON.stringify(generate('2026-12-20',4,${JSON.stringify(courses)},{mixMode:'interleave',practiceStyle:'interleaved_practice',sessionMinutes:60}))`))
 const pFocus=JSON.parse(vm.runInNewContext(`${base};JSON.stringify(generate('2026-12-20',4,${JSON.stringify(courses)},{mixMode:'focused',practiceStyle:'review_then_practice',sessionMinutes:60}))`))
 assert.ok(pInter.jobs.some(j=>j.n.includes('阶段刷题与巩固')),'interleaved_practice should insert mid-course practice jobs')
 assert.ok(!pFocus.jobs.some(j=>j.n.includes('阶段刷题与巩固')),'review_then_practice should keep practice at the end')
 const day0FocusSubjs=new Set(pFocus.plan.filter(b=>b.d===0).map(b=>pFocus.jobs.find(j=>j.id===b.id).s))
 assert.equal(day0FocusSubjs.size,1,'focused mode should concentrate on 1 subject first')

 // Late completion auto-reschedule with keepBudget preserves daily hour budget and shifts remaining slots to 12:00
 const shifted=JSON.parse(vm.runInNewContext(`
  ${base}
  const p=generate('2026-12-20',4,${JSON.stringify(courses)})
  const beforeSum=p.plan.filter(x=>x.d===0).reduce((s,b)=>s+b.m,0)
  const b0=p.plan.find(x=>x.d===0)
  b0.done=true
  p.rules[0]={start:720,end:1340,style:'carry',keepBudget:true}
  schedule(p,0)
  JSON.stringify({beforeSum,plan:p.plan})
 `))
 const day0After=shifted.plan.filter(b=>b.d===0)
 const unfinishedDay0=day0After.filter(b=>!b.done)
 assert.ok(unfinishedDay0.length>0)
 assert.ok(unfinishedDay0.every(b=>b.t>=720),'remaining unfinished tasks should start at or after 12:00')
 assert.equal(day0After.reduce((s,b)=>s+b.m,0),shifted.beforeSum,'keepBudget must preserve original daily total without overstuffing')
})

test('server serves lazy OCR assets with immutable cache and safe CSP',async t=>{
 const server=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'0',DATABASE_URL:'',NODE_ENV:'test',RENDER:'',STUDY_DB:'memory://'},stdio:['ignore','pipe','inherit']})
 t.after(()=>{server.kill()})
 const [msg]=await once(server.stdout,'data')
 const origin='http://127.0.0.1:'+String(msg).match(/on (\d+)/)[1]

 const home=await fetch(origin+'/')
 assert.equal(home.status,200)
 const csp=home.headers.get('content-security-policy')||''
 assert.match(csp,/wasm-unsafe-eval/)
 assert.match(csp,/worker-src[^;]*blob:/)
 assert.match(csp,/img-src[^;]*blob:/)

 const ortJs=await fetch(origin+'/vendor/ort/ort.wasm.min.js')
 assert.equal(ortJs.status,200)
 assert.match(ortJs.headers.get('cache-control')||'',/immutable/)

 const blocked=await fetch(origin+'/vendor/ort/ort.all.js')
 assert.equal(blocked.status,404)

 const keys=await fetch(origin+'/ocr-models/ppocr_keys_v1.txt')
 assert.equal(keys.status,200)
 assert.match(keys.headers.get('cache-control')||'',/immutable/)
})
