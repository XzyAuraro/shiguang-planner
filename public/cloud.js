'use strict'
let account=null, revision=0, dirty=false, sending=false, connecting=false, source=null
let requested=0, fetching=false, conflict=null, retryTimer, connected=false
const draftKey=()=> 'study.pending.'+account.id+'.'+account.username
function draft(val){
 try{if(val)sessionStorage.setItem(draftKey(),JSON.stringify(val));else sessionStorage.removeItem(draftKey())}catch{}
}
async function api(path,method='GET',data){
 const r=await fetch('/api/'+path,{method,cache:'no-store',headers:{'Content-Type':'application/json','X-Study':'1'},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(22000)})
 const out=await r.json()
 if(!r.ok)throw Object.assign(Error(out.error||'请求失败'),{status:r.status})
 return out
}
function authScreen(signup=false,message=''){
 source?.close()
 clearTimeout(retryTimer)
 building=false;origin='';account=null;state=null;historyList=[];dirty=false;conflict=null;connected=false;requested=0
 modal.close()
 document.body.classList.add('guest')
 $('#toast').textContent='';$('nav').innerHTML='';$('#tools').innerHTML=''
 $('#main').innerHTML=`<section class="welcome card">
 <div class="land">${scenery()}<div class="tag">${icon('flag')} 期末复习 · 个人日程</div>
 <h1>每一天，<br>都有清晰的计划。</h1><p>安排学习时间，记录每天的进度。<br>手机和电脑，随时接着学。</p></div>
 <form class="entry"><h2>${signup?'创建个人账号':'欢迎回来'}</h2>
 <p class="hint">${signup?'注册后填写自己的考试日程和章节进度。':'使用同一账号，在不同设备间同步进度。'}</p>
 <label>用户名<input name="username" maxlength="24" minlength="2" required autocomplete="username" placeholder="2–24 个字符，支持中文"></label>
 <label>密码<input name="password" type="password" minlength="8" maxlength="128" autocomplete="${signup?'new':'current'}-password" required placeholder="至少 8 位"></label>
 ${signup?'<label>确认密码<input type="password" name="repeat" required autocomplete="new-password" placeholder="再次输入密码"></label>':''}
 <p role="alert" class="error">${esc(message)}</p>
 <button class="primary">${signup?'注册并创建计划':'登录'}</button>
 <button type="button" id="switchMode" class="link">${signup?'已有账号，去登录':'第一次使用？创建账号'}</button>
 </form></section>`
 $('#switchMode').onclick=()=>authScreen(!signup)
 $('.entry').onsubmit=async e=>{
  e.preventDefault()
  const f=new FormData(e.target),username=f.get('username'),password=f.get('password')
  if(signup&&password!==f.get('repeat')){$('.entry .error').textContent='两次输入的密码不一致。';return}
  const submit=$('.entry .primary')
  submit.disabled=true;$('#switchMode').disabled=true;$('.entry .error').textContent=''
  try{
   await api(signup?'register':'login','POST',{username,password})
   await boot()
  }catch(err){
   if($('.entry')){$('.entry .error').textContent=err.status?err.message:'暂时无法连接，请重试。';submit.disabled=false;$('#switchMode').disabled=false}
  }
 }
}
function statusBar(){
 if(!account)return
 const text=building&&!dirty?'未保存':conflict?'处理冲突':dirty?(sending?'正在同步':'待同步'):connected?'已同步':'重新连接中'
 $('#tools').innerHTML=button('sync',icon(connected&&!dirty&&!conflict?'cloud':'flag',17)+'<span>'+text+'</span>','','saved '+(conflict||dirty&&!sending?'warn':''))+'<i></i>'+ib('settings','settings','设置与账号')
}
function settings(){
 openBox('账号与设置',`<div class="preview"><b>${esc(account.username)}</b><p>${dirty?'仍有修改等待同步。':'在其他设备上登录此账号即可同步学习进度。'}</p></div>`+
 button('share','扫码打开网站 / 分享给同学','grid')+
 (state?button('newPlan','重新制定计划','plus')+button('undo','撤销上一步','undo','btn',historyList.length?'':'disabled'):'')+
 fieldline(state?button('export','导出备份','save'):'',button('import','导入备份','book'))+
 '<input id="file" type="file" accept=".json" hidden><p class="error"></p>'+
 hint('这里可导入个人计划 JSON 备份。考试表格请从创建计划页面导入。')+(state?
 button('routine','查看每日作息','time')+fieldline(button('reset','恢复最初计划','','link'),button('logout','退出账号','','link')):button('logout','退出账号','','link')))
 $('#file').onchange=async e=>{
  try{
   let v=JSON.parse(await e.target.files[0].text())
   if(!v.meta&&state?.meta?.base)v.meta=clone(state.meta)
   verify(v)
   ask('导入备份','导入会替换此账号在所有设备上的计划和进度。',()=>commit(v,'备份已导入'))
  }catch{$('dialog .error').textContent='无法读取备份，请选择拾光计划导出的 JSON 文件。'}
 }
}
function share(){
 openBox('扫码打开拾光计划',`<img class="qr" src="/api/qr" alt="网站二维码"><p class="hint">在手机上登录同一账号即可同步。也可以分享给同学，让他们注册自己的账号。二维码只包含网站地址。</p><input id="address" readonly value="${esc(location.origin)}">${button('copy','复制网址','save','primary')}`)
}
async function logout(){
 if(dirty||sending||conflict){modal.close();if(conflict)chooseVersion();else{toast('仍有修改等待同步，请稍后退出。',false);flush()}return}
 try{await api('logout','POST',{});location.reload()}catch{modal.close();toast('暂时无法退出，请检查网络后重试。',false)}
}
function save(){
 dirty=true
 draft({revision,state})
 statusBar()
 flush()
}
function onFailure(e){
 if(e.status===401||e.status===403){authScreen(false,'请重新登录以继续同步。');return}
 if(e.status===400||e.status===413){toast(e.message,false);return}
 connected=false
 clearTimeout(retryTimer)
 retryTimer=setTimeout(()=>{if(dirty)flush();else pull(true)},5000)
}
function same(a,b){
 if(a===b)return true
 if(!a||!b||typeof a!=='object'||typeof b!=='object')return false
 const keys=Object.keys(a)
 return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]))
}
async function flush(){
 if(!account||sending||!dirty||conflict)return
 const owner=account,local=state
 sending=true;statusBar()
 let next=false
 try{
  const result=await api('plan','PUT',{id:owner.id,revision,plan:local})
  if(account!==owner)return
  revision=result.revision
  dirty=state!==local
  draft(dirty?{revision,state}:null)
  next=dirty
 }catch(e){
  if(account!==owner)return
  if(e.status===409){
   try{
    const other=await api('plan')
    if(other.id!==owner.id){authScreen(false,'当前账号已更换，请重新登录。');return}
    if(same(other.plan,local)){
     revision=other.revision;dirty=state!==local;next=dirty;draft(dirty?{revision,state}:null)
    }else{
     conflict=other
     if(!modal.open)chooseVersion()
    }
   }catch(err){onFailure(err)}
  }else onFailure(e)
 }finally{
  sending=false;statusBar()
  if(next)flush()
  else if(requested>revision&&!dirty)pull()
 }
}
function chooseVersion(){
 if(!conflict)return
 const describe=p=>sum(p.plan.filter(b=>b.done))+' 分钟已学，'+p.pending.length+' 项待安排'
 openBox('两台设备都有修改',hint('另一台设备也保存了修改。请确认要保留的版本，替换后可以撤销。')+
 `<div class="preview">本机 · ${describe(state)}<br>云端 · ${describe(conflict.plan)}</div>`+
 button('useRemote','使用云端版本','cloud','primary')+button('useLocal','保留本机版本并同步','save')+
 button('export','先备份本机版本','','link'))
}
function resolveConflict(local){
 if(!conflict)return
 const remote=conflict;conflict=null
 revision=remote.revision
 historyList=[local?remote.plan:state].filter(Boolean)
 if(local)save()
 else{state=remote.plan;dirty=false;draft(null)}
 modal.close();render()
}
async function pull(force=false){
 if(!account||sending||dirty||fetching||modal.open||(!force&&requested<=revision))return
 const owner=account
 fetching=true
 try{
  const r=await api('plan')
  if(owner!==account)return
  if(r.id!==owner.id){location.reload();return}
  if(r.revision<=revision)return
  requested=Math.max(requested,r.revision)
  if(dirty||modal.open||sending)return
  verify(r.plan)
  if(building&&state)return
  building=false;state=r.plan;revision=r.revision;historyList=[]
  render();toast('已同步其他设备的修改',false)
 }catch(e){onFailure(e)}
 finally{fetching=false;statusBar()}
}
function listen(){
 source?.close()
 source=new EventSource('/api/stream')
 source.onopen=()=>{connected=true;statusBar()}
 source.onmessage=e=>{requested=Math.max(requested,Number(e.data));pull()}
 source.onerror=()=>{
  connected=false;statusBar()
  if(source.readyState===EventSource.CLOSED&&account){
   pull(true)
   setTimeout(()=>{if(account&&source.readyState===EventSource.CLOSED)listen()},6000)
  }
 }
}
async function boot(){
 if(connecting)return
 connecting=true
 try{
  const r=await api('plan')
  if(r.plan)verify(r.plan)
  account={id:r.id,username:r.username};revision=r.revision
  state=r.plan;historyList=[];view=0;building=false
  try{
   const pending=JSON.parse(sessionStorage.getItem(draftKey()))
   if(pending){if(!pending.state.meta&&state?.meta?.base)pending.state.meta=clone(state.meta);verify(pending.state);state=pending.state;revision=pending.revision;dirty=true}
  }catch{}
  document.body.classList.remove('guest')
  render();listen()
  if(dirty)flush()
 }catch(e){authScreen(false,e.status===401?'':'暂时无法载入计划，请稍后重新登录。')}
 finally{connecting=false}
}
modal.addEventListener('close',()=>{if(conflict&&!modal.open)chooseVersion();else pull()})
function resume(){
 if(!account)return
 if(!connected)listen()
 if(dirty)flush()
 else pull(true)
}
window.addEventListener('online',resume)
window.addEventListener('offline',()=>{connected=false;statusBar()})
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=true}})
document.addEventListener('visibilitychange',()=>{if(!document.hidden)resume()})
boot()
