import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import vm from 'node:vm'

test('private plans, session lifecycle and conditional writes',{timeout:60000},async t=>{
 const server=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'0',DATABASE_URL:'',NODE_ENV:'test',RENDER:'',STUDY_DB:'memory://'},stdio:['ignore','pipe','inherit']})
 t.after(()=>{server.kill()})
 const [msg]=await once(server.stdout,'data')
 const base='http://127.0.0.1:'+String(msg).match(/on (\d+)/)[1]+'/api/'
 const req=(path,cookie='',body,method='POST')=>fetch(base+path,{method:body?method:'GET',headers:{'Content-Type':'application/json','X-Study':'1',cookie},body:body?JSON.stringify(body):undefined})
 const creds={username:'student1',password:'sample-for-test'}
 const cookie=async(path,data)=>{
  const r=await req(path,'',data)
  assert.equal(r.status,200)
  assert.match(r.headers.get('set-cookie'),/HttpOnly/)
  return r.headers.get('set-cookie').split(';')[0]
 }
 assert.equal((await req('plan')).status,401)
 const a=await cookie('register',creds)
 assert.equal((await req('register','',creds)).status,409)
 assert.equal((await req('login','',{...creds,password:'wrong-pass'})).status,401)
 const b=await cookie('login',creds)
 const c=await cookie('register',{...creds,username:'student2'})
 const get=async key=>(await req('plan',key)).json()
 const {id,revision}=await get(a)
 const code=await readFile('public/app.js','utf8')
 const planner=await readFile('public/planner.js','utf8')
 const plan=JSON.parse(vm.runInNewContext(code.split('const paths=')[0]+planner+';function ensure(x,m){if(!x)throw Error(m)};JSON.stringify(generate("2027-02-01",3,[{name:"高数",exam:"2027-02-09",time:"09:00",total:6,learned:3,mastery:"一般"}]))'))
 assert.equal(plan.jobs.filter(j=>j.chapter).length,3)
 assert.equal(plan.jobs[0].chapter,4)
 assert.deepEqual(plan.pending,[])
 assert.equal((await get(a)).plan,null)
 plan.plan[0].done=true
 const put=key=>req('plan',key,{id,revision,plan},'PUT')
 assert.equal((await put(c)).status,403)
 const results=await Promise.all([put(a),put(b)])
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
 assert.deepEqual((await get(b)).plan,plan)
 assert.equal((await get(c)).plan,null)
 assert.equal((await req('logout',a,{})).status,200)
 assert.equal((await req('plan',a)).status,401)
 assert.equal((await get(b)).revision,1)
})
