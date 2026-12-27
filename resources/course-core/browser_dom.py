"""browser_dom：页面观察与受限交互（Playwright sync API）。只运行模块内固定的只读脚本，不执行外部传入的 JS。"""
from playwright.sync_api import Error as PWError

SEL = ("a[href], button, input, select, textarea, summary, [role=button], [role=link], "
       "[role=checkbox], [role=tab], [role=menuitem], [role=option], [role=switch]")
BAD_TYPES = {"password", "file", "hidden"}
NON_TEXT = {"checkbox", "radio", "submit", "button", "reset", "image", "range", "color"}
TIMEOUT, MAX_CONTROLS, MAX_TEXT = 3000, 50, 1800

_INFO_JS = """e => {
  const t = s => (s || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
  const tag = e.tagName.toLowerCase(), lab = e.labels && e.labels[0] ? e.labels[0].innerText : '';
  return {tag, type: (e.getAttribute('type') || '').toLowerCase(), role: e.getAttribute('role') || '',
    disabled: !!e.disabled || e.getAttribute('aria-disabled') === 'true', href: t(e.getAttribute('href')),
    label: t(e.getAttribute('aria-label') || lab || e.innerText || e.getAttribute('placeholder') ||
             e.getAttribute('title') || e.getAttribute('alt') ||
             (tag === 'input' && /^(submit|button|reset)$/.test(e.type) ? e.value : '') || e.getAttribute('name')),
    options: tag === 'select' ? [...e.options].slice(0, 20).map(o => t(o.label || o.value)) : null};
}"""


def _drop(h):
    try:
        h.dispose()
    except PWError:
        pass


def _role(i):
    if i["role"]:
        return i["role"]
    if i["tag"] == "input":
        return i["type"] if i["type"] in ("checkbox", "radio") else (
            "button" if i["type"] in NON_TEXT else "textbox")
    return {"a": "link", "select": "combobox", "textarea": "textbox"}.get(i["tag"], "button")


def observe(page, ctx):
    for h in ctx.get("handles", {}).values():
        _drop(h)
    ctx["handles"] = handles = {}
    try:
        text = " ".join(page.inner_text("body", timeout=TIMEOUT).split())[:MAX_TEXT]
    except PWError:
        text = ""
    controls = []
    for el in page.query_selector_all(SEL):
        info = None
        if len(controls) < MAX_CONTROLS:
            try:
                info = el.evaluate(_INFO_JS) if el.is_visible() else None
            except PWError:
                pass
        if (not info or info["type"] in BAD_TYPES or info["disabled"]
                or not (info["label"] or info["tag"] in ("input", "textarea", "select"))):
            _drop(el)
            continue
        cid = len(controls) + 1
        c = {"id": cid, "role": _role(info), "label": info["label"]}
        if info["options"] is not None:
            c["options"] = info["options"]
        if info["tag"] == "a" and info["href"]:
            c["href"] = info["href"]
        controls.append(c)
        handles[cid] = el
    return {"title": page.title(), "url": page.url, "text": text, "controls": controls}


def interact(ctx, action, ref, value=None):
    try:
        h = ctx.get("handles", {})[int(ref)]
    except (KeyError, TypeError, ValueError):
        raise ValueError(f"未知控件 id: {ref!r}") from None
    try:
        info, visible = h.evaluate(_INFO_JS), h.is_visible()
    except PWError as e:
        raise ValueError(f"控件已失效，请重新 observe: {e}") from e
    if not visible or info["disabled"] or info["type"] in BAD_TYPES:
        raise ValueError("控件不可见、已禁用或属于受限类型")
    editable = info["tag"] == "textarea" or (info["tag"] == "input" and info["type"] not in NON_TEXT)
    try:
        if action == "click":
            h.click(timeout=15000)
        elif action == "fill":
            if not editable:
                raise ValueError("该控件不能填写文本")
            h.fill("" if value is None else str(value), timeout=TIMEOUT)
        elif action == "press":
            if value not in (None, "Enter"):
                raise ValueError("press 只支持 Enter")
            h.press("Enter", timeout=TIMEOUT)
        elif action == "select":
            if info["tag"] != "select" or value is None:
                raise ValueError("select 需要下拉框控件和选项值")
            try:
                h.select_option(label=str(value), timeout=TIMEOUT)
            except PWError:
                h.select_option(value=str(value), timeout=TIMEOUT)
        else:
            raise ValueError(f"不支持的操作: {action!r}")
    except PWError as e:
        raise ValueError(f"{action} 失败: {e}") from e
    return None
