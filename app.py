"""
Meu.Site — versão Python (Flask)
=================================

Aplicação web em Python (Flask) com:
  * Páginas via templates Jinja2 (base + índice + projetos + detalhe + criar).
  * Login/cadastro via Supabase Auth (validado no backend).
  * Feed com posts (título + corpo), reações (3 curtidas + repost) e respostas,
    e reações nas respostas — tudo em SQLite.
  * Projetos guardados no banco: listagem, página de detalhe e criação de novos.

Como rodar:
  pip install -r requirements.txt
  python app.py
  -> abre em http://127.0.0.1:5000
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime

import psycopg
from psycopg.rows import dict_row

from flask import (
    Flask, g, jsonify, redirect, render_template, request, session, url_for, abort
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def _load_dotenv(path: str) -> None:
    """Carrega variáveis de um arquivo .env (simples KEY=VALUE por linha)."""
    if not os.path.exists(path):
        return
    # utf-8-sig remove o BOM que o Bloco de Notas costuma adicionar
    with open(path, encoding="utf-8-sig") as fh:
        for line in fh:
            line = line.strip().lstrip("﻿")
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            os.environ.setdefault(key.strip(), val.strip().strip('"').strip("'"))


_load_dotenv(os.path.join(BASE_DIR, ".env"))
DATABASE_URL = os.environ.get("DATABASE_URL")

app = Flask(__name__)
# Sem valor padrão de propósito: se faltar, o app falha alto em vez de rodar inseguro.
app.secret_key = os.environ.get("SECRET_KEY")
if not app.secret_key:
    raise RuntimeError(
        "SECRET_KEY não definida. Adicione ao .env (local) ou às variáveis "
        "de ambiente do servidor. Gere uma com: "
        "python -c \"import secrets; print(secrets.token_hex(32))\""
    )

# ── Supabase (Auth) — a publishable key é pública por design ──
SUPABASE_URL = os.environ.get(
    "SUPABASE_URL", "https://igvlygspilovgchyyrxj.supabase.co"
).rstrip("/")
SUPABASE_KEY = os.environ.get(
    "SUPABASE_KEY", "sb_publishable_50w5-YBvDQS3r1VZ21UJEg_6M81XQfR"
)

# Superadmin identificado por e-mail (quem logar com este e-mail vira admin).
# Vem só do ambiente — nada de e-mail pessoal escrito no código público.
# Se não for definido, o site roda sem nenhum admin.
SUPERADMIN_EMAIL = (os.environ.get("SUPERADMIN_EMAIL") or "").strip().lower()

# Uploads: só aceitamos URLs públicas do Storage do próprio Supabase.
STORAGE_PREFIX = f"{SUPABASE_URL}/storage/v1/object/public/"


def valid_storage_url(url: str) -> bool:
    return isinstance(url, str) and url.startswith(STORAGE_PREFIX) and len(url) < 600


# ── Configurações editáveis do site (via painel /admin) ──
DEFAULT_SETTINGS = {
    # textos
    "site_name":     "Meu.Site",
    "hero_label":    "Portfólio & Projetos",
    "hero_title":    "Bem-vindo ao",
    "hero_em":       "meu espaço",
    "hero_desc":     "Este é o meu site, onde reúno projetos, ideias e formas de entrar em contato.",
    "about_title":   "Sobre este site",
    "about_text":    "Um site criado em Python com Flask. Tema claro e escuro, animações de cursor, páginas de projeto e um feed com login — tudo servido pelo backend.",
    "projects_title": "Trabalhos recentes",
    "feed_title":    "Publicações",
    "feed_sub":      "Compartilhe ideias com quem visita o site.",
    "contact_title": "Vamos conversar",
    "contact_text":  "Prefere contato direto? Envie um e-mail.",
    "contact_email": "seuemail@email.com",
    "footer_left":   "© 2026 — Meu Site",
    "footer_right":  "Feito com Python & Flask",
    # aparência
    "toggle_position": "bottom-left",   # top-left | top-right | bottom-left | bottom-right
    "btn_hover":       "follow",         # fill | follow | none
    "animations":      "on",             # on | off
    "accent_dark":     "#c0001a",
    "accent_light":    "#5f9400",
    "section_order":   "sobre,projetos,feed,contato",
}


def get_settings() -> dict:
    s = dict(DEFAULT_SETTINGS)
    try:
        for r in get_db().execute("SELECT key, value FROM settings").fetchall():
            if r["key"] in s:
                s[r["key"]] = r["value"]
    except Exception:
        pass  # tabela ainda não existe / banco indisponível
    return s


@app.context_processor
def inject_globals():
    return {
        "SUPABASE_URL": SUPABASE_URL,
        "SUPABASE_KEY": SUPABASE_KEY,
        "settings": get_settings(),
        "user": current_user(),
    }


# ─────────────────────────────────────────────────────────────
#  SEED DE PROJETOS (inseridos no banco na primeira execução)
# ─────────────────────────────────────────────────────────────
SEED_PROJECTS = [
    {
        "slug": "aurora", "num": "001", "title": "Aurora",
        "tagline": "Painel de dados em tempo real", "year": "2026",
        "role": "Full-stack", "letters": "A", "accent": "#c0001a",
        "summary": "Dashboard que agrega métricas de várias fontes e as "
                   "apresenta em visualizações interativas atualizadas ao vivo.",
        "body": [
            "Aurora nasceu da necessidade de reunir dados espalhados por "
            "planilhas, APIs e bancos em um só lugar. A interface foi pensada "
            "para leitura rápida: cada indicador tem um estado visual claro.",
            "O maior desafio foi o streaming de dados sem sobrecarregar o "
            "navegador. Resolvemos com um buffer no servidor e atualizações "
            "incrementais via websocket.",
        ],
        "tech": ["Python", "Flask", "WebSocket", "SQLite", "Canvas"],
    },
    {
        "slug": "monolito", "num": "002", "title": "Monólito",
        "tagline": "Motor de física para web", "year": "2025",
        "role": "Engenharia gráfica", "letters": "M", "accent": "#5de890",
        "summary": "Biblioteca de física baseada em integração de Verlet para "
                   "animações de corrente, tecido e partículas no canvas.",
        "body": [
            "Monólito é o motor por trás dos efeitos de cursor deste próprio "
            "site. A ideia era ter física convincente com pouquíssimo código.",
            "Cada corpo é uma cadeia de nós com restrições de distância "
            "resolvidas em várias iterações por quadro — simples e estável.",
        ],
        "tech": ["JavaScript", "Canvas 2D", "Verlet", "requestAnimationFrame"],
    },
    {
        "slug": "sereno", "num": "003", "title": "Sereno",
        "tagline": "Editor de texto minimalista", "year": "2025",
        "role": "Design & Frontend", "letters": "S", "accent": "#3ab5f5",
        "summary": "Um editor sem distrações, com foco em tipografia, temas e "
                   "atalhos de teclado.",
        "body": [
            "Sereno tira tudo da frente e deixa só o texto. Nada de barras de "
            "ferramenta: cada ação tem um atalho e um comando.",
            "Os temas claro e escuro foram calibrados para longas sessões de "
            "escrita, com contraste suave.",
        ],
        "tech": ["TypeScript", "IndexedDB", "CSS Variables"],
    },
    {
        "slug": "kintsugi", "num": "004", "title": "Kintsugi",
        "tagline": "Galeria generativa", "year": "2024",
        "role": "Arte generativa", "letters": "K", "accent": "#f5a0c0",
        "summary": "Coleção de peças de arte generativa inspiradas na técnica "
                   "japonesa de reparar cerâmica com ouro.",
        "body": [
            "Kintsugi gera composições únicas a cada carregamento, traçando "
            "'rachaduras' douradas sobre campos de cor sólida.",
            "Cada peça pode ser exportada em alta resolução.",
        ],
        "tech": ["p5.js", "Perlin Noise", "SVG"],
    },
]


# ─────────────────────────────────────────────────────────────
#  BANCO DE DADOS
# ─────────────────────────────────────────────────────────────
class _DB:
    """Fina camada sobre a conexão psycopg: aceita placeholders '?'
    (traduz para '%s') para manter as queries iguais às antigas."""

    def __init__(self, conn):
        self._c = conn

    def execute(self, sql: str, params=()):
        return self._c.execute(sql.replace("?", "%s"), params)

    def commit(self):
        self._c.commit()

    def close(self):
        self._c.close()


def _connect() -> psycopg.Connection:
    if not DATABASE_URL:
        raise RuntimeError(
            "DATABASE_URL não definida. Crie um arquivo .env em proto/ com "
            "DATABASE_URL=postgresql://... (veja o README)."
        )
    return psycopg.connect(DATABASE_URL, row_factory=dict_row)


def get_db() -> _DB:
    if "db" not in g:
        g.db = _DB(_connect())
    return g.db


@app.teardown_appcontext
def close_db(_exc=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()


SCHEMA = [
    """CREATE TABLE IF NOT EXISTS users (
        username     TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        email        TEXT,
        avatar_url   TEXT
    )""",
    """CREATE TABLE IF NOT EXISTS posts (
        id       SERIAL PRIMARY KEY,
        username TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
        title    TEXT NOT NULL,
        body     TEXT NOT NULL,
        image_url TEXT,
        created  TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS reactions (
        post_id  INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
        username TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
        type     TEXT NOT NULL,
        PRIMARY KEY (post_id, username, type)
    )""",
    """CREATE TABLE IF NOT EXISTS comments (
        id       SERIAL PRIMARY KEY,
        post_id  INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
        username TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
        body     TEXT NOT NULL,
        created  TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS comment_reactions (
        comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
        username   TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
        type       TEXT NOT NULL,
        PRIMARY KEY (comment_id, username, type)
    )""",
    """CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT
    )""",
    """CREATE TABLE IF NOT EXISTS projects (
        id       SERIAL PRIMARY KEY,
        slug     TEXT UNIQUE NOT NULL,
        num      TEXT NOT NULL,
        title    TEXT NOT NULL,
        tagline  TEXT,
        year     TEXT,
        role     TEXT,
        summary  TEXT,
        body     TEXT,
        tech     TEXT,
        accent   TEXT,
        letters  TEXT,
        created  TEXT
    )""",
]


def init_db():
    conn = _connect()
    for stmt in SCHEMA:
        conn.execute(stmt)
    # semear projetos iniciais uma única vez
    if not conn.execute("SELECT 1 FROM projects LIMIT 1").fetchone():
        for p in SEED_PROJECTS:
            conn.execute(
                """INSERT INTO projects
                   (slug, num, title, tagline, year, role, summary, body, tech, accent, letters, created)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (p["slug"], p["num"], p["title"], p["tagline"], p["year"], p["role"],
                 p["summary"], "\n\n".join(p["body"]), json.dumps(p["tech"]),
                 p["accent"], p["letters"], datetime.now().isoformat(timespec="minutes")),
            )
    conn.commit()
    conn.close()


# ─────────────────────────────────────────────────────────────
#  HELPERS
# ─────────────────────────────────────────────────────────────
def current_user() -> dict | None:
    username = session.get("username")
    if not username:
        return None
    row = get_db().execute(
        "SELECT username, display_name, email, avatar_url FROM users WHERE username = ?",
        (username,),
    ).fetchone()
    if row is None:
        session.pop("username", None)
        return None
    email = row["email"] or ""
    return {
        "username": row["username"],
        "displayName": row["display_name"],
        "email": email,
        "avatarUrl": row["avatar_url"] or "",
        "isAdmin": bool(SUPERADMIN_EMAIL) and email.strip().lower() == SUPERADMIN_EMAIL,
    }


def require_admin() -> dict | None:
    u = current_user()
    return u if (u and u["isAdmin"]) else None


def fmt_date(iso: str) -> str:
    meses = ["jan", "fev", "mar", "abr", "mai", "jun",
             "jul", "ago", "set", "out", "nov", "dez"]
    try:
        dt = datetime.fromisoformat(iso)
    except ValueError:
        return iso
    return f"{dt.day:02d} {meses[dt.month - 1]} {dt.year}, {dt.hour:02d}:{dt.minute:02d}"


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    text = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return text or "projeto"


def project_to_dict(row) -> dict:
    body = (row["body"] or "").split("\n\n")
    body = [p.strip() for p in body if p.strip()]
    try:
        tech = json.loads(row["tech"] or "[]")
    except (ValueError, TypeError):
        tech = []
    return {
        "slug": row["slug"], "num": row["num"], "title": row["title"],
        "tagline": row["tagline"] or "", "year": row["year"] or "",
        "role": row["role"] or "", "summary": row["summary"] or "",
        "body": body, "tech": tech, "accent": row["accent"] or "#c0001a",
        "letters": (row["letters"] or "").strip(),
    }


def all_projects() -> list[dict]:
    rows = get_db().execute("SELECT * FROM projects ORDER BY id ASC").fetchall()
    return [project_to_dict(r) for r in rows]


def distinct_tags() -> list[str]:
    tags: list[str] = []
    for r in get_db().execute("SELECT tech FROM projects").fetchall():
        try:
            for t in json.loads(r["tech"] or "[]"):
                if t not in tags:
                    tags.append(t)
        except (ValueError, TypeError):
            pass
    return sorted(tags, key=str.lower)


POST_REACTIONS = ("heart", "thumbsup", "up", "repost")
COMMENT_REACTIONS = ("heart", "thumbsup", "up")


def _react_map(db, table, id_col, item_id, types, me):
    reacts = {t: {"count": 0, "mine": False} for t in types}
    for r in db.execute(
        f"SELECT type, username FROM {table} WHERE {id_col} = ?", (item_id,)
    ).fetchall():
        t = r["type"]
        if t in reacts:
            reacts[t]["count"] += 1
            if me and r["username"] == me:
                reacts[t]["mine"] = True
    return reacts


def serialize_post(db, row, me: str | None = None) -> dict:
    reacts = _react_map(db, "reactions", "post_id", row["id"], POST_REACTIONS, me)
    comments = []
    for c in db.execute(
        """SELECT c.id, c.body, u.display_name, u.avatar_url
             FROM comments c JOIN users u ON u.username = c.username
            WHERE c.post_id = ? ORDER BY c.id ASC""", (row["id"],),
    ).fetchall():
        comments.append({
            "id": c["id"],
            "author": c["display_name"],
            "authorAvatar": c["avatar_url"] or "",
            "text": c["body"],
            "reactions": _react_map(db, "comment_reactions", "comment_id",
                                    c["id"], COMMENT_REACTIONS, me),
        })
    author = db.execute(
        "SELECT display_name, avatar_url FROM users WHERE username = ?", (row["username"],)
    ).fetchone()
    return {
        "id": row["id"],
        "author": author["display_name"] if author else row["username"],
        "authorAvatar": (author["avatar_url"] if author else "") or "",
        "username": row["username"],
        "title": row["title"],
        "body": row["body"],
        "image": row["image_url"] or "",
        "date": fmt_date(row["created"]),
        "reactions": reacts,
        "comments": comments,
    }


# ─────────────────────────────────────────────────────────────
#  PÁGINAS
# ─────────────────────────────────────────────────────────────
@app.route("/")
def index():
    return render_template("index.html", projects=all_projects(), user=current_user())


@app.route("/projetos")
def projetos():
    return render_template("projetos.html", projects=all_projects(), user=current_user())


@app.route("/projeto/<slug>")
def project(slug: str):
    projs = all_projects()
    proj = next((p for p in projs if p["slug"] == slug), None)
    if proj is None:
        abort(404)
    idx = projs.index(proj)
    prev_proj = projs[idx - 1] if idx > 0 else projs[-1]
    next_proj = projs[(idx + 1) % len(projs)]
    return render_template("project.html", project=proj, prev=prev_proj,
                           next=next_proj, user=current_user())


def _form_tech(f) -> list[str]:
    tech = f.getlist("tags")
    for extra in (f.get("custom_tags") or "").split(","):
        extra = extra.strip()
        if extra and extra not in tech:
            tech.append(extra)
    return tech


def _form_prefill(f) -> dict:
    return {
        "title": f.get("title", ""), "tagline": f.get("tagline", ""),
        "year": f.get("year", ""), "role": f.get("role", ""),
        "summary": f.get("summary", ""), "body": f.get("body", ""),
        "letters": f.get("letters", ""), "accent": f.get("accent", ""),
        "tech": _form_tech(f), "custom_tags": f.get("custom_tags", ""),
    }


@app.route("/projetos/novo", methods=["GET", "POST"])
def projeto_novo():
    if not require_admin():
        abort(403)
    if request.method == "GET":
        return render_template("projeto_form.html", tags=distinct_tags(),
                               edit=False, p={}, action=url_for("projeto_novo"))

    f = request.form
    title = (f.get("title") or "").strip()
    if not title:
        return render_template("projeto_form.html", tags=distinct_tags(), edit=False,
                               p=_form_prefill(f), action=url_for("projeto_novo"),
                               error="O título é obrigatório.")

    db = get_db()
    base = slugify(title)
    slug, n = base, 2
    while db.execute("SELECT 1 FROM projects WHERE slug = ?", (slug,)).fetchone():
        slug = f"{base}-{n}"; n += 1

    count = db.execute("SELECT COUNT(*) AS c FROM projects").fetchone()["c"]
    db.execute(
        """INSERT INTO projects
           (slug, num, title, tagline, year, role, summary, body, tech, accent, letters, created)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        (slug, f"{count + 1:03d}", title, (f.get("tagline") or "").strip(),
         (f.get("year") or "").strip(), (f.get("role") or "").strip(),
         (f.get("summary") or "").strip(), (f.get("body") or "").strip(),
         json.dumps(_form_tech(f)), (f.get("accent") or "#c0001a").strip(),
         (f.get("letters") or "").strip()[:3], datetime.now().isoformat(timespec="minutes")),
    )
    db.commit()
    return redirect(url_for("project", slug=slug))


@app.route("/projeto/<slug>/editar", methods=["GET", "POST"])
def projeto_editar(slug: str):
    if not require_admin():
        abort(403)
    db = get_db()
    row = db.execute("SELECT * FROM projects WHERE slug = ?", (slug,)).fetchone()
    if row is None:
        abort(404)
    action = url_for("projeto_editar", slug=slug)

    if request.method == "GET":
        return render_template("projeto_form.html", tags=distinct_tags(), edit=True,
                               p=project_to_dict(row), action=action)

    f = request.form
    title = (f.get("title") or "").strip()
    if not title:
        p = _form_prefill(f)
        return render_template("projeto_form.html", tags=distinct_tags(), edit=True,
                               p=p, action=action, error="O título é obrigatório.")

    db.execute(
        """UPDATE projects SET title=?, tagline=?, year=?, role=?, summary=?, body=?,
                               tech=?, accent=?, letters=? WHERE slug=?""",
        (title, (f.get("tagline") or "").strip(), (f.get("year") or "").strip(),
         (f.get("role") or "").strip(), (f.get("summary") or "").strip(),
         (f.get("body") or "").strip(), json.dumps(_form_tech(f)),
         (f.get("accent") or "#c0001a").strip(), (f.get("letters") or "").strip()[:3], slug),
    )
    db.commit()
    return redirect(url_for("project", slug=slug))


@app.post("/projeto/<slug>/apagar")
def projeto_apagar(slug: str):
    if not require_admin():
        abort(403)
    db = get_db()
    db.execute("DELETE FROM projects WHERE slug = ?", (slug,))
    db.commit()
    return redirect(url_for("projetos"))


@app.route("/admin", methods=["GET", "POST"])
def admin():
    if not require_admin():
        abort(403)
    db = get_db()
    if request.method == "POST":
        for key in DEFAULT_SETTINGS:
            if key in request.form:
                db.execute(
                    """INSERT INTO settings (key, value) VALUES (?, ?)
                         ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
                    (key, request.form.get(key, "")),
                )
        db.commit()
        return redirect(url_for("admin"))
    return render_template("admin.html", projects=all_projects(),
                           defaults=DEFAULT_SETTINGS)


# ─────────────────────────────────────────────────────────────
#  API — AUTENTICAÇÃO (Supabase)
# ─────────────────────────────────────────────────────────────
def verify_supabase_token(token: str) -> dict | None:
    req = urllib.request.Request(
        f"{SUPABASE_URL}/auth/v1/user",
        headers={"apikey": SUPABASE_KEY, "Authorization": f"Bearer {token}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError:
        return None


@app.post("/api/auth/supabase")
def api_auth_supabase():
    token = ((request.get_json(silent=True) or {}).get("access_token") or "").strip()
    if not token:
        return jsonify(error="Token ausente."), 400
    try:
        su = verify_supabase_token(token)
    except urllib.error.URLError:
        return jsonify(error="Não foi possível contatar o Supabase."), 502
    if not su or not su.get("id"):
        return jsonify(error="Sessão inválida."), 401

    uid = su["id"]
    email = su.get("email") or ""
    meta = su.get("user_metadata") or {}
    display = (meta.get("display_name") or meta.get("name")
               or (email.split("@")[0] if email else "usuário")).strip()

    db = get_db()
    db.execute(
        """INSERT INTO users (username, display_name, email) VALUES (?, ?, ?)
             ON CONFLICT(username)
             DO UPDATE SET display_name = excluded.display_name, email = excluded.email""",
        (uid, display, email),
    )
    db.commit()
    session["username"] = uid
    return jsonify(user={"username": uid, "displayName": display, "email": email})


@app.post("/api/logout")
def api_logout():
    session.pop("username", None)
    return jsonify(ok=True)


@app.get("/api/session")
def api_session():
    return jsonify(user=current_user())


@app.post("/api/profile/avatar")
def api_profile_avatar():
    """Salva a URL (do Supabase Storage) da foto de perfil do usuário atual."""
    user = current_user()
    if not user:
        return jsonify(error="Faça login."), 401
    url = ((request.get_json(silent=True) or {}).get("url") or "").strip()
    if url and not valid_storage_url(url):
        return jsonify(error="URL de imagem inválida."), 400
    db = get_db()
    db.execute("UPDATE users SET avatar_url = ? WHERE username = ?",
               (url or None, user["username"]))
    db.commit()
    return jsonify(user=current_user())


# ─────────────────────────────────────────────────────────────
#  API — FEED
# ─────────────────────────────────────────────────────────────
@app.get("/api/posts")
def api_posts():
    db = get_db()
    me = (current_user() or {}).get("username")
    rows = db.execute("SELECT * FROM posts ORDER BY id DESC").fetchall()
    return jsonify(posts=[serialize_post(db, r, me) for r in rows])


@app.post("/api/posts")
def api_create_post():
    user = current_user()
    if not user:
        return jsonify(error="Faça login."), 401
    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    body = (data.get("body") or "").strip()
    image = (data.get("image_url") or "").strip()
    if not title:
        return jsonify(error="O título é obrigatório."), 400
    if len(title) > 100:
        return jsonify(error="O título deve ter no máximo 100 caracteres."), 400
    if not body:
        return jsonify(error="Escreva o conteúdo da publicação."), 400
    if image and not valid_storage_url(image):
        return jsonify(error="Imagem inválida."), 400

    db = get_db()
    row = db.execute(
        """INSERT INTO posts (username, title, body, image_url, created)
           VALUES (?, ?, ?, ?, ?) RETURNING *""",
        (user["username"], title, body, image or None,
         datetime.now().isoformat(timespec="minutes")),
    ).fetchone()
    db.commit()
    return jsonify(post=serialize_post(db, row, user["username"]))


@app.post("/api/posts/<int:post_id>/react")
def api_react(post_id: int):
    user = current_user()
    if not user:
        return jsonify(error="Faça login."), 401
    rtype = ((request.get_json(silent=True) or {}).get("type") or "").strip()
    if rtype not in POST_REACTIONS:
        return jsonify(error="Reação inválida."), 400
    db = get_db()
    if not db.execute("SELECT 1 FROM posts WHERE id = ?", (post_id,)).fetchone():
        return jsonify(error="Post não encontrado."), 404

    existing = db.execute(
        "SELECT 1 FROM reactions WHERE post_id = ? AND username = ? AND type = ?",
        (post_id, user["username"], rtype),
    ).fetchone()
    if existing:
        db.execute("DELETE FROM reactions WHERE post_id = ? AND username = ? AND type = ?",
                   (post_id, user["username"], rtype))
    else:
        db.execute("INSERT INTO reactions (post_id, username, type) VALUES (?, ?, ?)",
                   (post_id, user["username"], rtype))
    db.commit()
    row = db.execute("SELECT * FROM posts WHERE id = ?", (post_id,)).fetchone()
    return jsonify(post=serialize_post(db, row, user["username"]))


@app.post("/api/posts/<int:post_id>/comment")
def api_comment(post_id: int):
    user = current_user()
    if not user:
        return jsonify(error="Faça login."), 401
    text = ((request.get_json(silent=True) or {}).get("text") or "").strip()
    if not text:
        return jsonify(error="Resposta vazia."), 400
    db = get_db()
    if not db.execute("SELECT 1 FROM posts WHERE id = ?", (post_id,)).fetchone():
        return jsonify(error="Post não encontrado."), 404

    db.execute(
        "INSERT INTO comments (post_id, username, body, created) VALUES (?, ?, ?, ?)",
        (post_id, user["username"], text, datetime.now().isoformat(timespec="minutes")),
    )
    db.commit()
    row = db.execute("SELECT * FROM posts WHERE id = ?", (post_id,)).fetchone()
    return jsonify(post=serialize_post(db, row, user["username"]))


@app.post("/api/comments/<int:comment_id>/react")
def api_comment_react(comment_id: int):
    """Reagir a uma resposta (apenas as 3 curtidas)."""
    user = current_user()
    if not user:
        return jsonify(error="Faça login."), 401
    rtype = ((request.get_json(silent=True) or {}).get("type") or "").strip()
    if rtype not in COMMENT_REACTIONS:
        return jsonify(error="Reação inválida."), 400
    db = get_db()
    crow = db.execute("SELECT post_id FROM comments WHERE id = ?", (comment_id,)).fetchone()
    if not crow:
        return jsonify(error="Resposta não encontrada."), 404

    existing = db.execute(
        "SELECT 1 FROM comment_reactions WHERE comment_id = ? AND username = ? AND type = ?",
        (comment_id, user["username"], rtype),
    ).fetchone()
    if existing:
        db.execute("DELETE FROM comment_reactions WHERE comment_id = ? AND username = ? AND type = ?",
                   (comment_id, user["username"], rtype))
    else:
        db.execute("INSERT INTO comment_reactions (comment_id, username, type) VALUES (?, ?, ?)",
                   (comment_id, user["username"], rtype))
    db.commit()
    row = db.execute("SELECT * FROM posts WHERE id = ?", (crow["post_id"],)).fetchone()
    return jsonify(post=serialize_post(db, row, user["username"]))


@app.post("/api/posts/<int:post_id>/edit")
def api_edit_post(post_id: int):
    """Editar post — apenas o autor (nem o admin edita post alheio)."""
    user = current_user()
    if not user:
        return jsonify(error="Faça login."), 401
    db = get_db()
    row = db.execute("SELECT * FROM posts WHERE id = ?", (post_id,)).fetchone()
    if not row:
        return jsonify(error="Post não encontrado."), 404
    if row["username"] != user["username"]:
        return jsonify(error="Você só pode editar seus próprios posts."), 403

    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    body = (data.get("body") or "").strip()
    if not title:
        return jsonify(error="O título é obrigatório."), 400
    if len(title) > 100:
        return jsonify(error="O título deve ter no máximo 100 caracteres."), 400
    if not body:
        return jsonify(error="Escreva o conteúdo da publicação."), 400

    db.execute("UPDATE posts SET title = ?, body = ? WHERE id = ?", (title, body, post_id))
    db.commit()
    row = db.execute("SELECT * FROM posts WHERE id = ?", (post_id,)).fetchone()
    return jsonify(post=serialize_post(db, row, user["username"]))


@app.post("/api/posts/<int:post_id>/delete")
def api_delete_post(post_id: int):
    """Apagar post — o autor ou o superadmin (moderação)."""
    user = current_user()
    if not user:
        return jsonify(error="Faça login."), 401
    db = get_db()
    row = db.execute("SELECT username FROM posts WHERE id = ?", (post_id,)).fetchone()
    if not row:
        return jsonify(error="Post não encontrado."), 404
    if row["username"] != user["username"] and not user["isAdmin"]:
        return jsonify(error="Sem permissão."), 403
    db.execute("DELETE FROM posts WHERE id = ?", (post_id,))
    db.commit()
    return jsonify(ok=True)


if __name__ == "__main__":
    # execução local (desenvolvimento). Em produção quem roda é o gunicorn
    # (veja o Procfile), então este bloco não é usado no servidor.
    init_db()
    port = int(os.environ.get("PORT", "5000"))
    debug = os.environ.get("FLASK_DEBUG", "1") == "1"
    app.run(debug=debug, port=port)
