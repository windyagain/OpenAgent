"""Build dependency-only images, then execute revision-pinned scripts offline."""
import ast, hashlib, json, os, re, subprocess, tempfile, uuid
from pathlib import Path
from urllib.parse import quote
import skill_store

PACKAGES={'PIL':'Pillow','yaml':'PyYAML','bs4':'beautifulsoup4','cv2':'opencv-python-headless','fitz':'PyMuPDF','docx':'python-docx','pptx':'python-pptx','sklearn':'scikit-learn'}
COMMON=set('pypdf pdfplumber reportlab pandas numpy scipy lxml openpyxl requests pdf2image defusedxml matplotlib imageio imageio_ffmpeg python_dateutil jinja2 cairosvg fontTools pymupdf xlsxwriter pikepdf'.split())
EXT={'.py','.js','.mjs','.cjs'}
def sources(ctx,name):
    builtin=Path(__file__).resolve().parent/'skills'
    if re.fullmatch(r'[a-zA-Z0-9_-]+',name) and (builtin/name/'SKILL.md').is_file():
        root=builtin/name
        return root,[str(p.relative_to(root)) for p in root.rglob('*') if p.is_file() and p.resolve().is_relative_to(root)]
    item=next((r for r in skill_store.installed(ctx['db'],ctx['user']) if r['name']==name),None)
    if not item:raise ValueError('先安装该技能')
    rev=item['revision']
    repo=item['repo']
    root=Path(__file__).resolve().parent/'.packages'/rev/name
    manifest=root/'manifest.json'
    if manifest.is_file():return root,json.loads(manifest.read_text())
    tree=json.loads(skill_store.download(f'https://api.github.com/repos/{repo}/git/trees/{rev}?recursive=1',6000000))
    paths=[Path(i['path']) for i in tree['tree'] if i.get('mode') in ('100644','100755') and i.get('size',0)<300000 and '..' not in Path(i['path']).parts and not i['path'].startswith('/')]
    main=min((p for p in paths if p.name=='SKILL.md' and (p.parent.name==name or len(p.parts)==1)),key=lambda p:(p.parent.name!=name,len(p.parts),str(p)))
    files=[p for p in paths if main.parent in p.parents and (p.suffix in EXT or p.name in ('requirements.txt','package.json'))]
    if len(files)>65:raise ValueError('脚本包文件过多')
    root.mkdir(parents=True,exist_ok=True)
    def fetch(p):
        dest=root/p.relative_to(main.parent)
        dest.parent.mkdir(parents=True,exist_ok=True)
        dest.write_text(skill_store.download(f'https://raw.githubusercontent.com/{repo}/{rev}/'+quote(str(p)),300000))
        return str(dest.relative_to(root))
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(5) as pool: keys=list(pool.map(fetch,files))
    manifest.write_text(json.dumps(keys))
    return root,keys

def describe(ctx,name):
    root,keys=sources(ctx,name)
    return dict(scripts=[k for k in keys if Path(k).suffix in EXT],manifests=[k for k in keys if k.endswith(('requirements.txt','package.json'))])

def dependencies(root,keys,entry):
    py=entry.endswith('.py')
    deps=[]
    for k in keys:
        if k not in ('requirements.txt','package.json',str(Path(entry).parent/('requirements.txt' if py else 'package.json'))):continue
        if py and k.endswith('requirements.txt'):
            for line in (root/k).read_text().splitlines():
                line=line.split('#')[0].strip()
                if not line:continue
                if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]*(?:\[[\w,.-]+\])?(?:\s*(?:==|>=|<=|~=|>|<)[\d.\w+-]+(?:,[<>=!~.\w-]+)*)?',line):raise ValueError('不支持该 requirements 声明')
                deps.append(line.replace(' ',''))
        if not py and k.endswith('package.json'):
            for n,v in json.loads((root/k).read_text()).get('dependencies',{}).items():
                if not re.fullmatch(r'(?:@[\w.-]+/)?[\w.-]+',n) or n.startswith('-') or not re.fullmatch(r'[~^*0-9][\w.*+-]*',v):raise ValueError('不支持该 npm 声明')
                deps.append(n+'@'+v)
    if py:
        names=set()
        for node in ast.walk(ast.parse((root/entry).read_text())):
            if isinstance(node,ast.Import):names.update(x.name.split('.')[0] for x in node.names)
            if isinstance(node,ast.ImportFrom) and node.module:names.add(node.module.split('.')[0])
        for n in sorted(names):
            pkg=PACKAGES.get(n,n)
            if (n in PACKAGES or n in COMMON) and not any(re.split('[<>=~\\[]',x)[0].lower()==pkg.lower() for x in deps):deps.append(pkg)
    return sorted(set(deps))

def execute(ctx,name,entry,args,inputs):
    import capabilities as cap
    root,keys=sources(ctx,name)
    if entry not in keys or Path(entry).suffix not in EXT:raise ValueError('请从 skill_scripts 列表选择入口')
    if not all(isinstance(v,list) and len(v)<=32 and all(isinstance(s,str) and len(s)<1000 for s in v) for v in (args,inputs)):raise ValueError('参数和输入文件须为字符串数组')
    py=entry.endswith('.py')
    deps=dependencies(root,keys,entry)
    base='python:3.12-slim' if py else 'node:22-slim'
    image=base
    if deps:
        image='openagent-deps:'+hashlib.sha256(json.dumps([base,deps]).encode()).hexdigest()[:24]
        if subprocess.run(['docker','image','inspect',image],capture_output=True).returncode:
            install=['python','-m','pip','install','--no-cache-dir','--only-binary=:all:'] if py else ['npm','install','--ignore-scripts','--no-audit','--no-fund','--prefix','/opt/deps']
            recipe='FROM '+base+'\nRUN '+json.dumps(install+deps)+'\n'
            r=subprocess.run(['docker','build','--network=default','-t',image,'-'],input=recipe,env=dict(os.environ,DOCKER_BUILDKIT="0"),text=True,capture_output=True,timeout=200)
            if r.returncode:raise ValueError('依赖安装失败 '+r.stderr[-150:])
    with tempfile.TemporaryDirectory(dir=root.parent) as temp:
        work=Path(temp).resolve()
        work.chmod(0o777)
        for f in inputs:
            p=cap.path_for(ctx,f)
            (work/f).write_bytes(p.read_bytes())
        cid='openagent-'+uuid.uuid4().hex
        cmd=['docker','run','--rm','--name',cid,'--network=none','--cap-drop=ALL','--security-opt=no-new-privileges','--read-only','--tmpfs','/tmp:size=64m','--user','65534:65534','--pids-limit=48','--cpus=1','--memory=512m','--ulimit','fsize=10485760:10485760','-v',str(root)+':/skill:ro','-v',str(work)+':/work','-w','/work','-e','NODE_PATH=/opt/deps/node_modules','-e','PYTHONPATH=/skill',image,'python' if py else 'node','/skill/'+entry,*args]
        with tempfile.TemporaryFile() as log:
            try:r=subprocess.run(cmd,stdout=log,stderr=log,timeout=45)
            except subprocess.TimeoutExpired:
                subprocess.run(['docker','rm','-f',cid],capture_output=True,timeout=10)
                raise ValueError('脚本超时')
            log.seek(0)
            result=dict(exit_code=r.returncode,output=log.read(5000).decode(errors='replace'),dependencies=deps,files=[])
        if not r.returncode:
            for p in work.iterdir():
                if p.name in inputs or p.is_symlink() or not p.is_file():continue
                if p.stat().st_size>8000000 or len(result['files'])>=8:raise ValueError('输出过大')
                result['files'].append(cap.save_bytes(ctx,p.name,p.read_bytes()))
        return result
