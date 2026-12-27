from core import connect,run,cap,pack,memory
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
import execution,time,base64,os,contextlib,sys,json,re,threading,monitor,urllib.error
os.chdir(Path(__file__).resolve().parent)
PORT=int(sys.argv[1]) if __name__=='__main__' and len(sys.argv)>1 else 4378
lock=threading.Lock()

jobs={}
registry=threading.Lock()

def dispatch(db,x,job=None):
    user,sid,op=x['user'],x['sid'],x['op']
    if user not in ('小林','小周') or not re.fullmatch('[a-z0-9-]{1,50}',sid):raise ValueError()
    out={}
    if op=='chat':
        if not x['text'].strip() or len(x['text'])>10000:raise ValueError()
        out=run(db,user,sid,x['text'],x['enabled'] is True,job=job,budget=int(x.get('budget',6000)),strategy=x.get('strategy','balanced'))
        log=out.pop('trace')
        if job and job.mode!='readonly':job.metrics=log
    elif op=='snapshot':
        row=db.execute('SELECT image FROM snapshots JOIN turns ON turns.rowid=snapshots.turn WHERE turn=? AND position=? AND user=? AND sid=?',(x['turn'],x['position'],user,sid)).fetchone()
        if not row:raise ValueError()
        return dict(image=base64.b64encode(row[0]).decode())
    elif op=='trace':
        row=db.execute('SELECT events FROM traces JOIN turns ON turns.rowid=traces.turn WHERE turn=? AND user=? AND sid=?',(x['turn'],user,sid)).fetchone()
        return dict(events=json.loads(row[0]) if row else [])
    elif op=='delete':out['deleted']=memory.delete(db,user,x['id'])
    elif op=='add':
        val=x['value'].strip()
        if not 0<len(val)<=400:raise ValueError()
        db.execute("INSERT INTO facts(user,category,attribute,scope,value,source) VALUES(?,?,?,?,?,?)",
                   (user,'个人笔记','手动记录','全局',val,val))
    elif op=='edit':
        val=x['value'].strip()
        if not 0<len(val)<=400:raise ValueError()
        db.execute("UPDATE facts SET value=?,source=?,vector=NULL,updated=CURRENT_TIMESTAMP WHERE user=? AND id=? AND deleted=0",(val,'手动修改',user,x['id']))
    elif op=='uninstall':
        db.execute('DELETE FROM skill_packs WHERE user=? AND name=?',(user,x['name']))
    elif op=='download':
        return dict(encoded=base64.b64encode(cap.path_for(x,x['name']).read_bytes()).decode())
    elif op=='upload':
        x['created']=[]
        f=cap.save_bytes(x,x['name'],base64.b64decode(x['encoded'],validate=True)) if 'encoded' in x else cap.write_file(x,x['name'],x['content'])
        db.execute('INSERT INTO files VALUES(?,?,?,?)',(user,sid,0,f['name']))
        out['uploaded']=f['name']

    elif op!='state':raise ValueError()
    sessions=db.execute("""SELECT sid,(SELECT question FROM turns t WHERE t.sid=a.sid AND t.user=a.user ORDER BY rowid LIMIT 1)
        FROM turns a WHERE user=? GROUP BY sid ORDER BY MAX(a.rowid) DESC LIMIT 100""",(user,)).fetchall()
    history=db.execute('SELECT rowid,question,answer FROM turns WHERE user=? AND sid=? ORDER BY rowid',(user,sid)).fetchall()
    out.update(files=db.execute('SELECT turn,name FROM files WHERE user=? AND sid=?',(user,sid)).fetchall(),
               tools={k:v[0]['function']['description'] for k,v in cap.REGISTRY.items()},
               installed=cap.skill_store.installed(db,user),skills=list(cap.catalog()),memories=memory.list_mem(db,user),sessions=sessions,history=history,ready=bool(os.getenv('DASHSCOPE_API_KEY')),monitor=monitor.enabled)
    return out

def transact(db,x,job):
    x['created']=[]
    try:
        with db:
            if job:job.check()
            return dispatch(db,x,job)
    except Exception:
        for path in getattr(job,'created',x['created']):
            path.unlink(missing_ok=True)
        raise

class App(BaseHTTPRequestHandler):
    def send(self,data,mime='application/json',status=200):
        body=data if isinstance(data,bytes) else pack(data).encode()
        self.send_response(status)
        self.send_header('Content-Type',mime+'; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'")
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def valid(self):
        return self.headers.get('Host') in [f'{x}:{PORT}' for x in ('localhost','127.0.0.1')]
    def do_GET(self):
        if not self.valid():return self.send_error(403)
        name=self.path[1:] or 'index.html'
        if name not in ['index.html','app.js','style.css','purify.min.js','marked.min.js']:return self.send_error(404)
        self.send((Path('web')/name).read_bytes(),{'js':'application/javascript','css':'text/css','html':'text/html'}[name.split('.')[-1]])
    def do_POST(self):
        if not self.valid() or self.path!='/api' or self.headers.get('Content-Type')!='application/json' or self.headers.get('Origin','http://'+self.headers['Host'])!='http://'+self.headers['Host']:
            return self.send_error(403)
        try:
            n=int(self.headers['Content-Length'])
            if not 0<n<=11000000:raise ValueError()
            x=json.loads(self.rfile.read(n))
            op=x.get('op')
            key=x.get('job','')
            if op in ('progress','cancel','decide'):
                with registry:job=jobs.get(key)
                return self.send(job.control(x) if job else dict(events=[],pending=None))
            job=None
            if op=='chat':
                if not re.fullmatch('[a-f0-9-]{32,40}',key):raise ValueError()
                with registry:
                    for k in list(jobs):
                        if jobs[k].done and time.monotonic()>jobs[k].deadline:del jobs[k]
                    if key in jobs:raise ValueError()
                    jobs[key]=job=execution.Job(x)
            try:
                with lock,contextlib.closing(connect()) as db:
                    out=transact(db,x,job)
                if job and hasattr(job,'metrics'):
                    try:monitor.submit(job.metrics)
                    except Exception:pass
                    del job.metrics
            finally:
                if job:
                    with job.lock:job.done=True
        except execution.TimedOut:return self.send(dict(error='任务超时，未提交本轮对话。'))
        except execution.Cancelled:return self.send(dict(error='已取消，未提交本轮对话。'))
        except KeyError:return self.send(dict(error='参数不完整。'),400)

        except urllib.error.HTTPError as e:self.send({'error':f'百炼请求失败（{e.code}），本次写入已回滚。'},502)
        except Exception as e:self.send({'error':'操作未完成，本次写入已回滚。'+type(e).__name__},400)
        else:self.send(out)
if __name__=='__main__':
    ThreadingHTTPServer(('127.0.0.1',PORT),App).serve_forever()
