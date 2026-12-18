import express from 'express'
import helmet from 'helmet'
import {rateLimit} from 'express-rate-limit'
import {Pool} from 'pg'
import {randomBytes,createHash,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import QRCode from 'qrcode'

const prod=process.env.NODE_ENV==='production'||!!process.env.RENDER
if(prod&&!process.env.DATABASE_URL)throw Error('Production requires DATABASE_URL')
const database=process.env.DATABASE_URL
 ?new Pool({connectionString:process.env.DATABASE_URL,max:5,connectionTimeoutMillis:15000})
 :new (await import('@electric-sql/pglite')).PGlite(process.env.STUDY_DB||'./.local-db')
database.on?.('error',err=>console.error('Database connection error',err.code))
const query=(sql,p=[])=>database.query(sql,p)
await query(`CREATE TABLE IF NOT EXISTS study_accounts(
 id serial PRIMARY KEY, username text NOT NULL UNIQUE, salt text NOT NULL, password_hash text NOT NULL,
 revision integer NOT NULL DEFAULT 0, plan jsonb, changed_at timestamptz DEFAULT now())`)
await query(`CREATE TABLE IF NOT EXISTS study_sessions(
 token_hash text PRIMARY KEY, account_id integer NOT NULL REFERENCES study_accounts(id) ON DELETE CASCADE,
 expires timestamptz NOT NULL)`)

const app=express()
if(prod)app.set('trust proxy',1)
app.use(helmet({
 contentSecurityPolicy:{
  directives:{
   'upgrade-insecure-requests':prod?[]:null,
   'form-action':["'self'"],
   'frame-ancestors':["'none'"],
   'script-src':["'self'","'wasm-unsafe-eval'"],
   'worker-src':["'self'",'blob:'],
   'img-src':["'self'",'data:','blob:'],
   'connect-src':["'self'",'data:','blob:']
  }
 },
 strictTransportSecurity:prod
}))
app.get('/healthz',(_req,res)=>res.json({ok:true}))
const ortDist=fileURLToPath(new URL('./node_modules/onnxruntime-web/dist/',import.meta.url))
const ortAllowed=new Set(['ort.wasm.min.js','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm'])
app.use('/vendor/ort',(req,res,next)=>{
 const file=req.path.replace(/^\/+/,'')
 if(!ortAllowed.has(file))return res.status(404).end()
 next()
},express.static(ortDist,{
 maxAge:'365d',
 immutable:true,
 setHeaders(res,filePath){
  if(filePath.endsWith('.wasm'))res.type('application/wasm')
  else if(filePath.endsWith('.mjs'))res.type('text/javascript; charset=utf-8')
 }
}))
app.use('/ocr-models',express.static(fileURLToPath(new URL('./public/ocr-models/',import.meta.url)),{maxAge:'365d',immutable:true}))
app.use(express.static(fileURLToPath(new URL('./public/',import.meta.url)),{maxAge:0}))
const fail=(res,code,error)=>res.status(code).json({error})
app.use('/api',(req,res,next)=>{
 res.set('Cache-Control','no-store')
 if(req.method!=='GET'&&(!req.is('application/json')||req.get('X-Study')!=='1'||(req.get('Sec-Fetch-Site')&&req.get('Sec-Fetch-Site')!=='same-origin')))return fail(res,403,'请在本站操作')
 next()
},express.json({limit:'256kb'}))
const random=()=>randomBytes(32).toString('hex')
const digest=x=>createHash('sha256').update(x).digest('hex')
const derive=promisify(scrypt)
const lifetime=30*86400
const cookie=prod?'__Host-study':'study'
function setToken(res,token){
 res.set('Set-Cookie',cookie+'='+token+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+(token?lifetime:0)+(prod?'; Secure':''))
}
const streams=new Set()
const authLimit=rateLimit({windowMs:600000,limit:35,skipSuccessfulRequests:true,message:{error:'尝试过多，请稍后再试。'}})
const registerLimit=rateLimit({windowMs:3600000,limit:60,message:{error:'注册次数过多，请稍后再试。'}})
const aiLimit=rateLimit({windowMs:600000,limit:40,message:{error:'小精灵正在休息一下，请几分钟后再聊～'}})
let deriving=0
app.post(['/api/register','/api/login'],authLimit,async(req,res,next)=>{
 if(req.path==='/api/register')return registerLimit(req,res,next)
 next()
},async(req,res)=>{
 const signup=req.path==='/api/register'
 const {username,password}=req.body??{}
 const name=typeof username==='string'?username.normalize('NFKC').trim().toLowerCase():''
 if(!/^[\p{L}\p{N}_-]{2,24}$/u.test(name)||typeof password!=='string'||password.length<8||password.length>128)
  return fail(res,400,'用户名为 2–24 个字母、汉字、数字、下划线或短横线，密码为 8–128 位。')
 if(deriving>=3)return fail(res,429,'登录人数较多，请稍后重试。')
 let user=signup?null:(await query('SELECT id,salt,password_hash FROM study_accounts WHERE username=$1',[name])).rows[0]
 const salt=user?.salt??random()
 let hash
 if(deriving>=3)return fail(res,429,'请稍后再试。')
 deriving++
 try {hash=await derive(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024})} finally{deriving--}
 if(signup){
  user=(await query('INSERT INTO study_accounts(username,salt,password_hash) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',[name,salt,hash.toString('hex')])).rows[0]
  if(!user)return fail(res,409,'用户名已被使用，请更换或登录。')
 }else if(!user||!timingSafeEqual(hash,Buffer.from(user.password_hash,'hex')))return fail(res,401,'用户名或密码不正确。')
 const token=random()
 await query('DELETE FROM study_sessions WHERE expires<=now()')
 await query("INSERT INTO study_sessions VALUES ($1,$2,now()+interval '30 days')",[digest(token),user.id])
 setToken(res,token)
 res.json({ok:true})
})
app.use('/api',async(req,res,next)=>{
 const token=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1)
 if(!token)return fail(res,401,'请先登录。')
 req.hash=digest(token)
 const a=(await query(`SELECT a.id,a.username,a.revision,s.expires FROM study_sessions s
 JOIN study_accounts a ON a.id=s.account_id WHERE token_hash=$1 AND expires>now()`,[req.hash])).rows[0]
 if(!a)return fail(res,401,'登录已过期，请重新登录。')
 req.account=a
 next()
})
app.post('/api/logout',async(req,res)=>{
 await query('DELETE FROM study_sessions WHERE token_hash=$1',[req.hash])
 for(const s of streams)if(s.hash===req.hash)s.res.end()
 setToken(res,'')
 res.json({ok:true})
})
app.get('/api/plan',async(req,res)=>{
 const {id,username}=req.account
 const {revision,plan}=(await query('SELECT revision,plan FROM study_accounts WHERE id=$1',[id])).rows[0]
 res.json({id,username,revision,plan})
})
app.put('/api/plan',async(req,res)=>{
 const {revision,plan,id}=req.body??{}
 if(id!==req.account.id)return fail(res,403,'账号已变更，请重新打开网页。')
 if(!Number.isSafeInteger(revision)||plan?.version!==1||!plan.meta?.catalog||!plan.meta?.origin||!Array.isArray(plan.jobs)||!Array.isArray(plan.exams)||
  !Array.isArray(plan.plan)||!Array.isArray(plan.pending)||plan.jobs.length>800||plan.plan.length>1800)
  return fail(res,400,'计划格式或大小不符合要求。')
 const saved=(await query(`UPDATE study_accounts SET plan=$1::jsonb, revision=revision+1,changed_at=now()
  WHERE id=$2 AND revision=$3 RETURNING revision`,[JSON.stringify(plan),id,revision])).rows[0]
 if(!saved)return fail(res,409,'另一台设备已更新。')
 res.json(saved)
 for(const s of streams)if(s.id===id)s.res.write('data: '+saved.revision+'\n\n')
})
app.get('/api/stream',async(req,res)=>{
 res.set({'Content-Type':'text/event-stream','X-Accel-Buffering':'no','Cache-Control':'no-cache, no-transform'})
 res.flushHeaders()
 const s={id:req.account.id,hash:req.hash,res}
 streams.add(s)
 const timer=setInterval(()=>{
  if(Date.now()>=new Date(req.account.expires).getTime())res.end()
  else res.write(': keepalive\n\n')
 },22000)
 res.on('close',()=>{clearInterval(timer);streams.delete(s)})
 const row=(await query('SELECT revision FROM study_accounts WHERE id=$1',[s.id])).rows[0]
 if(!res.writableEnded)res.write('retry: 3500\ndata: '+row.revision+'\n\n')
})
app.get('/api/qr',async(req,res)=>{
 const base=process.env.RENDER_EXTERNAL_URL||((prod?'https':'http')+'://'+req.get('host'))
 res.type('png').send(await QRCode.toBuffer(base,{width:320,margin:2,color:{dark:'#163f31'}}))
})

// --- DeepSeek AI Assistant & OCR Text Structuring ---
const deepseekKey=()=>String(process.env.DEEPSEEK_API_KEY||'').trim()
const deepseekBase=()=>String(process.env.DEEPSEEK_BASE_URL||'https://api.deepseek.com').replace(/\/+$/,'')
const deepseekModel=()=>String(process.env.DEEPSEEK_MODEL||'deepseek-chat').trim()

async function callDeepSeek(messages,{temperature=0.3,maxTokens=900,allowPlainReply=false}={}){
 const key=deepseekKey()
 if(!key)return null
 let lastErr
 for(let attempt=0;attempt<2;attempt++){
  try{
   const res=await fetch(deepseekBase()+'/chat/completions',{
    method:'POST',
    headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},
    body:JSON.stringify({
     model:deepseekModel(),
     messages,
     temperature,
     max_tokens:maxTokens,
     response_format:{type:'json_object'}
    }),
    signal:AbortSignal.timeout(28000)
   })
   if(!res.ok){
    const code=res.status
    if((code===429||code>=500)&&attempt===0){await new Promise(r=>setTimeout(r,600));continue}
    throw Object.assign(Error('AI 服务暂时不可用（HTTP '+code+'）'),{status:code===401?502:503})
   }
   const data=await res.json()
   const content=String(data?.choices?.[0]?.message?.content||'').trim()
   const jsonMatch=content.match(/\{[\s\S]*\}/)
   if(jsonMatch){
    try{return JSON.parse(jsonMatch[0])}catch{}
   }
   if(allowPlainReply&&content){
    return {reply:content.replace(/^["'`]+|["'`]+$/g,'').slice(0,260),apply:false,changes:{}}
   }
   throw Error('AI 返回格式异常')
  }catch(err){
   lastErr=err
   if(attempt===0&&err.name!=='AbortError'&&!err.status){await new Promise(r=>setTimeout(r,500));continue}
   throw lastErr
  }
 }
 throw lastErr
}

function parseLocalSpriteIntent(message,context={}){
 const text=String(message||'').trim()
 const changes={}
 const notes=[]
 const prefs={}

 if(/按科目|一科一科|集中突破|集中复习|单科集中|先啃完一科|专攻一科/.test(text)){
  prefs.mixMode='focused';notes.push('按科目集中突破')
 }else if(/交叉|穿插|换着学|轮换|交替|多科同时|混着/.test(text)){
  prefs.mixMode='interleave';notes.push('多科交叉复习')
 }else if(/最近考|临近|紧迫|冲刺|先考先学/.test(text)){
  prefs.mixMode='urgent';notes.push('按考试紧迫度冲刺')
 }

 if(/边刷题边复习|边学边刷|边复习边刷题|学几章刷|穿插刷题|及时巩固/.test(text)){
  prefs.practiceStyle='interleaved_practice';notes.push('边复习边刷题')
 }else if(/先.*复习.*再.*刷题|统一复习.*刷题|先过完.*再刷|学完再刷/.test(text)){
  prefs.practiceStyle='review_then_practice';notes.push('先统一复习再集中刷题')
 }else if(/多刷题|刷题为主|以题代学|压缩看书/.test(text)){
  prefs.practiceStyle='practice_heavy';notes.push('以刷题带动复习')
 }

 const sliceM=text.match(/每(?:段|次|轮)?[^\d]{0,4}(\d{2,3})\s*分钟/)
 if(sliceM){
  const sm=Math.max(30,Math.min(180,Number(sliceM[1])))
  prefs.sessionMinutes=sm;notes.push(`单段 ${sm} 分钟`)
 }

 const hrM=text.match(/每天[^\d]{0,6}(\d(?:\.5)?|10)\s*(?:小时|h|H)/)
 if(hrM){
  const h=Number(hrM[1])
  if(h>=0.5&&h<=10&&Number.isInteger(h*2)){changes.hours=h;notes.push(`每日学习 ${h} 小时`)}
 }else if(/多学\s*1\s*小时|加\s*1\s*小时/.test(text)&&Number.isFinite(context.hours)){
  const h=Math.min(10,Number(context.hours)+1)
  changes.hours=h;notes.push(`每日学时增至 ${h} 小时`)
 }else if(/少学\s*1\s*小时|减\s*1\s*小时/.test(text)&&Number.isFinite(context.hours)){
  const h=Math.max(1,Number(context.hours)-1)
  changes.hours=h;notes.push(`每日学时减至 ${h} 小时`)
 }

 const startM=text.match(/(?:早上|上午|每天|从)?\s*(\d{1,2})\s*(?:[:：点时]\s*(\d{1,2}|半)?)\s*(?:开始|起床|学)/)
 if(startM){
  const hh=Number(startM[1]),mm=startM[2]==='半'?30:Number(startM[2]||0)
  if(hh>=6&&hh<=22&&mm>=0&&mm<60){
   const hhmm=String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0')
   if(/今天|今日|起晚/.test(text)){
    changes.todayRule={start:hhmm,style:/延长|补/.test(text)?'extend':'carry'}
    notes.push(`今日改为 ${hhmm} 开始`)
   }else{
    prefs.dailyStart=hhmm;notes.push(`每日默认 ${hhmm} 开始`)
   }
  }
 }else if(/起晚/.test(text)){
  const now=new Date()
  const hh=Math.max(10,Math.min(21,now.getHours()))
  const mm=Math.ceil(now.getMinutes()/15)*15%60
  const hhmm=String(hh+(Math.ceil(now.getMinutes()/15)===4?1:0)).padStart(2,'0')+':'+String(mm).padStart(2,'0')
  changes.todayRule={start:hhmm,style:'carry'}
  notes.push(`今日顺延至 ${hhmm} 开始`)
 }

 const endM=text.match(/(?:晚上|最晚|学到|结束)[^\d]{0,4}(\d{1,2})\s*(?:[:：点时]\s*(\d{1,2}|半)?)/)
 if(endM){
  let hh=Number(endM[1]),mm=endM[2]==='半'?30:Number(endM[2]||0)
  if(hh>=6&&hh<=11)hh+=12
  if(hh>=12&&hh<=23&&mm>=0&&mm<60){
   const hhmm=String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0')
   if(/今天|今晚/.test(text)){
    changes.todayRule={...(changes.todayRule||{}),end:hhmm,style:'extend'}
    notes.push(`今晚学到 ${hhmm}`)
   }else{
    prefs.dailyEnd=hhmm;notes.push(`每日最晚学到 ${hhmm}`)
   }
  }
 }

 const subjects=Array.isArray(context.courses)?context.courses.map(c=>c.name).filter(Boolean):[]
 for(const name of subjects){
  const shortName=name.replace(/[（(][^）)]*[）)]/g,'').trim()
  if(text.includes(name)||(shortName.length>=2&&text.includes(shortName))){
   if(/薄弱|难|不会|多给|加点时间|重点/.test(text)){
    changes.subjectMastery={...(changes.subjectMastery||{}),[name]:'薄弱'}
    notes.push(`「${name}」调为薄弱`)
   }else if(/熟练|简单|少排|轻松/.test(text)){
    changes.subjectMastery={...(changes.subjectMastery||{}),[name]:'熟练'}
    notes.push(`「${name}」调为熟练`)
   }else if(/一般/.test(text)){
    changes.subjectMastery={...(changes.subjectMastery||{}),[name]:'一般'}
    notes.push(`「${name}」调为一般`)
   }
   if(/优先|先学|提前/.test(text)){
    prefs.prioritySubjects=[...(prefs.prioritySubjects||[]),name]
    notes.push(`优先安排「${name}」`)
   }
  }
 }

 if(Object.keys(prefs).length)changes.prefs=prefs
 const apply=Object.keys(changes).length>0
 const reply=apply
  ?'好呀～我已经立刻帮你把计划调整为：'+notes.join('、')+'，并自动保留了已完成的学习记录！不满意随时点「撤销」或继续告诉我哦。'
  :'我可以帮你直接修改复习计划！试试告诉我：「按科目集中复习」「多科交叉复习」「先统一复习再刷题」「边复习边刷题」「每天学 5 小时」或「今天起晚了 11 点开始」。'
 return {reply,apply,changes,provider:'local'}
}

app.get('/api/ai/status',(_req,res)=>{
 res.json({deepseek:!!deepseekKey()})
})

app.post('/api/ai/parse-ocr',aiLimit,async(req,res)=>{
 const {rawText,baseDate}=req.body??{}
 if(typeof rawText!=='string'||!rawText.trim()||rawText.length>16000)return fail(res,400,'缺少有效的识别文本。')
 if(!deepseekKey())return fail(res,503,'服务器尚未配置 DEEPSEEK_API_KEY，当前使用本地解析引擎。')
 // Mask long student/ID numbers before leaving server
 const safeText=rawText.replace(/\b\d{9,}\b/g,'[编号]')
 const todayIso=typeof baseDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(baseDate)?baseDate:new Date().toISOString().slice(0,10)
 const sys=`你是高校期末考试日程提取专家。请严格从用户提供的 OCR 原始文字中提取考试安排，输出 JSON 对象：
{"exams":[{"name":"科目名称","examDate":"YYYY-MM-DD","startTime":"HH:MM","endTime":"HH:MM","location":"考场地点","mode":"开卷/闭卷/半开卷/机考/口试或空串","note":"座位号或简短备注","yearInferred":false}]}
硬性规则：
1. 绝不凭空编造未出现的科目、日期或时间；缺失项填空字符串""。
2. 自动忽略“考试名称：期末考试”“课程代码”“课程编号”“考试周次”“准考证号”“考试提示信息”“选择显示风格”、手机键盘文字、斜向数字水印（如 20261、202612）、手机状态栏时钟（如 09:41、16:17）。
3. 科目名去掉课号前缀如 (107447030-89)、5.、6. 等，合并换行拆开的课程名（如“习近平新时代中国特色社会主义思想”+“概论”合并为完整名称），长度不超过40字且不含 < > &。
4. 缺少年份的日期结合基准日期 ${todayIso} 与文本中的学年学期推算跨年年份，并把 yearInferred 设为 true。
5. 上午/下午/晚上时间转为24小时制 HH:MM（如 下午1:00 -> 13:00）。
6. 若截图中某门课在边缘被截断且完全看不到日期和时间，不要输出该条。`
 try{
  const out=await callDeepSeek([{role:'system',content:sys},{role:'user',content:safeText}],{temperature:0.1,maxTokens:1600})
  const exams=Array.isArray(out?.exams)?out.exams.slice(0,24):[]
  res.json({exams,provider:'deepseek'})
 }catch(err){
  console.error('DeepSeek parse-ocr failed:',err.message)
  fail(res,err.status||503,'AI 整理暂时不可用，已保留本地识别结果。')
 }
})

app.post('/api/ai/chat',aiLimit,async(req,res)=>{
 const {message,history,context}=req.body??{}
 if(typeof message!=='string'||!message.trim()||message.length>800)return fail(res,400,'请输入你想告诉小精灵的内容。')
 if(!deepseekKey())return res.json(parseLocalSpriteIntent(message,context||{}))

 const safeHistory=Array.isArray(history)
  ?history.slice(-8).filter(m=>m&&(m.role==='user'||m.role==='assistant')&&typeof m.content==='string').map(m=>({
   role:m.role,
   content:m.role==='assistant'?JSON.stringify({reply:m.content.slice(0,300),apply:false,changes:{}}):m.content.slice(0,500)
  }))
  :[]
 const ctxSummary=JSON.stringify({
  mode:context?.building?'creating_plan':'active_plan',
  today:context?.today||'',
  hours:context?.hours||4,
  prefs:context?.prefs||{},
  courses:Array.isArray(context?.courses)?context.courses.slice(0,24).map(c=>({name:c.name,exam:c.exam,time:c.time,total:c.total,learned:c.learned,mastery:c.mastery})):[]
 })

 const sys=`你是「拾光计划」网站的可爱学习小精灵（一只蓝发小鲸鱼女仆助手），性格温柔元气、说话简洁实用（回复控制在 25–90 字，不要长篇大论）。
用户会用自然语言告诉你他们的复习偏好或日程微调需求，你必须只输出严格 JSON：
{
  "reply": "给用户的自然亲切回复，说明已经帮他改了什么，或回答他的复习疑问",
  "apply": true或false,
  "changes": {
    "prefs": {
      "mixMode": "interleave(多科交叉复习) | focused(按科目集中突破) | urgent(临近考试优先冲刺)，不改则省略",
      "practiceStyle": "review_then_practice(先统一过章节再集中刷题) | interleaved_practice(边复习边刷题巩固) | practice_heavy(压缩看书以刷题带动复习)，不改则省略",
      "sessionMinutes": 30到180的整数(单次连续学习时长，交叉模式下很有效)，不改则省略,
      "dailyStart": "HH:MM(每日默认开始学习时间)",
      "dailyEnd": "HH:MM(每日默认结束学习时间)",
      "prioritySubjects": ["优先安排的科目全称，必须匹配当前科目列表"]
    },
    "hours": 0.5到10之间0.5步长的数字(每日可学小时数)，不改则省略,
    "subjectMastery": {"科目全称": "薄弱"|"一般"|"熟练"},
    "todayRule": {"start":"HH:MM","end":"HH:MM","style":"carry"|"extend"}
  }
}
规则：
1. 若用户表达了任何排程偏好/作息/科目轻重调整，设 apply=true 并在 changes 里精准填入对应字段；只闲聊或咨询复习建议时设 apply=false、changes={}。
2. subjectMastery 和 prioritySubjects 里的科目名必须尽量对应当前用户计划里的真实科目名。
3. 当前用户计划上下文：${ctxSummary}`

 try{
  const out=await callDeepSeek([{role:'system',content:sys},...safeHistory,{role:'user',content:message.trim()}],{temperature:0.35,maxTokens:700,allowPlainReply:true})
  res.json({
   reply:typeof out?.reply==='string'&&out.reply.trim()?out.reply.trim():'好呀，已经记下你的想法啦～',
   apply:!!out?.apply,
   changes:out?.changes&&typeof out.changes==='object'?out.changes:{},
   provider:'deepseek'
  })
 }catch(err){
  console.error('DeepSeek chat failed:',err.message)
  // Graceful fallback to local intent parser if DeepSeek hiccups
  const fallback=parseLocalSpriteIntent(message,context||{})
  if(fallback.apply)return res.json(fallback)
  fail(res,err.status||503,'小精灵连接 DeepSeek 暂时超时，请稍后再试一下～')
 }
})

app.use((err,req,res,_next)=>{
 console.error('Request failed',err.code||err.type||err.name)
 if(res.headersSent)return res.end()
 if(err.status===413)return fail(res,413,'计划超过容量，请减少任务数量。')
 if(err.status===400)return fail(res,400,'请求格式错误。')
 fail(res,503,'连接暂时不可用，请稍后重试。')
})
const server=app.listen(Number(process.env.PORT||3318),prod?'0.0.0.0':'127.0.0.1',()=>console.log('Study planner listening on '+server.address().port))
process.on('SIGTERM',async()=>{
 for(const s of streams)s.res.end()
 server.close(async()=>{if(database.end)await database.end();else await database.close()})
})
