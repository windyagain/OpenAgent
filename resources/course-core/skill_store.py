"""Per-user, revision-pinned instruction packs. No subprocess or import hooks."""
import json
import re
from urllib.parse import quote
from urllib.request import urlopen
from pathlib import PurePosixPath

def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS skill_packs(
        user TEXT, name TEXT, repo TEXT, revision TEXT, docs TEXT,
        installed TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user,name))""")

def installed(db,user):
    return [dict(name=n,repo=r,revision=v,installed=t) for n,r,v,t in db.execute(
        'SELECT name,repo,revision,installed FROM skill_packs WHERE user=? ORDER BY name',(user,))]

def get(ctx,name):
    row=ctx['db'].execute('SELECT docs FROM skill_packs WHERE user=? AND name=?',(ctx['user'],name)).fetchone()
    if not row:raise ValueError('未安装该技能')
    return json.loads(row[0])

def download(target,limit):
    with urlopen(target,timeout=14) as r:
        data=r.read(limit+1)
    if len(data)>limit:raise ValueError('技能目录或文档超出大小上限')
    return data.decode('utf-8-sig')

def install(ctx,identifier):
    if identifier not in ctx.get('candidates',set()):raise ValueError('请先使用 find_skills 搜索并传入本轮返回的完整 id')
    parts=identifier.split('/')
    if len(parts)!=3 or not all(re.fullmatch(r'[A-Za-z0-9_-][\w.-]{0,99}',p,re.ASCII) for p in parts):
        raise ValueError('无效的仓库或技能名称')
    owner,repo,name=parts
    source=owner+'/'+repo
    db,user=ctx['db'],ctx['user']
    for item in installed(db,user):
        if item['name']==name:
            if item['repo']!=source:raise ValueError('同名技能已存在，未覆盖')
            return dict(**item,status='already_installed')
    tree=json.loads(download(f'https://api.github.com/repos/{source}/git/trees/HEAD?recursive=1',6000000))
    rev=tree['sha']
    if not re.fullmatch('[0-9a-f]{40}',rev):raise ValueError('未能确认仓库版本')
    files={PurePosixPath(i['path']):i for i in tree['tree'] if i.get('mode') in ('100644','100755') and '..' not in i['path'].split('/')}
    choices=[p for p in files if p.name=='SKILL.md' and (p.parent.name==name or len(p.parts)==1)]
    if not choices:raise ValueError('仓库内没有匹配的 SKILL.md，请选择其他来源')
    main=min(choices,key=lambda p:(p.parent.name!=name,len(p.parts),str(p)))
    docs={}
    skipped=[]
    for path in [main]+sorted(p for p in files if p!=main and main.parent in p.parents):
        key=str(path.relative_to(main.parent))
        if path.suffix.lower() not in ('.md','.txt') or len(docs)>=15 or files[path].get('size',0)>100000:
            skipped.append(key)
            continue
        text=download(f'https://raw.githubusercontent.com/{source}/{rev}/'+quote(str(path)),100000)
        if not docs and not re.search(r'^name:\s*["\x27]?'+re.escape(name)+r'["\x27]?\s*$',text,re.M):
            raise ValueError('SKILL.md 声明的技能名称不匹配')
        docs[key]=text
    if 'SKILL.md' not in docs:raise ValueError('缺少可读的技能说明')
    db.execute('INSERT INTO skill_packs(user,name,repo,revision,docs) VALUES (?,?,?,?,?)',
               (user,name,source,rev,json.dumps(docs,ensure_ascii=False)))
    return dict(status='installed',name=name,repo=source,revision=rev,documents=list(docs),
                excluded=skipped[:12],mode='已安装说明，调用 skill_scripts 查看可用脚本，执行时安装依赖')
