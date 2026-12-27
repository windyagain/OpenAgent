const $=id=>document.getElementById(id),text=$('text'),drawer=$('drawer'),panel=$('body'),log=$('log')
const paths={
 panel:'M3 4h18v16H3Z M9 4v16',plus:'M12 4v16M4 12h16',search:'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
 layers:'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
 gear:'M9 3h6l.7 2.3 2 .9 2.1-.2 2 4-1.8 2 1.8 2-2 4-2.1-.2-2 .9L15 21H9l-.7-2.3-2-.9-2.1.2-2-4L4 12l-1.8-2 2-4 2.1.2 2-.9ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
 model:'M12 2 15 8 22 9 18 15 19 21 12 18 5 21 6 15 2 9 9 8Z M12 2v16M2 9l16 6M22 9 6 15',up:'M12 20V4m-7 7 7-7 7 7',
 compass:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M16 8l-3 6-6 3 3-6z',write:'M14 5H4v15h15V10M10 14l1-4 8-8 3 3-8 8Z',bulb:'M9 18h6 M10 21h4M9 15c0-2-4-3-4-7a7 7 0 0 1 14 0c0 4-4 5-4 7Z',x:'M5 5l14 14M19 5 5 19',
 flow:'M3 3h6v6H3ZM15 15h6v6h-6ZM6 9v6q0 3 3 3h6',copy:'M8 8h12v13H8zM4 16V3h12'
}
function svg(k){
 if(k==='logo')return '<svg viewBox="0 0 60 60">'+Array.from({length:10},(_,i)=>'<path fill="#df5935" transform="rotate('+i*36+' 30 30)" d="M26 20Q22 12 27 2Q34 0 35 6L32 21Z"/>').join('')+'</svg>'
 return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>'
}
document.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=svg(e.dataset.icon))
function el(p,t,v='',c=''){let e=document.createElement(t);e.textContent=v;e.className=c;p.append(e);return e}
function btn(p,v,fn,ic,c){let b=el(p,'button',v,c);if(ic)b.insertAdjacentHTML('afterbegin',svg(ic));b.onclick=fn;return b}
let strategy='balanced',budget=6000,activeJob=null
window.addEventListener('pagehide',()=>{if(activeJob)fetch('/api',{method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'cancel',job:activeJob,user:$('who').value,sid})})})
let data={sessions:[],history:[],memories:[]},busy=false,sid=crypto.randomUUID(),enabled=true
const mobile=()=>innerWidth<=850,side=hide=>document.body.classList.toggle('collapsed',hide)
side(mobile())
$('closeSide').onclick=$('scrim').onclick=()=>side(true)
$('side').onclick=()=>side(false)
function openPanel(name){panel.replaceChildren();drawer.querySelector('h2').textContent=name;if(!drawer.open)drawer.showModal()}
$('dismiss').onclick=()=>drawer.close()
drawer.onclick=e=>{if(e.target===drawer&&e.clientX<drawer.getBoundingClientRect().left)drawer.close()}
function controls(){
 $('send').disabled=busy||!text.value.trim()||!data.ready
 $('mode').disabled=$('who').disabled=$('toggle').disabled=$('new').disabled=busy
 $('toggle').setAttribute('aria-pressed',enabled)
 $('toggle').querySelector('span').textContent=enabled?'记忆已开':'记忆已关'
}
function info(v){$('info').textContent=v}
async function api(op,args={}){
 let r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,user:$('who').value,sid,enabled,...args})})
 let x=await r.json();if(x.error)throw Error(x.error);return x
}
function jump(){$('scroll').scrollTop=$('scroll').scrollHeight}
async function load(id=crypto.randomUUID()){
 if(busy)return
 drawer.close();sid=id;busy=true;controls();if(mobile())side(true)
 try{data=await api('state');text.value='';resize();info(data.ready?'':'请在本机设置 DASHSCOPE_API_KEY 后重启');render()}catch(e){info(e.message)}finally{busy=false;controls()}
}
function render(){
 document.body.classList.toggle('chat',!!data.history.length)
 $('count').textContent=data.memories.length
 document.querySelector('.avatar').textContent=$('who').value.slice(-1)
 $('title').textContent=(data.history[0]?.[1]||'').slice(0,36)
 $('sessions').replaceChildren()
 for(const [id,q] of data.sessions)btn($('sessions'),q,()=>load(id),null,id===sid?'active':'')
 log.replaceChildren()
 for(let [id,q,a] of data.history){
  el(log,'div',q,'question')
  let answer=el(log,'div','','answer')
  answer.innerHTML=DOMPurify.sanitize(marked.parse(a),{ALLOWED_TAGS:['p','b','em','strong','ol','ul','li','code','pre','h1','h2','h3','h4','blockquote','table','th','tr','td','tbody','thead','br','hr','del','a'],ALLOWED_ATTR:['href']})
  answer.querySelectorAll('a').forEach(x=>{x.target='_blank';x.rel='noopener noreferrer'})
  let tools=el(log,'div','','tools')
  btn(tools,'复制',async e=>{let b=e.currentTarget;await navigator.clipboard.writeText(a);b.textContent='已复制'},'copy')
  btn(tools,'查看流程',()=>trace(id),'flow')
  if(data.turn===id){
   if(data.warning)el(tools,'span',data.warning)
   const conflicts=data.changes.filter(v=>v.action==='冲突未覆盖'),saved=data.changes.length-conflicts.length
   if(saved)btn(tools,'已保存 '+saved+' 条记忆',memories,'layers','saved')
   for(const v of conflicts)btn(tools,'保留原值 · '+v.summary+' · 去编辑',()=>memories(v.id),'layers','saved')
   if(!data.warning&&!data.changes.length&&enabled)btn(tools,'未写入新记忆',memories)
   for(let k of data.forget){let r=data.memories.find(m=>m.id===k);if(r)btn(tools,'核对删除 · '+r.value,()=>remove(r),null,'danger')}
  }
  for(const [turn,name] of data.files||[])if(turn===id)downloadButton(log,name)
 }
 jump()
}
function downloadButton(parent,name){
 btn(parent,'↓ 下载 '+name,async()=>{
  try{let r=await api('download',{name}),a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(r.encoded),c=>c.charCodeAt(0))],{type:'application/octet-stream'}))
  a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}catch(e){info(e.message)}
 },null,'artifact')
}
$('capabilities').onclick=()=>{
 openPanel('工具与文件')
 el(panel,'small','当前会话的文件可供模型读取，内容会发送至百炼。')
 let input=el(panel,'input');input.type='file';input.accept='.txt,.md,.csv,.tsv,.json,.pdf,.png,.jpg,.jpeg,.xlsx,.docx,.pptx,.gif,.zip'
 input.onchange=async()=>{let f=input.files[0];if(!f||busy)return
 try{if(f.size>8000000)throw Error('文件超过 8 MB')
 data=await api('upload',{name:f.name,encoded:await new Promise((resolve,reject)=>{let reader=new FileReader();reader.onload=()=>resolve(reader.result.split(",")[1]);reader.onerror=reject;reader.readAsDataURL(f)})})
 drawer.close();text.value+='「'+data.uploaded+'」';resize();text.focus()}catch(e){info(e.message);drawer.close()}}
 for(let [,name] of data.files||[])downloadButton(panel,name)
 el(panel,'h3','对话上下文')
 let sel=el(panel,'select')
 for(let [v,t] of [['balanced','保留约束和摘要'],['recent','只留最近对话'],['summary','历史摘要']])sel.add(new Option(t,v))
 sel.value=strategy;sel.onchange=()=>strategy=sel.value
 let size=el(panel,'select')
 for(let n of [600,2000,6000,12000,24000])size.add(new Option(n+' 字节',n))
 size.value=budget;size.onchange=()=>budget=Number(size.value)
 el(panel,'small','限制历史正文，最多八轮原文。模型实际 Token 数在查看流程中。只读模式关闭长期记忆及外部工具，模型请求仍发往百炼。')
 el(panel,'h3','本地 Skills')
 el(panel,'p',(data.skills||[]).join(' · '))
 el(panel,'small','可直接让助手按任务搜索和安装 Skill。Python 和 Node 脚本在断网容器内执行。')
 for(let item of data.installed||[]){
  const row=el(panel,'article')
  el(row,'b',item.name)
  const link=el(row,'a',item.repo+' · '+item.revision.slice(0,8))
  link.href='https://github.com/'+item.repo+'/tree/'+item.revision
  link.target='_blank';link.rel='noopener noreferrer'
  btn(row,'卸载',async()=>{
   if(busy||!confirm('从当前身份卸载 '+item.name+'？'))return
   try{data=await api('uninstall',{name:item.name});$('capabilities').click()}
   catch(e){el(row,'small',e.message)}
  },null,'danger')
 }
 el(panel,'h3','可用工具')
 for(let [name,desc] of Object.entries(data.tools||{})){let row=el(panel,'article');el(row,'b',name);el(row,'small',desc)}
}
async function trace(turn){
 openPanel('执行流程');el(panel,'small','正在读取本地记录…')
 try{
 let {events}=await api('trace',{turn})
 panel.replaceChildren()
 el(panel,'small',events.length?'仅保存在本机 · 展开查看请求与响应':'旧版会话没有保存执行轨迹')
 for(let e of events){
 if(e.stage==='工具 · browser' && e.result?.snapshot){
   let n=e.result.snapshot
   let d=el(panel,'details')
   el(d,'summary','浏览器第 '+n+' 步 · '+e.result.title)
   el(d,'small',e.result.url)
   d.ontoggle=async()=>{if(!d.open||d.querySelector('img'))return
    try{let r=await api('snapshot',{turn,position:n});let img=el(d,'img');img.style.width='100%';img.src='data:image/jpeg;base64,'+r.image}catch(err){el(d,'p',err.message)}}
 }
 if(e.stage==='工具 · read_page' && e.result?.url){
   let a=el(panel,'a','已读取 · '+e.result.title)
   a.href=e.result.url;a.target='_blank';a.rel='noopener noreferrer'
 }
 if(e.stage==='工具 · install_skill' && e.result?.revision)el(panel,'p','已安装 '+e.result.name+' · '+e.result.revision.slice(0,8))
 if(e.stage?.startsWith('工具 · ') && e.result?.error)el(panel,'small',e.result.error)
 let d=el(panel,'details'),u=e.response?.usage
 el(d,'summary',e.stage+(u?'　'+e.ms+' ms · '+u.total_tokens+' tokens':''))
 el(d,'pre',JSON.stringify(e,null,2))}
 }catch(e){panel.textContent=e.message}
}
async function change(op,args){
 if(busy)return
 try{let r=await api(op,args);data=r;render();memories()}catch(e){el(panel,'p',e.message)}
}
function remove(r){
 openPanel('删除这条记忆？');el(panel,'p',r.value);el(panel,'small','删除后不会再从记忆库召回。历史对话与本机执行记录仍保留。')
 btn(panel,'确认删除',()=>change('delete',{id:r.id}),null,'danger');btn(panel,'取消',memories)
}
function memories(focusId){
 openPanel('记忆 · '+data.memories.length)
 el(panel,'small','以 '+$('who').value+' 的身份保存。可查看来源、修正内容或删除。')
 btn(panel,'添加记忆',()=>{
   openPanel('添加记忆');el(panel,'small','直接保存到当前用户的记忆库。')
   let i=el(panel,'input');i.placeholder='输入想长期保留的信息';i.maxLength=400;i.focus()
   btn(panel,'保存',()=>{if(i.value.trim())change('add',{value:i.value})})
   btn(panel,'取消',memories)
 },'plus')
 if(!data.memories.length)el(panel,'p','还没有保存的记忆。')
 for(let r of data.memories){
 let a=el(panel,'article');el(a,'small',[r.category,r.attribute,r.scope].join(' / '));el(a,'b',r.value);el(a,'small','来源 · '+r.source)
 let ops=el(a,'div','','ops')
 btn(ops,'编辑',()=>{ops.replaceChildren();let i=el(ops,'input');i.value=r.value;i.maxLength=400;i.focus();btn(ops,'保存',()=>change('edit',{id:r.id,value:i.value}));btn(ops,'取消',memories)})
 btn(ops,'删除',()=>remove(r),null,'danger')
 if(r.id===focusId)requestAnimationFrame(()=>{ops.querySelector('button').click();a.scrollIntoView({block:'center'})})
 }
 btn(panel,'导出 Markdown',()=>{let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data.memories.map(r=>'## '+r.category+' / '+r.attribute+' · '+r.scope+'\n\n'+r.value+'\n\n来源 · '+r.source).join('\n\n')],{type:'text/markdown'}));a.download='OpenAgent-memory.md';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)})
}
$('topMem').onclick=$('memBtn').onclick=memories
$('settings').onclick=()=>{openPanel('设置');el(panel,'p','百炼 Qwen Plus · '+(data.ready?'已配置':'缺少密钥'));el(panel,'p','Langfuse · '+(data.monitor?'已配置':'未启用'));el(panel,'small','启用长期记忆时，当前消息、相关对话和候选记忆会发往百炼提取与筛选。关掉后仍会带上当前会话最近八轮。身份切换仅用于本机测试。');btn(panel,'查看记忆',memories,'layers')}
$('search').onclick=()=>{openPanel('搜索最近的对话');let i=el(panel,'input');i.placeholder='输入对话标题';let list=el(panel,'div');(i.oninput=()=>{list.replaceChildren();for(let [id,q] of data.sessions)if(q.toLowerCase().includes(i.value.toLowerCase()))btn(list,q.slice(0,70),()=>load(id))})();i.focus()}
$('toggle').onclick=()=>{enabled=!enabled;controls()}
$('who').onchange=$('new').onclick=()=>load()
function resize(){text.style.height='auto';text.style.height=text.scrollHeight+'px';controls()}
text.oninput=resize
$('send').onclick=async()=>{
 if(busy||!text.value.trim())return
 busy=true;controls();info('');let q=text.value.trim()
 document.body.classList.add('chat');el(log,'div',q,'question');let status=el(log,'div','正在准备…','waiting');text.value='';resize();jump()
 const job=crypto.randomUUID();activeJob=job
 const actions=el(log,'div','','actions'),approval=el(log,'div','','approval')
 let timer,current='',finished=false
 btn(actions,'停止任务',async e=>{e.target.disabled=true;let state=await api('cancel',{job});approval.replaceChildren();status.textContent=state.committing?'任务已进入提交阶段':'正在停止，等待当前调用返回…'})
 async function poll(){
  try{
   const r=await api('progress',{job})
   if(finished||r.cancelled)return
   if(r.events.length)status.textContent=r.events.map(x=>x.stage).slice(-4).join('  →  ')
   const pending=r.pending
   if(current!==(pending?.id||'')){
    current=pending?.id||'';approval.replaceChildren()
    if(pending){
     el(approval,'b','允许执行 '+pending.name+'？')
     el(approval,'pre',JSON.stringify(pending.args,null,2))
     for(const accept of [true,false])btn(approval,accept?'仅允许这一次':'拒绝',async()=>{
      approval.replaceChildren();await api('decide',{job,id:pending.id,accept})})
     jump()
    }
   }
  }catch(err){info(err.message)}
  if(!finished)timer=setTimeout(poll,450)
 }
 timer=setTimeout(poll,300)
 try{data=await api('chat',{text:q,job,mode:$('mode').value,strategy,budget});render()}
 catch(e){if(!text.value)text.value=q;render();info(e.message)}
 finally{activeJob=null;finished=true;clearTimeout(timer);busy=false;resize();text.focus()}
}
text.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('send').click()}}
document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();load()}})
document.querySelectorAll('#ideas button').forEach((b,i)=>b.onclick=()=>{text.value=['帮我规划一次三天的旅行，目的地是','帮我把下面这段话改得更自然、简洁：\n','用一个生活中的例子向我解释'][i];resize();text.focus()})
load()
