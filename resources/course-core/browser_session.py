"""Fresh Chrome context for one turn. Only public TLS destinations."""
import select,socket,threading,re
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlsplit
import web_reader

class Tunnel(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_CONNECT(self):
        if not re.fullmatch(r'[a-zA-Z0-9.-]+:443',self.path):
            return self.send_error(403)
        try:
            host=self.path[:-4]
            if host not in self.server.resolved:self.server.resolved[host]=web_reader.address(host).strip('[]')
            ip=self.server.resolved[host]
            upstream=socket.create_connection((ip,443),timeout=7)
        except (OSError,ValueError):
            return self.send_error(403)
        with upstream:
            self.send_response(200)
            self.end_headers()
            pair=[self.connection,upstream]
            try:
                while ready:=select.select(pair,[],[],30)[0]:
                    for src in ready:
                        data=src.recv(65536)
                        if not data:return
                        pair[1-pair.index(src)].sendall(data)
            except OSError:return

def close(ctx):
    for key,method in [('chrome','close'),('pw','stop'),('tunnel','shutdown'),('tunnel','server_close')]:
        if key in ctx:
            try:getattr(ctx[key],method)()
            except Exception:pass
    for k in ('chrome','pw','tunnel','page','handles'):ctx.pop(k,None)

def start(ctx):
    from playwright.sync_api import sync_playwright
    srv=ctx['tunnel']=ThreadingHTTPServer(('127.0.0.1',0),Tunnel)
    srv.resolved={}
    threading.Thread(target=srv.serve_forever,daemon=True).start()
    pw=ctx['pw']=sync_playwright().start()
    browser=ctx['chrome']=pw.chromium.launch(channel='chrome',headless=True,chromium_sandbox=True,
        proxy={'server':'http://127.0.0.1:'+str(srv.server_port),'bypass':'<-loopback>'},
        args=['--disable-quic','--disable-background-networking','--force-webrtc-ip-handling-policy=disable_non_proxied_udp'])
    bc=browser.new_context(locale='zh-CN',accept_downloads=False,service_workers='block',viewport={'width':1280,'height':800})
    def route(r):
        req=r.request
        if req.method not in ('GET','HEAD') or not req.url.startswith('https://') or req.resource_type in ('media','font'):
            return r.abort()
        r.continue_()
    pending=set()
    ctx['pending']=pending
    bc.on('request',lambda r:pending.add(r) if r.resource_type in ('script','document','xhr','fetch') else None)
    bc.on('requestfinished',lambda r: pending.discard(r))
    bc.on('requestfailed',lambda r: pending.discard(r))
    bc.route('**/*',route)
    bc.route_web_socket('**/*',lambda s:s.close())
    ctx['page']=bc.new_page()
    ctx['page'].set_default_timeout(5000)

def act(ctx,action,ref,value):
    from browser_dom import interact,observe
    from playwright.sync_api import Error
    try:
        if action=='open':
            u=urlsplit(value)
            if u.scheme!='https' or not u.hostname or u.username or u.port not in (None,443):raise ValueError('仅可打开公开 HTTPS 页面')
            web_reader.address(u.hostname)
            if 'page' not in ctx:
                try:start(ctx)
                except Exception:
                    close(ctx)
                    raise
            ctx['page'].goto(value,wait_until='commit',timeout=25000)
        elif 'page' not in ctx:raise ValueError('请先 open')
        elif action=='back':ctx['page'].go_back(wait_until='domcontentloaded')
        elif action=='scroll':ctx['page'].mouse.wheel(0,650)
        elif action!='observe':
            interact(ctx,action,ref,value or None)
        page=ctx['page']
        try:page.wait_for_load_state('load',timeout=15000)
        except Error:pass
        if action in ('observe','press','click','open'):
            try:page.wait_for_load_state('networkidle',timeout=8000)
            except Error:pass
        for _ in range(80):
            if not ctx['pending']:break
            page.wait_for_timeout(350)
        page.wait_for_timeout(950)
        if len(page.context.pages)>1 and page.context.pages[-1]!=page:
            page=ctx['page']=page.context.pages[-1]
        result=observe(page,ctx)
        result['pending_requests']=len(ctx['pending'])
        if ctx['pending']:result['note']='仍在加载，若缺少结果，请 observe 等待，不要猜测。'
        ctx.setdefault('shots',[]).append(page.screenshot(type='jpeg',quality=65,timeout=4000))
        result['snapshot']=len(ctx['shots'])
        return result
    except Error as exc:raise ValueError(str(exc)[:180]) from exc
