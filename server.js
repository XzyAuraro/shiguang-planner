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
