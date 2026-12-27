"""OpenAgent 网页正文抽取模块：仅依赖 Python 3.11 标准库。"""
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, urlunsplit
import ipaddress
import re

SKIP = {"script", "style", "noscript", "template", "svg", "canvas", "iframe", "nav", "header", "footer",
        "aside", "form", "button", "select", "textarea", "dialog", "title", "object", "map"}
VOID = {"br", "hr", "img", "input", "meta", "link", "area", "base", "col", "embed", "source", "track", "wbr", "param"}
BLOCK = {"p", "div", "section", "article", "main", "li", "ul", "ol", "dl", "dt", "dd", "tr", "table", "thead",
         "tbody", "tfoot", "caption", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote", "figure", "figcaption"}
AUTO_CLOSE = {"p", "li", "dt", "dd", "tr", "td", "th"}  # 同名标签再次出现时隐式闭合上一个
NOISE = re.compile(r"(^|[\s_-])(nav|navbar|menu|sidebar|footer|breadcrumbs?|cookie|banner|advert|ads?|share|"
                   r"social|related|comments?|popup|modal|subscribe|newsletter)([\s_-]|$)", re.I)


def _public_url(url: str) -> str | None:
    """仅保留公开 http(s) 链接，去掉片段，拒绝内网、本机与带凭据地址。"""
    try:
        p = urlsplit(url)
        p.port  # 非法端口会抛 ValueError
    except ValueError:
        return None
    if p.scheme not in ("http", "https") or not p.hostname or p.username or p.password:
        return None
    host = p.hostname.rstrip(".")
    if host == "localhost" or host.endswith((".localhost", ".local", ".internal", ".lan", ".home.arpa")):
        return None
    try:
        if not ipaddress.ip_address(host).is_global:
            return None
    except ValueError:
        if "." not in host:  # 单标签主机名或十进制 IP 一律视为非公开
            return None
    return urlunsplit((p.scheme, p.netloc.lower(), p.path or "/", p.query, ""))


class _Parser(HTMLParser):
    def __init__(self, base: str):
        super().__init__(convert_charrefs=True)
        self.base, self.stack, self.skip, self.main = base, [], 0, 0
        self.all, self.main_buf, self.title, self.meta_title = [], [], [], ""
        self.links, self.anchor, self.in_title = [], None, False

    def _emit(self, s: str):
        if not self.skip:
            self.all.append(s)
            if self.main:
                self.main_buf.append(s)

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "meta" and a.get("property", "").lower() == "og:title" and not self.meta_title:
            self.meta_title = a.get("content", "").strip()
        if tag in VOID:
            if tag in ("br", "hr"):
                self._emit("\n")
            return
        if tag == "title":
            self.in_title = True
        if tag in AUTO_CLOSE and self.stack and self.stack[-1][0] == tag:
            self._close(tag)
        marks = a.get("class", "") + " " + a.get("id", "")
        noise = (tag in SKIP or "hidden" in a or a.get("aria-hidden") == "true"
                 or "display:none" in a.get("style", "").replace(" ", "").lower()
                 or a.get("role") in ("navigation", "banner", "contentinfo", "complementary")
                 or (tag not in ("html", "body", "main", "article") and bool(NOISE.search(marks))))
        is_main = tag in ("article", "main") or a.get("role") == "main"
        self.stack.append((tag, noise, is_main))
        self.skip += noise
        self.main += is_main
        if tag in BLOCK:
            self._emit("\n")
        if tag == "li":
            self._emit("- ")
        elif tag in ("td", "th"):
            self._emit(" | ")
        elif tag == "a":
            self._end_anchor()  # 处理畸形的嵌套 <a>
            if not self.skip:
                self.anchor = [a.get("href", ""), [], bool(self.main)]

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
        if any(t == tag for t, _, _ in self.stack):  # 无匹配的结束标签直接忽略
            self._close(tag)

    def _close(self, tag):
        while self.stack:
            t, noise, is_main = self.stack.pop()
            if t == "a":
                self._end_anchor()
            if t in BLOCK:
                self._emit("\n")
            self.skip -= noise
            self.main -= is_main
            if t == tag:
                break

    def _end_anchor(self):
        if self.anchor:
            href, parts, in_main = self.anchor
            self.anchor = None
            url, text = _public_url(urljoin(self.base, href.strip())), " ".join("".join(parts).split())
            if url and text:
                self.links.append((in_main, text[:120], url))

    def handle_data(self, data):
        if self.in_title:
            self.title.append(data)
        elif not self.skip:
            data = re.sub(r"\s+", " ", data)
            self._emit(data)
            if self.anchor:
                self.anchor[1].append(data)


def _tidy(parts: list[str]) -> str:
    lines = []
    for raw in "".join(parts).split("\n"):
        line = re.sub(r"^\|\s*", "", " ".join(raw.split()))
        if line in ("-", "|") or (not line and (not lines or not lines[-1])):
            continue
        lines.append(line)
    return "\n".join(lines).strip()


def extract_page(html: str, url: str) -> dict:
    p = _Parser(url)
    try:
        p.feed(html or "")
        p.close()
    except Exception:  # 极端畸形输入时保留已解析部分
        pass
    if p.stack:
        p._close(p.stack[0][0])
    p._end_anchor()
    full, main = _tidy(p.all), _tidy(p.main_buf)
    use_main = main and (len(main) >= 0.6 * len(full) or len(main) >= max(200, 0.25 * len(full)))
    text = main if use_main else full
    title = " ".join("".join(p.title).split()) or p.meta_title or (text.split("\n", 1)[0][:120] if text else "")
    self_url, seen, links = _public_url(url), set(), []
    for _, t, u in sorted(p.links, key=lambda x: not x[0]):  # 正文区域链接优先，排序稳定
        if u != self_url and u not in seen:
            seen.add(u)
            links.append({"title": t, "url": u})
            if len(links) == 12:
                break
    return {"title": title, "text": text, "links": links}
