/* ═══════════════════════════════════════════════════════════
   main.js — tema, autenticação, feed (via API Flask) e
   interações de hover (magnético, tilt 3D, reveal ao rolar).
═══════════════════════════════════════════════════════════ */
(function () {
  "use strict";

  /* ── util ── */
  const $  = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
                            .replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  const api = async (url, opts = {}) => {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch (_) {}
    return { ok: res.ok, status: res.status, data };
  };

  /* ═══════════ TEMA ═══════════ */
  const root = document.documentElement;
  const savedTheme = localStorage.getItem("ms_theme") || "dark";
  root.setAttribute("data-theme", savedTheme);

  const themeBtn = $("#theme-toggle");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      localStorage.setItem("ms_theme", next);
      // avisa o canvas do cursor para ajustar o rastro ao fundo
      window.dispatchEvent(new CustomEvent("themechange", { detail: next }));
    });
  }

  /* ═══════════ SUPABASE ═══════════ */
  const sb = window.supabase.createClient(
    window.SUPABASE_CONFIG.url, window.SUPABASE_CONFIG.key
  );

  /* traduz mensagens comuns do Supabase para o usuário */
  function translateErr(msg = "") {
    const m = msg.toLowerCase();
    if (m.includes("invalid login")) return "E-mail ou senha incorretos.";
    if (m.includes("email not confirmed")) return "E-mail ainda não confirmado — verifique sua caixa de entrada.";
    if (m.includes("already registered") || m.includes("already exists")) return "Este e-mail já está cadastrado.";
    if (m.includes("password should be")) return "Senha muito curta (mín. 6 caracteres).";
    if (m.includes("unable to validate") || m.includes("valid email")) return "E-mail inválido.";
    return msg || "Algo deu errado.";
  }

  /* troca a sessão do Supabase pela sessão do backend (feed) */
  async function syncBackend(sessionObj) {
    if (!sessionObj) {
      currentUser = null; updateAuthUI(); if (feedPresent()) renderFeed();
      return;
    }
    const { ok, data } = await api("/api/auth/supabase", {
      method: "POST", body: { access_token: sessionObj.access_token },
    });
    currentUser = ok ? data.user : null;
    updateAuthUI(); if (feedPresent()) renderFeed();
  }

  /* ── upload de imagem para o Supabase Storage ── */
  function checkImage(file) {
    const ok = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!ok.includes(file.type)) return "Formato não suportado (use JPG, PNG, WEBP ou GIF).";
    if (file.size > 5 * 1024 * 1024) return "Imagem muito grande (máx. 5 MB).";
    return null;
  }
  async function uploadToStorage(bucket, file) {
    const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
    const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await sb.storage.from(bucket).upload(path, file, {
      cacheControl: "3600", upsert: false,
    });
    if (error) throw error;
    return sb.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  }

  /* ═══════════ MODAL ═══════════ */
  const overlay  = $("#modal-overlay");
  const scrLogin = $("#screen-login");
  const scrReg   = $("#screen-register");
  let currentUser = null;

  const openModal = (s = "login") => {
    overlay.classList.add("open");
    scrLogin.style.display = s === "login" ? "" : "none";
    scrReg.style.display   = s === "register" ? "" : "none";
    $("#login-error").textContent = "";
    $("#reg-error").textContent = "";
  };
  const closeModal = () => overlay.classList.remove("open");

  $("#modal-close").addEventListener("click", closeModal);
  overlay.addEventListener("click", e => { if (e.target === overlay) closeModal(); });
  $("#btn-login-header").addEventListener("click", () => openModal("login"));
  $("#go-register").addEventListener("click", () => openModal("register"));
  $("#go-login").addEventListener("click", () => openModal("login"));
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeModal(); });

  ["login-email", "login-pass"].forEach(id =>
    $("#" + id).addEventListener("keydown", e => { if (e.key === "Enter") $("#btn-do-login").click(); }));
  ["reg-name", "reg-email", "reg-pass"].forEach(id =>
    $("#" + id).addEventListener("keydown", e => { if (e.key === "Enter") $("#btn-do-register").click(); }));

  /* ── login ── */
  $("#btn-do-login").addEventListener("click", async () => {
    const err = $("#login-error"); err.textContent = "";
    const email = $("#login-email").value.trim();
    const pass  = $("#login-pass").value;
    if (!email || !pass) { err.textContent = "Preencha todos os campos."; return; }

    const btn = $("#btn-do-login"); btn.disabled = true;
    const { data, error } = await sb.auth.signInWithPassword({ email, password: pass });
    btn.disabled = false;
    if (error) { err.textContent = translateErr(error.message); return; }
    closeModal(); await syncBackend(data.session); location.reload();
  });

  /* ── cadastro ── */
  $("#btn-do-register").addEventListener("click", async () => {
    const err = $("#reg-error"); err.textContent = "";
    const name  = $("#reg-name").value.trim();
    const email = $("#reg-email").value.trim();
    const pass  = $("#reg-pass").value;
    if (!name || !email || !pass) { err.textContent = "Preencha todos os campos."; return; }
    if (pass.length < 6) { err.textContent = "Senha muito curta (mín. 6 caracteres)."; return; }

    const btn = $("#btn-do-register"); btn.disabled = true;
    const { data, error } = await sb.auth.signUp({
      email, password: pass, options: { data: { display_name: name } },
    });
    btn.disabled = false;
    if (error) { err.textContent = translateErr(error.message); return; }
    if (!data.session) {
      // "Confirm email" está ligado no Supabase: conta criada, mas sem sessão ainda
      err.style.color = "var(--accent)";
      err.textContent = "Conta criada! Confirme o e-mail para poder entrar.";
      return;
    }
    closeModal(); await syncBackend(data.session); location.reload();
  });

  async function doLogout() {
    await sb.auth.signOut();
    await api("/api/logout", { method: "POST" });
    location.reload();
  }

  /* ═══════════ BARRA LATERAL (PERFIL) ═══════════ */
  const drawer  = $("#drawer");
  const drawerOv = $("#drawer-overlay");
  const openDrawer  = () => { drawer.classList.add("open"); drawerOv.classList.add("open"); };
  const closeDrawer = () => { drawer.classList.remove("open"); drawerOv.classList.remove("open"); };

  $("#btn-profile").addEventListener("click", openDrawer);
  $("#drawer-close").addEventListener("click", closeDrawer);
  drawerOv.addEventListener("click", closeDrawer);
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeDrawer(); });
  $("#drawer-logout").addEventListener("click", async () => { closeDrawer(); await doLogout(); });

  // "Opções de cursor" — abre/fecha o painel
  const cursorToggle = $("#drawer-cursor-toggle");
  const cursorPanel  = $("#cursor-panel");
  cursorToggle.addEventListener("click", () => {
    const open = cursorPanel.classList.toggle("open");
    cursorToggle.setAttribute("aria-expanded", open ? "true" : "false");
  });

  // estado do cursor (persistido em localStorage; lido pelo cursor.js)
  const cursorDefaults = { enabled: true, mode: "cycle" };
  const readCursor = () => {
    try { return Object.assign({}, cursorDefaults, JSON.parse(localStorage.getItem("ms_cursor")) || {}); }
    catch (_) { return { ...cursorDefaults }; }
  };
  const cpEnabled = $("#cp-enabled");
  const cpMode    = $("#cp-mode");
  const cs0 = readCursor();
  cpEnabled.checked = cs0.enabled;
  cpMode.value = cs0.mode;
  const saveCursor = () => {
    localStorage.setItem("ms_cursor", JSON.stringify({ enabled: cpEnabled.checked, mode: cpMode.value }));
    window.dispatchEvent(new CustomEvent("cursorsettings"));
  };
  cpEnabled.addEventListener("change", saveCursor);
  cpMode.addEventListener("change", saveCursor);

  // trocar foto de perfil (upload -> Supabase Storage -> backend -> reload)
  const avatarFile = $("#avatar-file");
  if (avatarFile) avatarFile.addEventListener("change", async () => {
    const file = avatarFile.files[0];
    if (!file) return;
    const status = $("#avatar-status");
    const bad = checkImage(file);
    if (bad) { if (status) status.textContent = bad; avatarFile.value = ""; return; }
    if (status) status.textContent = "Enviando…";
    try {
      const url = await uploadToStorage("avatars", file);
      const { ok, data } = await api("/api/profile/avatar", { method: "POST", body: { url } });
      if (!ok) throw new Error(data.error || "falha");
      location.reload();
    } catch (e) {
      if (status) status.textContent = "Erro ao enviar (verifique o bucket 'avatars').";
      console.error(e);
    }
  });

  /* ── UI de autenticação (header + drawer) ── */
  function updateAuthUI() {
    const logBtn   = $("#btn-login-header");
    const profile  = $("#btn-profile");
    const composer = $("#post-composer");
    const locked   = $("#feed-locked");
    const compAvt  = $("#composer-avatar");

    if (currentUser) {
      const initial = (currentUser.displayName || "?")[0].toUpperCase();
      logBtn.style.display = "none";
      profile.style.display = "";
      $("#drawer-name").textContent = currentUser.displayName;
      $("#drawer-email").textContent = currentUser.email || "";
      if (compAvt) compAvt.innerHTML = currentUser.avatarUrl
        ? `<img src="${esc(currentUser.avatarUrl)}" alt="">` : esc(initial);
      if (composer) composer.style.display = "block";
      if (locked) locked.style.display = "none";
    } else {
      logBtn.style.display = "";
      profile.style.display = "none";
      closeDrawer();
      if (composer) composer.style.display = "none";
      if (locked) locked.style.display = "";
    }
  }

  /* ═══════════ FEED ═══════════ */
  const feedPresent = () => !!$("#posts-list");

  const feedLoginBtn = $("#btn-feed-login");
  if (feedLoginBtn) feedLoginBtn.addEventListener("click", () => openModal("login"));

  const titleInput = $("#post-title");
  const titleCount = $("#title-count");
  if (titleInput && titleCount) {
    const upd = () => { titleCount.textContent = `${titleInput.value.length}/100`; };
    titleInput.addEventListener("input", upd);
    upd();
  }

  // anexar imagem ao post
  let composerImage = null;
  const attachBtn = $("#btn-attach");
  const postImageFile = $("#post-image-file");
  const composerImageBox = $("#composer-image");
  if (attachBtn && postImageFile) {
    attachBtn.addEventListener("click", () => postImageFile.click());
    postImageFile.addEventListener("change", () => {
      const file = postImageFile.files[0];
      if (!file) return;
      const bad = checkImage(file);
      const err = $("#composer-error");
      if (bad) { if (err) err.textContent = bad; postImageFile.value = ""; return; }
      composerImage = file;
      $("#composer-image-preview").src = URL.createObjectURL(file);
      composerImageBox.style.display = "flex";
    });
    $("#composer-image-remove").addEventListener("click", () => {
      composerImage = null; postImageFile.value = "";
      composerImageBox.style.display = "none";
    });
  }

  const publishBtn = $("#btn-publish");
  if (publishBtn) {
    publishBtn.addEventListener("click", async () => {
      const err = $("#composer-error"); err.textContent = "";
      const title = $("#post-title").value.trim();
      const body  = $("#post-textarea").value.trim();
      if (!title) { err.textContent = "O título é obrigatório."; return; }
      if (title.length > 100) { err.textContent = "O título deve ter no máximo 100 caracteres."; return; }
      if (!body) { err.textContent = "Escreva o conteúdo da publicação."; return; }

      let image_url = "";
      publishBtn.disabled = true;
      try {
        if (composerImage) {
          publishBtn.textContent = "Enviando imagem…";
          image_url = await uploadToStorage("posts", composerImage);
        }
      } catch (e) {
        err.textContent = "Erro ao enviar a imagem (verifique o bucket 'posts').";
        publishBtn.disabled = false; publishBtn.textContent = "Publicar";
        console.error(e); return;
      }
      publishBtn.textContent = "Publicar";

      const { ok, data } = await api("/api/posts", { method: "POST", body: { title, body, image_url } });
      publishBtn.disabled = false;
      if (ok) {
        $("#post-title").value = ""; $("#post-textarea").value = "";
        if (titleCount) titleCount.textContent = "0/100";
        composerImage = null;
        if (postImageFile) postImageFile.value = "";
        if (composerImageBox) composerImageBox.style.display = "none";
        renderFeed();
      } else {
        err.textContent = data.error || "Não foi possível publicar.";
      }
    });
  }

  let openComments = new Set(); // ids abertos, preservados entre re-renders

  async function renderFeed() {
    const list = $("#posts-list");
    if (!list) return;
    const { data } = await api("/api/posts");
    const posts = data.posts || [];
    list.innerHTML = "";

    if (!posts.length) {
      list.innerHTML = '<p class="no-posts">Nenhuma publicação ainda.</p>';
      return;
    }

    const me = currentUser ? currentUser.username : null;
    const admin = currentUser && currentUser.isAdmin;

    posts.forEach((post, idx) => {
      const mine = me && post.username === me;
      const canDelete = mine || admin;
      const el = document.createElement("div");
      el.className = "post";
      el.dataset.id = post.id;
      el.style.animationDelay = (idx * 0.05) + "s";
      el.innerHTML = `
        <div class="post-tools">
          ${mine ? `<button class="pt-edit" data-id="${post.id}">editar</button>` : ""}
          ${canDelete ? `<button class="pt-del" data-id="${post.id}">apagar</button>` : ""}
        </div>
        <div class="post-header">
          ${avatarHTML(post.author, post.authorAvatar, "post-avatar")}
          <div>
            <div class="post-author">${esc(post.author)}</div>
            <div class="post-date">${esc(post.date)}</div>
          </div>
        </div>
        <h3 class="post-title">${esc(post.title || "")}</h3>
        <div class="post-body">${esc(post.body).replace(/\n/g, "<br>")}</div>
        ${post.image ? `<img class="post-image" src="${esc(post.image)}" alt="" loading="lazy">` : ""}
        ${mine ? `
        <div class="post-edit">
          <input class="pe-title" maxlength="100" value="${esc(post.title || "")}">
          <textarea class="pe-body">${esc(post.body)}</textarea>
          <div class="pe-actions">
            <button class="pe-save" data-id="${post.id}">Salvar</button>
            <button class="pe-cancel">Cancelar</button>
          </div>
          <p class="pe-error"></p>
        </div>` : ""}
        <div class="post-actions">
          ${reactBtn(post, "heart")}
          ${reactBtn(post, "thumbsup")}
          ${reactBtn(post, "up")}
          <button class="action-btn toggle-btn" data-id="${post.id}" title="Comentar">
            ${ICONS.comment}
            <span>${post.comments.length ? post.comments.length : ""}</span>
          </button>
          ${reactBtn(post, "repost")}
        </div>
        <div class="comments-box" id="cb-${post.id}" style="display:${openComments.has(post.id) ? "block" : "none"}">
          ${post.comments.map(c => `
            <div class="comment">
              ${avatarHTML(c.author, c.authorAvatar, "comment-avatar")}
              <div class="comment-main">
                <div><span class="comment-author">${esc(c.author)}</span><span class="comment-text">${esc(c.text)}</span></div>
                <div class="comment-actions">
                  ${commentReactBtn(c, "heart")}${commentReactBtn(c, "thumbsup")}${commentReactBtn(c, "up")}
                </div>
              </div>
            </div>`).join("")}
          ${currentUser ? `
          <div class="comment-input-row">
            <input type="text" class="ci" data-id="${post.id}" placeholder="Escreva uma resposta...">
            <button class="btn-comment" data-id="${post.id}">Responder</button>
          </div>` : ""}
        </div>`;
      list.appendChild(el);
    });

    /* editar / apagar post */
    $$(".pt-edit", list).forEach(btn => btn.addEventListener("click", () => {
      const post = btn.closest(".post"); if (post) post.classList.add("editing");
    }));
    $$(".pe-cancel", list).forEach(btn => btn.addEventListener("click", () => {
      const post = btn.closest(".post"); if (post) post.classList.remove("editing");
    }));
    $$(".pe-save", list).forEach(btn => btn.addEventListener("click", async () => {
      const post = btn.closest(".post");
      const title = post.querySelector(".pe-title").value.trim();
      const body  = post.querySelector(".pe-body").value.trim();
      const err   = post.querySelector(".pe-error");
      const { ok, data } = await api(`/api/posts/${btn.dataset.id}/edit`, {
        method: "POST", body: { title, body },
      });
      if (ok) renderFeed(); else err.textContent = data.error || "Erro ao salvar.";
    }));
    $$(".pt-del", list).forEach(btn => btn.addEventListener("click", async () => {
      if (!confirm("Apagar esta publicação?")) return;
      const { ok } = await api(`/api/posts/${btn.dataset.id}/delete`, { method: "POST" });
      if (ok) renderFeed();
    }));

    /* reações (heart / thumbsup / up / repost) */
    $$(".react-btn", list).forEach(btn => btn.addEventListener("click", async () => {
      if (!currentUser) { openModal("login"); return; }
      const { ok } = await api(`/api/posts/${btn.dataset.id}/react`, {
        method: "POST", body: { type: btn.dataset.type },
      });
      if (ok) renderFeed();
    }));

    /* reações nas respostas (apenas as 3 curtidas) */
    $$(".creact-btn", list).forEach(btn => btn.addEventListener("click", async () => {
      if (!currentUser) { openModal("login"); return; }
      const { ok } = await api(`/api/comments/${btn.dataset.id}/react`, {
        method: "POST", body: { type: btn.dataset.type },
      });
      if (ok) renderFeed();
    }));

    /* toggle comentários */
    $$(".toggle-btn", list).forEach(btn => btn.addEventListener("click", () => {
      const id = +btn.dataset.id;
      const cb = $("#cb-" + id);
      const willOpen = cb.style.display === "none";
      cb.style.display = willOpen ? "block" : "none";
      willOpen ? openComments.add(id) : openComments.delete(id);
    }));

    /* enviar comentário */
    $$(".btn-comment", list).forEach(btn =>
      btn.addEventListener("click", () => sendComment(btn.dataset.id)));
    $$(".ci", list).forEach(input =>
      input.addEventListener("keydown", e => { if (e.key === "Enter") sendComment(input.dataset.id); }));
  }

  /* ícones SVG das reações */
  const ICONS = {
    heart:    '<svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>',
    thumbsup: '<svg viewBox="0 0 24 24"><path d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z"/></svg>',
    up:       '<svg viewBox="0 0 24 24"><path d="M12 4l-8 8h5v8h6v-8h5z"/></svg>',
    comment:  '<svg viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>',
    repost:   '<svg viewBox="0 0 24 24"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/></svg>',
  };
  const REACT_TITLES = { heart: "Amei", thumbsup: "Curtir", up: "Relevante", repost: "Repostar" };

  function reactBtn(post, type) {
    const r = (post.reactions && post.reactions[type]) || { count: 0, mine: false };
    return `<button class="action-btn react-btn react-${type} ${r.mine ? "active" : ""}"
                    data-id="${post.id}" data-type="${type}" title="${REACT_TITLES[type]}">
      ${ICONS[type]}<span>${r.count ? r.count : ""}</span>
    </button>`;
  }

  function avatarHTML(name, url, cls) {
    if (url) return `<div class="${cls}"><img src="${esc(url)}" alt="" loading="lazy"></div>`;
    return `<div class="${cls}">${esc((name || "?")[0]).toUpperCase()}</div>`;
  }

  function commentReactBtn(c, type) {
    const r = (c.reactions && c.reactions[type]) || { count: 0, mine: false };
    return `<button class="creact-btn react-${type} ${r.mine ? "active" : ""}"
                    data-id="${c.id}" data-type="${type}" title="${REACT_TITLES[type]}">
      ${ICONS[type]}<span>${r.count ? r.count : ""}</span>
    </button>`;
  }

  async function sendComment(id) {
    if (!currentUser) return;
    const input = $(`.ci[data-id="${id}"]`);
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;
    openComments.add(+id);
    const { ok } = await api(`/api/posts/${id}/comment`, { method: "POST", body: { text } });
    if (ok) renderFeed();
  }

  /* ═══════════ INTERAÇÕES DE HOVER ═══════════ */
  const cfg = window.SITE_CONFIG || { btnHover: "follow", animations: "on" };
  const animOff = cfg.animations === "off";

  /* botões magnéticos: seguem levemente o cursor (só no preset "follow") */
  if (cfg.btnHover === "follow" && !animOff) {
    $$("[data-magnetic]").forEach(el => {
      const strength = 0.35;
      el.style.transition = "transform 0.2s ease";
      el.addEventListener("mousemove", e => {
        const r = el.getBoundingClientRect();
        const x = e.clientX - r.left - r.width / 2;
        const y = e.clientY - r.top - r.height / 2;
        el.style.transform = `translate(${x * strength}px, ${y * strength}px)`;
      });
      el.addEventListener("mouseleave", () => { el.style.transform = ""; });
    });
  }

  /* tilt 3D + brilho que segue o mouse nos cards */
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!animOff) $$(".tilt").forEach(card => {
    card.addEventListener("mousemove", e => {
      const r = card.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width;
      const py = (e.clientY - r.top) / r.height;
      card.style.setProperty("--mx", px * 100 + "%");
      card.style.setProperty("--my", py * 100 + "%");
      if (!reduceMotion) {
        const rx = (0.5 - py) * 8;
        const ry = (px - 0.5) * 8;
        card.style.transform = `perspective(800px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-4px)`;
      }
    });
    card.addEventListener("mouseleave", () => { card.style.transform = ""; });
  });

  /* reveal ao rolar */
  const reveals = $$(".reveal");
  if (reveals.length) {
    if (animOff) {
      reveals.forEach(r => r.classList.add("in"));
    } else {
      const io = new IntersectionObserver(entries => {
        entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } });
      }, { threshold: 0.12 });
      reveals.forEach(r => io.observe(r));
    }
  }

  /* ═══════════ CARROSSEL DE PROJETOS (home) ═══════════ */
  (function initCarousel() {
    const viewport = $("#carousel-viewport");
    const track    = $("#carousel-track");
    const prev     = $("#carousel-prev");
    const next     = $("#carousel-next");
    if (!viewport || !track) return;

    let pos = 0; // deslocamento em px (a transição CSS suaviza)
    const maxScroll = () => Math.max(0, track.scrollWidth - viewport.clientWidth);
    const step = () => Math.max(viewport.clientWidth * 0.8, 280);

    function apply() {
      const max = maxScroll();
      pos = Math.min(Math.max(pos, 0), max);
      track.style.transform = `translateX(${-pos}px)`;
      const overflow = max > 2;
      prev.classList.toggle("show", overflow && pos > 2);
      next.classList.toggle("show", overflow && pos < max - 2);
    }
    prev.addEventListener("click", () => { pos -= step(); apply(); });
    next.addEventListener("click", () => { pos += step(); apply(); });
    window.addEventListener("resize", apply);
    window.addEventListener("load", apply);
    apply();
  })();

  /* ═══════════ FORMULÁRIO DE NOVO PROJETO ═══════════ */
  (function initProjectForm() {
    const swatches = $("#color-swatches");
    const accentInput = $("#accent-input");
    if (!swatches || !accentInput) return;

    const lettersInput = $("#pf-letters");
    const preview = $("#letter-preview");

    const hslToHex = (h, s, l) => {
      s /= 100; l /= 100;
      const k = n => (n + h / 30) % 12;
      const a = s * Math.min(l, 1 - l);
      const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
      const hx = x => Math.round(x * 255).toString(16).padStart(2, "0");
      return `#${hx(f(0))}${hx(f(8))}${hx(f(4))}`;
    };

    // ~200 cores distintas (ângulo áureo em HSL × 3 luminosidades = ~201)
    const colors = [];
    const lights = [46, 58, 70];
    for (let i = 0; i < 67; i++) {
      const hue = (i * 137.508) % 360;
      lights.forEach((L, j) => colors.push(hslToHex(hue, 66 + j * 9, L)));
    }

    function renderPreview() {
      if (!preview) return;
      const v = (lettersInput ? lettersInput.value : "").trim();
      const color = accentInput.value || "#c0001a";
      if (!v) { preview.classList.add("empty"); preview.innerHTML = "sem letra"; return; }
      preview.classList.remove("empty");
      preview.style.setProperty("--card-accent", color);
      preview.innerHTML = `<span class="pl-main">${esc(v[0])}</span>` +
        (v.length > 1 ? `<span class="pl-sub">${esc(v.slice(1))}</span>` : "");
    }

    function selectColor(hex) {
      accentInput.value = hex;
      $("#color-chip").style.background = hex;
      $("#color-hex").textContent = hex;
      swatches.querySelectorAll(".swatch").forEach(s =>
        s.classList.toggle("sel", s.dataset.color === hex));
      renderPreview();
    }

    colors.forEach(hex => {
      const s = document.createElement("span");
      s.className = "swatch"; s.dataset.color = hex; s.style.background = hex;
      s.title = hex;
      s.addEventListener("click", () => selectColor(hex));
      swatches.appendChild(s);
    });

    const initial = accentInput.value || colors[Math.floor(Math.random() * colors.length)];
    selectColor(initial);
    const rnd = $("#color-random");
    if (rnd) rnd.addEventListener("click", () =>
      selectColor(colors[Math.floor(Math.random() * colors.length)]));
    if (lettersInput) lettersInput.addEventListener("input", renderPreview);
    renderPreview();
  })();

  /* ═══════════ INIT ═══════════ */
  (async () => {
    // se o Supabase já tem sessão salva (localStorage), restabelece o login
    const { data: { session } } = await sb.auth.getSession();
    await syncBackend(session);
  })();
})();
