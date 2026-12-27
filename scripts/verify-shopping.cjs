const {_electron:electron}=require('@playwright/test')
const http=require('node:http')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const assert=require('node:assert/strict')
const products=[['青岚','无线静音机械键盘',279],['秋棠','无线静音机械键盘',379],['雪松','无线静音机械键盘',459],['橙光','有线机械键盘',189],['银杉','无线静音机械键盘',629]]
async function main(){
  const visits = new Set()
  const server=http.createServer((req,res)=>{
    res.setHeader('Content-Type','text/html; charset=utf-8')
    const i=Number(req.url.match(/^\/p\/(\d)$/)?.[1] ?? -1)
    if(i>=0 && products[i]){visits.add(i);const [name,type,price]=products[i];return res.end('<title>'+name+'</title><h1>'+name+'</h1><p>'+type+'，价格 '+price+' 元</p>')}
    res.end('<title>键盘目录</title><h1>键盘目录</h1>'+products.map(([n,t,p],i)=>'<p><a target="_blank" href="/p/'+i+'">'+n+'</a> '+t+' '+p+'元</p>').join(''))
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const origin='127.0.0.1:'+server.address().port
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'openagent-shop-'))
  const app=await electron.launch({args:['.'],env:{...process.env,OPENAGENT_TEST:'1',OPENAGENT_ALLOW_HOSTS:origin,OPENAGENT_DATA_DIR:data}})
  try{
    await app.firstWindow()
    let win
    for(let i=0;i<100&&!win;i++){win=app.windows().find(p=>p.url().includes('renderer'));if(!win)await new Promise(r=>setTimeout(r,100))}
    await win.click('#toggleBrowser')
    await win.fill('#address','http://'+origin)
    await win.press('#address','Enter')
    await win.waitForSelector('#controlPage')
    await win.click('#controlPage')
    await win.click('#toggle')
    await win.fill('#text','从当前目录找三款500元以内的无线静音机械键盘。请分别打开三款的商品详情页核对，再用表格列出型号和价格。')
    await win.click('#send')
    await win.waitForSelector('.answer',{timeout:180000})
    const answer=await win.locator('.answer').last().innerText()
    console.log(answer,'详情页访问',Array.from(visits))
    for(const [n,,p] of products.slice(0,3)) assert(answer.includes(n)&&answer.includes(String(p)))
    for(const id of [0,1,2])assert(visits.has(id),'详情页未实际打开 '+id)
  }finally{await app.close();server.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
