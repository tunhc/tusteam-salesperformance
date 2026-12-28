#!/usr/bin/env python3
"""Build supabase_kb_hub.sql: every Knowledge Hub handbook, the glossary and the Q&A as
searchable kb_articles rows for the "Hỏi AI" chat.

Each handbook is cut into one row per chapter / section (<section id=…>), long sections into
their <h3> sub-sections, so the chat reads only the part it needs and can link straight to it
(handbooks.html?id=<hub>&doc=<doc>#<anchor>). The glossary (TERMS) and the Q&A (QA) are read
from portal.js. Re-run after editing a handbook, then paste the SQL into the SQL Editor:

    python3 tools/build_kb.py            # writes sql/supabase_kb_hub.sql

Only standard library. born-to-run.html is left out: supabase_kb.sql keeps its hand-checked
article (slug 'born-to-run').
"""
import html
import json
import re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# file, hub id, doc id, handbook (hub) title, document title, tags shared by every section
DOCS = [
    ("channel-vendor-vs-seller.html", "channels", "avc-asc", "Channels", "Vendor Central (1P) vs Seller Central (3P)",
     ["channels", "vendor central", "seller central", "1p", "3p", "avc", "asc", "fba", "fbm", "di", "df", "avn", "trade terms"]),
    ("promotion-handbook.html", "promotion", "promo", "Promotion", "Amazon Promotion 1P & 3P",
     ["promotion", "promo", "deal", "coupon", "lightning deal", "best deal", "prime day", "pbdd", "bfcm", "reference price", "stacking", "co-op"]),
    ("advertising-handbook.html", "advertising", "ads", "Advertising", "Hiểu về Amazon Advertising",
     ["advertising", "ads", "ppc", "acos", "tacos", "roas", "cpc", "bid", "sponsored products", "sponsored brands", "sponsored display", "placement", "brand defense", "sqp", "amc"]),
    ("listing-content-framework.html", "listing", "listing", "Listing content", "Listing Content Framework v2",
     ["listing", "content", "title", "bullet", "a+", "image", "keyword", "backend", "cosmo", "rufus", "variation", "vine", "review", "black keywords"]),
    ("product-lifecycle.html", "channels", "lifecycle", "Channels", "Product Lifecycle & Withdrawal",
     ["lifecycle", "vòng đời", "npd", "normal", "decline", "withdrawal", "obsoleted", "inactived", "turnkey", "introduction",
      "withdrawal workflow", "inventory matrix", "inventory scenario matrix", "permanently unavailable", "available", "vendor code",
      "ds", "wh", "di", "int", "listing active", "ngừng kinh doanh", "xả tồn", "clear tồn"]),
    ("eta-sellable.html", "inventory", "eta", "Inventory", "Incoming Tracker & ETA Sellable",
     ["inventory", "incoming", "eta", "sellable", "pending po", "fifo", "delay", "container", "cds", "lead time"]),
]
MAX_CHARS = 7000          # a longer section is split at its <h3> sub-sections
SKIP_HEADINGS = re.compile(r"^\s*Nguồn trích dẫn", re.I)   # citation lists: noise for search


class Node:
    def __init__(self, tag, attrs, parent):
        self.tag, self.attrs, self.parent, self.kids = tag, dict(attrs), parent, []


VOID = {"br", "img", "hr", "input", "meta", "link", "source", "col", "wbr"}


class Tree(HTMLParser):
    """Minimal DOM: enough to walk sections, headings, lists and tables."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root", [], None)
        self.cur = self.root

    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs, self.cur)
        self.cur.kids.append(n)
        if tag not in VOID:
            self.cur = n

    def handle_endtag(self, tag):
        n = self.cur
        while n is not self.root and n.tag != tag:
            n = n.parent
        if n is not self.root:
            self.cur = n.parent

    def handle_data(self, data):
        self.cur.kids.append(data)


def text(n):
    if isinstance(n, str):
        return n
    if n.tag in ("script", "style", "svg", "button", "nav"):
        return ""
    if n.tag == "br":
        return " "
    return "".join(text(k) for k in n.kids)


def clean(s):
    return re.sub(r"\s+", " ", s).strip()


def to_md(n, out):
    """Light markdown: headings, paragraphs, list items, table rows."""
    if isinstance(n, str):
        t = clean(n)
        if t:
            out.append(("inline", t))
        return
    tag = n.tag
    if tag in ("script", "style", "svg", "button", "nav", "img", "figure") or "hidden-print" in n.attrs.get("class", ""):
        if tag == "figure":
            cap = [k for k in n.kids if not isinstance(k, str) and k.tag == "figcaption"]
            if cap:
                out.append(("block", "_Hình: " + clean(text(cap[0])) + "_"))
        return
    if tag in ("h1", "h2", "h3", "h4", "h5"):
        out.append(("block", "#" * min(int(tag[1]) + 1, 5) + " " + clean(text(n))))
        return
    if tag == "li":
        out.append(("block", "- " + clean(text(n))))
        return
    if tag == "table":
        rows = []
        for tr in walk(n, "tr"):
            cells = [clean(text(c)).replace("|", "/") for c in tr.kids if not isinstance(c, str) and c.tag in ("td", "th")]
            if cells:
                rows.append("| " + " | ".join(cells) + " |")
        if rows:
            out.append(("block", "\n".join(rows[:1] + ["|" + " --- |" * rows[0].count(" | ") + " --- |"] + rows[1:])))
        return
    if tag in ("p", "div", "section", "article", "blockquote", "dl", "dt", "dd", "details", "summary", "ul", "ol", "header", "footer", "main", "aside", "figcaption", "pre"):
        sub = []
        for k in n.kids:
            to_md(k, sub)
        buf = []
        for kind, t in sub:
            if kind == "inline":
                buf.append(t)
            else:
                if buf:
                    out.append(("block", " ".join(buf)))
                    buf = []
                out.append((kind, t))
        if buf:
            out.append(("block", " ".join(buf)))
        return
    for k in n.kids:     # inline tags (span, b, a, em, code …)
        to_md(k, out)


def md_of(nodes):
    out = []
    for n in nodes:
        to_md(n, out)
    lines, buf = [], []
    for kind, t in out:
        if kind == "inline":
            buf.append(t)
        else:
            if buf:
                lines.append(" ".join(buf)); buf = []
            lines.append(t)
    if buf:
        lines.append(" ".join(buf))
    s = "\n".join(l for l in lines if l.strip())
    return re.sub(r"[ \t]+\n", "\n", s).strip()


def walk(n, tag):
    for k in n.kids:
        if isinstance(k, str):
            continue
        if k.tag == tag:
            yield k
        yield from walk(k, tag)


def slugify(s):
    s = s.lower().replace("đ", "d")
    s = re.sub(r"[̀-ͯ]", "", __import__("unicodedata").normalize("NFD", s))
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:60]


def sections(tree):
    """Top-level <section id=…> elements (nested ones stay inside their parent)."""
    found = []

    def rec(n):
        for k in n.kids:
            if isinstance(k, str):
                continue
            if k.tag == "section" and k.attrs.get("id"):
                found.append(k)
            else:
                rec(k)
    rec(tree.root)
    return found


def heading_of(sec):
    for tag in ("h2", "h1", "h3"):
        h = next(walk(sec, tag), None)
        if h is not None:
            t = clean(text(h))
            if t:
                return t
    return sec.attrs.get("id")


def split_h3(sec):
    """[(anchor or None, sub-title or None, nodes)] cut at the h3 headings found at any depth
    in the section's direct children, keeping text before the first h3 as the intro."""
    parts, cur = [], (None, None, [])

    def flush():
        if cur[2]:
            parts.append(cur)

    for k in sec.kids:
        if not isinstance(k, str) and k.tag == "h3":
            flush()
            cur = (k.attrs.get("id"), clean(text(k)), [k])
        else:
            cur[2].append(k)
    flush()
    return parts


def page_data_md(raw):
    """Text that a page draws with JS from its JSON block (product-lifecycle.html: #lcData),
    keyed by section id, so the chat reads the workflow steps and the matrix too."""
    m = re.search(r'<script type="application/json" id="lcData">\s*(.*?)\s*</script>', raw, re.S)
    if not m:
        return {}
    d = json.loads(m.group(1))
    one = lambda t: re.sub(r"\s*\n\s*", " ", t).strip()
    out = {}
    order = ["s1", "s1a", "s2", "s3", "s4", "s5", "s6a", "s6", "s7", "s8", "s9", "s10"]
    steps = [f"- **{one(d['nodes'][k]['t'])}** ({d['nodes'][k]['lane']}): {d['nodes'][k]['d']}" for k in order]
    paths = [f"- {p['t']}: " + " → ".join(one(d['nodes'][k]['t']) for k in p["n"] if d['nodes'][k]['t']) for p in d["paths"]]
    out["workflow"] = ("### Các bước (phòng ban phụ trách trong ngoặc)\n" + "\n".join(steps) +
                       "\n### Các tình huống\n" + "\n".join(paths))
    ch = d["channels"]
    rows = ["| ID | Commercial decision | Inventory by location | Listing | " + " | ".join(ch) + " |",
            "| --- " * (4 + len(ch)) + "|"]
    for dec in d["matrix"]:
        for r in dec["rows"]:
            rows.append(f"| {r[0]} | {dec['t']} | {r[1]} | {r[2]} | " + " | ".join("Available" if v else "Permanently unavailable" for v in r[3:]) + " |")
    out["matrix"] = "### Bảng scenario\n" + "\n".join(rows)
    lc = [f"- **{x['t']}**: {x['d']} Tiếp theo: {x['go']} (Label CCO: {x['label']})" for x in d["lifecycle"]]
    out["lifecycle"] = "### Chi tiết từng trạng thái\n" + "\n".join(lc)
    return out


def build_doc(file, hub, doc, hb_title, doc_title, tags):
    raw = (ROOT / file).read_text(encoding="utf-8")
    raw = re.sub(r"data:[^\"')\s]+", "", raw)     # embedded pictures
    extra = page_data_md(raw)
    t = Tree(); t.feed(raw)
    rows = []
    for i, sec in enumerate(sections(t)):
        sid = sec.attrs["id"]
        anchor = sid[2:] if sid.startswith("p-") else sid        # tabbed docs: #<tab> opens panel p-<tab>
        title = heading_of(sec)
        if SKIP_HEADINGS.match(title or ""):
            continue
        url = f"handbooks.html?id={hub}&doc={doc}#{anchor}"
        body = md_of([sec]) + ("\n" + extra[anchor] if anchor in extra else "")
        if len(body) <= MAX_CHARS:
            pieces = [(anchor, title, body)]
        else:
            pieces = []
            for j, (h3id, sub, nodes) in enumerate(split_h3(sec)):
                b = md_of(nodes)
                if not b:
                    continue
                if pieces and (len(pieces[-1][2]) < 800 or len(pieces[-1][2]) + len(b) < MAX_CHARS // 2):   # glue tiny pieces
                    a, tt, pb = pieces[-1]
                    pieces[-1] = (a, tt, pb + "\n" + b)
                    continue
                pieces.append((h3id or anchor, f"{title} › {sub}" if sub else title, b))
            # still too long (no h3): cut by paragraphs
            final = []
            for a, tt, b in pieces:
                if len(b) <= MAX_CHARS * 1.4:
                    final.append((a, tt, b)); continue
                chunk, n = [], 1
                for line in b.split("\n"):
                    if chunk and sum(len(c) for c in chunk) + len(line) > MAX_CHARS:
                        final.append((a, f"{tt} (phần {n})", "\n".join(chunk))); chunk, n = [], n + 1
                    chunk.append(line)
                if chunk:
                    final.append((a, f"{tt} (phần {n})" if n > 1 else tt, "\n".join(chunk)))
            pieces = final
        for j, (a, tt, b) in enumerate(pieces):
            link = f"handbooks.html?id={hub}&doc={doc}#{a}" if a else url
            # tabbed docs: sub-section ids are not tabs, the tab anchor opens the chapter
            if sid.startswith("p-"):
                link = url
            rows.append(dict(
                slug=f"hb-{doc}-{anchor}" + (f"-{j + 1}" if len(pieces) > 1 else ""),
                title=f"{doc_title} · {tt}", handbook=hb_title, doc_title=doc_title, section=tt,
                ord=len(rows), tags=tags, page_url=link,
                source_note=f"Knowledge Hub › {hb_title} handbook › {doc_title} ({file})",
                content=f"# {doc_title}\n## {tt}\n{b}"))
    return rows


def black_keywords():
    """The Listing handbook's black keyword list lives in its script (const KW, LAB): one row per
    group, long groups in parts, so the chat can check a word before it goes into a listing."""
    src = (ROOT / "listing-content-framework.html").read_text(encoding="utf-8")
    dec = json.JSONDecoder()
    i = src.index("const KW=") + len("const KW=")
    kw, _ = dec.raw_decode(src[i:])
    j = src.index("LAB=", i) + len("LAB=")
    lab, _ = dec.raw_decode(src[j:])
    rows = []
    for cat, label in lab.items():
        terms = sorted({k["t"].strip() for k in kw if k["c"] == cat}, key=str.lower)
        if not terms:
            continue
        parts, cur = [], []
        for t in terms:
            if cur and sum(len(x) + 3 for x in cur) + len(t) > MAX_CHARS:
                parts.append(cur); cur = []
            cur.append(t)
        parts.append(cur)
        for n, part in enumerate(parts, 1):
            sec = f"Black keywords · {label}" + (f" (phần {n}/{len(parts)})" if len(parts) > 1 else "")
            rows.append(dict(
                slug=f"hb-listing-bk-{cat}" + (f"-{n}" if len(parts) > 1 else ""),
                title=f"Listing Content Framework v2 · {sec}", handbook="Listing content", doc_title="Listing Content Framework v2",
                section=sec, ord=0, tags=["listing", "black keywords", "từ cấm", "từ khóa cấm", "restricted keywords", "compliance", cat],
                page_url="handbooks.html?id=listing&doc=listing#black-keywords",
                source_note="Knowledge Hub › Listing content handbook › Black keywords (listing-content-framework.html). Danh sách team tổng hợp, không phải danh sách chính thức của Amazon; nhóm chia tự động.",
                content=f"# Listing Content Framework v2\n## {sec}\nCụm từ không dùng trong title, bullet, backend, A+ (khớp không phân biệt hoa thường; {len(terms)} cụm trong nhóm \"{label}\"):\n" + " · ".join(part)))
    return rows


def js_array(src, name):
    """Read `const NAME = [ … ];` from portal.js as JSON (the arrays use single quotes)."""
    m = re.search(r"const " + name + r" = (\[.*?\n\]);", src, re.S)
    body = m.group(1)
    body = re.sub(r"^\s*//.*$", "", body, flags=re.M)
    # single-quoted strings → JSON strings
    def sq(mm):
        s = mm.group(1).replace('\\"', '"').replace("\\'", "'")
        return json.dumps(s, ensure_ascii=False)
    body = re.sub(r"'((?:[^'\\]|\\.)*)'", sq, body)
    body = re.sub(r"([{,]\s*)([A-Za-z_]\w*)\s*:", r'\1"\2":', body)
    body = re.sub(r",\s*([\]}])", r"\1", body)
    return json.loads(body)


def strip_tags(s):
    return html.unescape(re.sub(r"<[^>]+>", "", s))


def build_portal():
    src = (ROOT / "js" / "portal.js").read_text(encoding="utf-8")
    rows = []
    terms = js_array(src, "TERMS")
    by_tag = {}
    for t in terms:
        by_tag.setdefault(t[5], []).append(t)
    for tag, ts in sorted(by_tag.items()):
        lines = []
        for name, full, desc, ex, rel, _ in sorted(ts, key=lambda x: x[0].lower()):
            l = f"- **{name}** ({full}): {desc}"
            if ex:
                l += f" Ví dụ: {ex}"
            if rel:
                l += f" Liên quan: {', '.join(rel)}."
            lines.append(l)
        rows.append(dict(
            slug=f"glossary-{slugify(tag)}", title=f"Từ điển thuật ngữ · {tag}", handbook="Từ điển", doc_title="Từ điển thuật ngữ",
            section=tag, ord=len(rows), tags=["glossary", "thuật ngữ", "định nghĩa", tag.lower()] + [t[0].lower() for t in ts],
            page_url=f"glossary.html?term={ts[0][0].replace(' ', '%20')}",
            source_note="Knowledge Hub › Từ điển (portal.js TERMS)",
            content=f"# Từ điển thuật ngữ · {tag}\n" + "\n".join(lines)))
    qa = js_array(src, "QA")
    by_topic = {}
    for x in qa:
        by_topic.setdefault(x["t"], []).append(x)
    for topic, xs in by_topic.items():
        lines = []
        for x in xs:
            lines.append(f"### {x['q']}\n{strip_tags(x['a'])}" + ("\nLiên kết: " + ", ".join(f"[{l}]({h})" for l, h in x["go"]) if x.get("go") else ""))
        rows.append(dict(
            slug=f"qa-{slugify(topic)}", title=f"Q&A · {topic}", handbook="Q&A", doc_title="Q&A · Hỏi đáp", section=topic,
            ord=len(rows), tags=["q&a", "faq", "hỏi đáp", "dashboard", topic.lower()], page_url="qa.html",
            source_note="Knowledge Hub › Q&A (portal.js QA)",
            content=f"# Q&A · {topic}\n" + "\n\n".join(lines)))
    return rows


def dollar(s, tag="kb"):
    while f"${tag}$" in s:
        tag += "x"
    return f"${tag}${s}${tag}$"


def sql_text(s):
    return "'" + s.replace("'", "''") + "'"


def main():
    rows = []
    for d in DOCS:
        rows += build_doc(*d)
    rows += black_keywords()
    rows += build_portal()
    for n, r in enumerate(rows):
        r["ord"] = n
    slugs = [r["slug"] for r in rows]
    assert len(slugs) == len(set(slugs)), "duplicate slug"
    out = [
        "-- ============================================================================",
        "-- Knowledge Hub → AI chat. GENERATED by tools/build_kb.py from the handbook pages,",
        "-- the glossary and the Q&A: do not edit by hand, re-run the script after editing a",
        "-- handbook. Run after supabase_kb.sql. Safe to re-run: rows are upserts, and rows",
        "-- of a handbook section that no longer exists are deleted.",
        f"-- {len(rows)} rows · {sum(len(r['content']) for r in rows):,} characters.",
        "-- ============================================================================",
        "",
    ]
    for r in rows:
        out.append(
            "insert into kb_articles (slug, title, handbook, doc_title, section, ord, tags, page_url, source_url, source_note, content) values ("
            f"{sql_text(r['slug'])}, {sql_text(r['title'])}, {sql_text(r['handbook'])}, {sql_text(r['doc_title'])}, {sql_text(r['section'])}, {r['ord']}, "
            f"array[{', '.join(sql_text(t) for t in r['tags'])}]::text[], {sql_text(r['page_url'])}, null, {sql_text(r['source_note'])},\n"
            f"{dollar(r['content'])})\n"
            "on conflict (slug) do update set title = excluded.title, handbook = excluded.handbook, doc_title = excluded.doc_title, section = excluded.section,\n"
            "  ord = excluded.ord, tags = excluded.tags, page_url = excluded.page_url, source_url = excluded.source_url, source_note = excluded.source_note,\n"
            "  content = excluded.content, updated_at = now();")
    out.append("")
    out.append("-- sections removed from a handbook since the last run")
    out.append("delete from kb_articles where (slug like 'hb-%' or slug like 'glossary-%' or slug like 'qa-%') and slug not in (" +
               ", ".join(sql_text(s) for s in slugs) + ");")
    (ROOT / "sql" / "supabase_kb_hub.sql").write_text("\n".join(out) + "\n", encoding="utf-8")
    by = {}
    for r in rows:
        by.setdefault(r["doc_title"], []).append(len(r["content"]))
    for k, v in by.items():
        print(f"{k}: {len(v)} rows, max {max(v):,} chars, total {sum(v):,}")
    print(f"→ sql/supabase_kb_hub.sql ({len(rows)} rows)")


if __name__ == "__main__":
    main()
