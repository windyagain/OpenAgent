// Exercise the packaged executable as a normal app. CDP is enabled only for this isolated test launch.
const {chromium}=require('@playwright/test')
const {spawn}=require('node:child_process')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function launch(){
 const base=process.env.OPENAGENT_DOCKER_CHECK === '1' ? path.join(os.homedir(),'Library/Caches/OpenAgent-QA') : os.tmpdir()
 fs.mkdirSync(base,{recursive:true,mode:0o700})
 const data=fs.mkdtempSync(path.join(base,'openagent-verify-'))
 const binary=process.env.OPENAGENT_TEST_BINARY || require('electron')
 const proc=spawn(binary,[...(process.env.OPENAGENT_TEST_BINARY?[]:['.']),'--remote-debugging-port=0'],{
   env:{...process.env,OPENAGENT_DATA_DIR:data},stdio:'ignore'})
 let browser
 try{
   const portFile=path.join(data,'DevToolsActivePort')
   for(let i=0;i<200 && !fs.existsSync(portFile);i++)await sleep(100)
   const port=fs.readFileSync(portFile,'utf8').split('\n')[0]
   browser=await chromium.connectOverCDP('http://127.0.0.1:'+port)
   const pages=()=>browser.contexts().flatMap(c=>c.pages())
   async function pageWhere(predicate){
     for(let i=0;i<200;i++){const p=pages().find(predicate);if(p)return p;await sleep(100)}
     throw Error('未能打开目标窗口')
   }
   const win=await pageWhere(p=>p.url().includes('/dist/renderer/index.html'))
   await win.waitForSelector('#text')
   return {win,pages,pageWhere,data,close:async()=>{
     await browser.close()
     if(proc.exitCode===null && proc.signalCode===null) {
       const exited=new Promise(resolve=>proc.once('exit',resolve))
       proc.kill()
       await Promise.race([exited,sleep(2000)])
       if(proc.exitCode===null && proc.signalCode===null) proc.kill('SIGKILL')
       await exited
     }
     fs.rmSync(data,{recursive:true,force:true})
   }}
 }catch(e){proc.kill();throw e}
}
module.exports={launch}
