# Meu.Site — versão Python (Flask)

Portfólio + feed social, em **Python (Flask) + SQLite**, com login via **Supabase Auth**,
tema claro/escuro, animações, páginas de projeto e um **painel de superadmin** que edita
o site a partir dele mesmo.

## Recursos

- **Backend Flask** — páginas via templates Jinja2; dados em SQLite (`proto.db`).
- **Login/cadastro via Supabase Auth** (e-mail + senha), validado no backend.
- **Tema claro/escuro** com botão fixo (posição configurável pelo admin).
- **Animações** — cursor kanji, botões magnéticos, cards com tilt 3D + luz, reveal ao rolar.
- **Projetos no banco** — listagem (`/projetos`), página de detalhe (`/projeto/<slug>`),
  criação e edição (só superadmin), com letra flutuante estilo tabela periódica (1–3 letras),
  cor de acento (paleta de ~200) e tags.
- **Carrossel** na home com botões ‹ › (aparecem quando há projetos demais).
- **Feed** — publicar (título obrigatório até 100 + corpo), 3 curtidas (amei/curtir/upvote),
  repost e respostas; respostas podem ser curtidas (3 formas). Cada usuário edita só os
  próprios posts; o superadmin pode apagar qualquer post (moderação).

## Superadmin

O superadmin é identificado por **e-mail** (variável `SUPERADMIN_EMAIL`,
padrão `kuguumelo@gmail.com`). Ao logar com esse e-mail, aparece **Painel admin**
no menu do perfil (`/admin`), onde dá para:

- editar textos do site (nome, hero, seções, contato, rodapé) e o e-mail de contato;
- ajustar a aparência: posição do botão de tema, animação dos botões
  (preenche / segue o cursor / nenhuma), ligar/desligar animações, cores de acento e
  ordem das seções;
- criar, editar e apagar projetos.

Só o superadmin cria/edita projetos. No feed, qualquer usuário logado publica.

## Como rodar

Os dados ficam no **Postgres do Supabase** (nuvem), não em arquivo local.
Crie um arquivo **`.env`** dentro de `proto/` com a connection string:

```
DATABASE_URL=postgresql://postgres.<ref>:<senha>@aws-1-<região>.pooler.supabase.com:5432/postgres
```

(pegue em Supabase → botão **Connect** → *Session pooler*; a senha é a do
**banco**, redefinível em Database → Settings → Reset database password).

```bash
cd proto
pip install -r requirements.txt
python app.py          # http://127.0.0.1:5000
```

As tabelas são criadas automaticamente na primeira execução.

Variáveis **obrigatórias**: `DATABASE_URL` e `SECRET_KEY`
(gere com `python -c "import secrets; print(secrets.token_hex(32))"`).
Variáveis opcionais: `SUPERADMIN_EMAIL` (sem ela o site roda sem admin),
`SUPABASE_URL`, `SUPABASE_KEY`.

O `.env` está no `.gitignore` — **nunca** suba ele ao GitHub.
Ao hospedar, defina as mesmas variáveis no ambiente do servidor.

## Estrutura

```
proto/
├── app.py                       # rotas, API, modelo (projetos, feed, settings)
├── templates/
│   ├── base.html                # layout, header, tema, drawer, footer
│   ├── index.html               # home (hero, seções, carrossel, feed)
│   ├── projetos.html            # todos os projetos
│   ├── project.html             # detalhe de um projeto
│   ├── projeto_form.html        # criar/editar projeto (admin)
│   └── admin.html               # painel do superadmin
└── static/
    ├── css/style.css
    └── js/{main.js, cursor.js}
```
