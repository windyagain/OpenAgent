import ipaddress
import json
import socket
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urljoin,urlsplit,urlunsplit,quote
from urllib.request import urlopen

def address(host):
    try:ips=[ipaddress.ip_address(host)]
    except ValueError:
        ips=[ipaddress.ip_address(i[4][0]) for i in socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)]
        if any(ip in ipaddress.ip_network('198.18.0.0/15') for ip in ips):
            with urlopen('https://dns.google/resolve?type=A&name='+quote(host,safe=''),timeout=6) as r:
                ips=[ipaddress.ip_address(a['data']) for a in json.load(r).get('Answer',[]) if a['type']==1]
    if not ips or not all(ip.is_global and not ip.is_multicast and not ip.is_reserved for ip in ips):
        raise ValueError('仅可读取公开网页')
    ip=min(ips,key=lambda i:i.version)
    return str(ip) if ip.version==4 else '['+str(ip)+']'

def read(target):
    from page_extract import extract_page
    for _ in range(4):
        u=urlsplit(target)
        if u.scheme not in ('http','https') or not u.hostname or u.username is not None or u.port not in (None,80,443):
            raise ValueError('仅支持 HTTP 和 HTTPS 标准端口')
        host=u.hostname.encode('idna').decode()
        if not all(c.isalnum() or c in '.-' for c in host):raise ValueError('无效域名')
        port=u.port or (443 if u.scheme=='https' else 80)
        ip=address(host)
        target=urlunsplit((u.scheme,host+':'+str(port) if u.port else host,quote(u.path,safe='/%:@+;='),quote(u.query,safe='%=&+/:?,;@'),''))
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'page'
            r=subprocess.run(['curl','-q','--silent','--globoff','--noproxy','*','--proto','=http,https',
               '--max-time','13','--max-filesize','2000000','--resolve',f'{host}:{port}:{ip}',
               '-A','OpenAgent/1.0','-o',str(path),'-w','%{json}',target],capture_output=True,timeout=16)
            if r.returncode:raise ValueError('网页无法访问或大于 2 MB，换一个来源')
            meta=json.loads(r.stdout)
            if meta['redirect_url']:
                target=urljoin(target,meta['redirect_url'])
                continue
            if meta['http_code']!=200:raise ValueError('页面 HTTP '+str(meta['http_code']))
            mime=(meta['content_type'] or '').lower()
            if not mime.startswith(('text/html','text/plain','application/xhtml+xml','text/markdown')):raise ValueError('暂不支持该网页格式')
            raw=path.read_bytes()
        try:text=raw.decode('utf-8-sig')
        except UnicodeError:text=raw.decode('gb18030','replace')
        page=extract_page(text,target) if 'html' in mime else dict(title=host,text=text,links=[])
        if len(page['text'].strip())<40:raise ValueError('无法提取足够正文，请更换来源')
        return dict(page,url=target)
    raise ValueError('跳转过多')
