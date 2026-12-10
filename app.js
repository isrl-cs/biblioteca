{
const C = window.APP_CONFIG;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pal = ['#1f3fd1','#d1495b','#0f7b6c','#6a3fb5','#e07a1f','#22577a','#b5179e','#3a5a40','#9c6644','#264653','#c1121f','#5e548e'];
const hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return pal[h % pal.length]; };
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://')) ? u : '';
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2400); };

document.title = C.APP_NAME;
const sb = supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

let books = [], filter = 'all', me = null, isOwner = false, editing = null, pendingCover = null, signup = false, chan = null;

function show(id) { for (const s of ['login', 'noaccess', 'app']) $('#' + s).hidden = s !== id; }

/* ---------- Login ---------- */
$('#lToggle').onclick = () => {
  signup = !signup;
  $('#lBtn').textContent = signup ? 'Criar senha' : 'Entrar';
  $('#lToggle').textContent = signup ? 'Já tenho senha' : 'Primeira vez? Criar minha senha';
  $('#loginMsg').textContent = signup ? 'Use o e-mail que tem acesso à estante e escolha uma senha.' : 'Entre com seu e-mail e senha.';
};
$('#loginForm').onsubmit = async e => {
  e.preventDefault();
  const email = $('#lEmail').value.trim(), password = $('#lPass').value;
  $('#lBtn').disabled = true;
  try {
    if (signup) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error;
      if (!data.session) $('#loginMsg').textContent = 'Enviamos um e-mail de confirmação. Clique no link e depois entre aqui com sua senha.';
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (err) {
    $('#loginMsg').textContent = /Invalid login/i.test(err.message) ? 'E-mail ou senha incorretos.' : /confirm/i.test(err.message) ? 'Confirme seu e-mail pelo link que enviamos antes de entrar.' : 'Erro: ' + err.message;
  }
  $('#lBtn').disabled = false;
};
$('#outBtn').onclick = $('#naOut').onclick = async () => { await sb.auth.signOut(); };

sb.auth.onAuthStateChange((_ev, session) => { setTimeout(() => start(session), 0); });

async function start(session) {
  if (!session) { me = null; if (chan) { sb.removeChannel(chan); chan = null; } show('login'); return; }
  if (me === session.user.email) return;
  me = session.user.email;
  const { data: m, error: mErr } = await sb.from('members').select('email,is_owner').eq('email', me.toLowerCase());
  if (mErr) { show('noaccess'); $('#naEmail').textContent = me; $('#noaccess p').textContent = 'Não consegui consultar o acesso: ' + mErr.message; me = null; return; }
  const row = (m || [])[0];
  if (!row) { $('#naEmail').textContent = me; show('noaccess'); me = null; return; }
  isOwner = row.is_owner;
  $('#avatar').textContent = me[0].toUpperCase();
  $('#shareBtn').hidden = !isOwner;
  show('app');
  await load();
  chan = sb.channel('books').on('postgres_changes', { event: '*', schema: 'public', table: 'books' }, load).subscribe();
  let once = false; try { once = !localStorage.getItem('covers-ol'); localStorage.setItem('covers-ol', '1'); } catch (e) {}
  autoCovers(once);
}

/* ---------- Estante ---------- */
async function load() {
  const { data, error } = await sb.from('books').select('*').order('created_at');
  if (error) { $('#status').textContent = 'Não consegui carregar a estante: ' + error.message; return; }
  books = data; $('#status').textContent = ''; render();
}
const coverHTML = b => {
  const src = safeUrl(b.cover_url);
  return (src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="gen" style="background:linear-gradient(160deg,${hue(b.title)},${hue(b.author + 'x')})"><b>${esc(b.title)}</b><small>${esc(b.author)}</small></span>`) + (b.read ? '<span class="chk" aria-label="Lido">✓</span>' : '');
};
const itemHTML = (b, tog) => `<div class="item" data-id="${esc(b.id)}"><button class="cv" data-act="edit" aria-label="${esc(b.title)}">${coverHTML(b)}</button>
  <p class="it">${esc(b.title)}</p><p class="ia">${esc(b.author || 'Autor desconhecido')}</p>${tog ? `<button class="tog" data-act="tog" aria-pressed="${!!b.read}">${b.read ? 'Lido ✓' : 'Marcar como lido'}</button>` : ''}</div>`;
const rail = (sel, list) => { $(sel).innerHTML = list.length ? list.map(b => itemHTML(b)).join('') : '<p class="empty">Nada por aqui ainda.</p>'; };
const byNew = (x, y) => String(y.created_at).localeCompare(String(x.created_at));
const byUpd = (x, y) => String(y.updated_at).localeCompare(String(x.updated_at));
const pick = (list, seed) => list.length ? list[seed % list.length] : null;
function highlights() {
  const total = books.length, read = books.filter(b => b.read), unread = books.filter(b => !b.read), p = total ? Math.round(read.length * 100 / total) : 0;
  const day = Math.floor(Date.now() / 864e5);
  const next = pick(unread, day), last = [...read].sort(byUpd)[0];
  const counts = {}; books.forEach(b => { if (b.author) counts[b.author] = (counts[b.author] || 0) + 1; });
  const [topA, topN] = Object.entries(counts).sort((x, y) => y[1] - x[1])[0] || ['', 0];
  const bookCard = (lab, b, cap) => b ? `<div class="hl"><p class="lab">${lab}</p><button class="big" data-id="${esc(b.id)}" data-act="edit" style="background:${hue(b.title)}"><span class="art">${safeUrl(b.cover_url) ? `<img src="${esc(b.cover_url)}" alt="" referrerpolicy="no-referrer">` : ''}<span class="cv">${coverHTML({ ...b, read: false })}</span></span><span class="cap"><b>${esc(b.title)}</b>${esc(cap)}</span></button></div>` : '';
  $('#hl').innerHTML = [
    `<div class="hl"><p class="lab">Seu progresso</p><div class="big" style="background:linear-gradient(160deg,#ff8a5b,#e5446d 60%,#b8326d)"><span class="art"><span><span class="num">${p}%</span><br><span>da estante lida</span></span></span><span class="cap"><b>${read.length} de ${total} livros</b>${unread.length} esperando a vez</span></div></div>`,
    bookCard('Sugestão do dia', next, next ? next.author : ''),
    bookCard('Lido recentemente', last, last ? last.author : ''),
    topA ? `<div class="hl"><p class="lab">Autor mais presente</p><button class="big" data-author="${esc(topA)}" style="background:linear-gradient(160deg,#2b2d42,#0f4c75)"><span class="art"><span class="word">${esc(topA)}</span></span><span class="cap"><b>${topN} livros na estante</b>Toque para ver todos</span></button></div>` : ''
  ].join('');
}
function render() {
  const q = norm($('#q').value), s = $('#sort').value;
  $('#home').hidden = !!q;
  $('#allT').textContent = q ? 'Resultados' : 'Toda a estante';
  if (!q) {
    highlights();
    rail('#r-new', [...books].sort(byNew).slice(0, 20));
    rail('#r-unread', books.filter(b => !b.read).sort(() => 0).slice(0, 30));
    rail('#r-read', books.filter(b => b.read).sort(byUpd).slice(0, 30));
  }
  const key = b => { const a = String(b.author || '').trim().split(/\s+/); return norm(a[a.length - 1] + ' ' + b.title); };
  const list = books.filter(b => (filter === 'all' || (filter === 'read') === !!b.read) && (!q || norm(b.title + ' ' + b.author).includes(q)));
  list.sort(s === 'title' ? (x, y) => norm(x.title).localeCompare(norm(y.title)) : s === 'new' ? byNew : (x, y) => key(x).localeCompare(key(y)));
  $('#shelf').innerHTML = list.length ? list.map(b => itemHTML(b, true)).join('') : '<p class="empty">Nenhum livro encontrado.</p>';
}
async function save(b) {
  const row = { title: b.title, author: b.author, read: b.read, cover_url: b.cover_url || null, cover_checked: !!b.cover_checked, updated_at: new Date().toISOString() };
  const { error } = b.id ? await sb.from('books').update(row).eq('id', b.id) : await sb.from('books').insert(row);
  if (error) { toast('Erro ao salvar: ' + error.message); return false; }
  return true;
}
$('#app').addEventListener('click', async e => {
  const au = e.target.closest('[data-author]');
  if (au) { $('#q').value = au.dataset.author; render(); $('#allT').scrollIntoView({ behavior: 'smooth' }); return; }
  const btn = e.target.closest('[data-act]'); if (!btn) return;
  const host = btn.closest('[data-id]'); if (!host) return;
  const b = books.find(x => x.id === host.dataset.id); if (!b) return;
  if (btn.dataset.act === 'tog') { b.read = !b.read; render(); if (!(await save(b))) { b.read = !b.read; render(); } }
  else openDlg(b);
});
$('#avatar').onclick = e => { e.stopPropagation(); const m = $('#menu'); m.hidden = !m.hidden; $('#avatar').setAttribute('aria-expanded', !m.hidden); };
document.addEventListener('click', e => { if (!e.target.closest('.me')) $('#menu').hidden = true; });
document.querySelectorAll('.seg button').forEach(bt => bt.addEventListener('click', () => { filter = bt.dataset.f; document.querySelectorAll('.seg button').forEach(x => x.setAttribute('aria-pressed', x === bt)); render(); }));
$('#q').addEventListener('input', render); $('#sort').addEventListener('change', render);

/* ---------- Editar ---------- */
function preview() {
  const b = { title: $('#fT').value || 'Novo livro', author: $('#fA').value, read: $('#fR').checked, cover_url: pendingCover ?? (editing && editing.cover_url) };
  $('#pv').innerHTML = coverHTML(b);
}
function openDlg(b) {
  editing = b || null; pendingCover = null; $('#picks').innerHTML = '';
  $('#dlgT').textContent = b ? 'Editar livro' : 'Adicionar livro';
  $('#fT').value = b ? b.title : ''; $('#fA').value = b ? b.author || '' : ''; $('#fR').checked = b ? !!b.read : false;
  $('#delB').hidden = !b; $('#upNote').textContent = '';
  preview(); $('#dlg').showModal();
}
['#fT', '#fA'].forEach(s => $(s).addEventListener('input', preview)); $('#fR').addEventListener('change', preview);
$('#addBtn').onclick = () => openDlg(null);
$('#cancelB').onclick = () => $('#dlg').close();

async function gb(q) {
  const r = await fetch('https://www.googleapis.com/books/v1/volumes?maxResults=12&printType=books&q=' + encodeURIComponent(q));
  if (!r.ok) throw new Error(r.status === 429 ? 'limite do Google Livros, tente mais tarde' : 'busca falhou (' + r.status + ')');
  const d = await r.json();
  return (d.items || []).map(i => i.volumeInfo?.imageLinks?.thumbnail).filter(Boolean).map(u => u.replace('http://', 'https://').replace('&edge=curl', ''));
}
async function ol(params) {
  const r = await fetch('https://openlibrary.org/search.json?limit=10&fields=cover_i,title&' + new URLSearchParams(params));
  if (!r.ok) throw new Error('busca no Open Library falhou (' + r.status + ')');
  const d = await r.json();
  return (d.docs || []).filter(x => x.cover_i).map(x => `https://covers.openlibrary.org/b/id/${x.cover_i}-L.jpg`);
}
async function searchCovers(title, author) {
  const t = title.replace(/\(.*?\)/g, '').replace(/[–-]\s*Vol\.?\s*\d+/i, '').replace(/^Love:\s*/i, '').trim();
  const last = author ? author.split(/\s+/).pop() : '';
  let urls = [], err = null;
  const tries = [
    () => ol(last ? { title: t, author: last } : { title: t }),
    () => ol({ q: `${t} ${author || ''}`.trim() }),
    () => gb(`intitle:${t}` + (last ? ` inauthor:${last}` : ''))
  ];
  for (const f of tries) {
    try { urls = urls.concat(await f()); } catch (e) { err = e; }
    if (urls.length >= 3) break;
  }
  if (!urls.length && err) throw err;
  return [...new Set(urls)];
}
$('#findB').onclick = async () => {
  const t = $('#fT').value.trim(); if (!t) return;
  $('#upNote').textContent = 'Buscando capas…';
  try {
    const urls = await searchCovers(t, $('#fA').value.trim());
    $('#upNote').textContent = urls.length ? 'Toque na capa certa e depois em Salvar.' : 'Não achei capas. Tente enviar uma foto.';
    $('#picks').innerHTML = urls.map(u => `<button type="button" data-u="${esc(u)}" aria-pressed="false"><img src="${esc(u)}" alt="" referrerpolicy="no-referrer"></button>`).join('');
  } catch (err) { $('#upNote').textContent = 'Erro: ' + err.message; }
};
$('#picks').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  pendingCover = b.dataset.u; $('#picks').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); preview();
};
function shrink(file) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => { const r = Math.min(1, 700 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * r); c.height = Math.round(img.height * r); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src); c.toBlob(b => b ? res(b) : rej(new Error('imagem inválida')), 'image/jpeg', .85); };
    img.onerror = () => rej(new Error('não consegui abrir a imagem')); img.src = URL.createObjectURL(file);
  });
}
$('#file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  $('#upNote').textContent = 'Enviando foto…'; $('#saveB').disabled = true;
  try {
    const blob = await shrink(f); const path = crypto.randomUUID() + '.jpg';
    const { error } = await sb.storage.from('covers').upload(path, blob, { contentType: 'image/jpeg' });
    if (error) throw error;
    pendingCover = sb.storage.from('covers').getPublicUrl(path).data.publicUrl;
    $('#upNote').textContent = 'Foto pronta. Toque em Salvar.'; preview();
  } catch (err) { $('#upNote').textContent = 'Falha no envio: ' + err.message; }
  $('#saveB').disabled = false;
};
$('#form').onsubmit = async e => {
  e.preventDefault(); const title = $('#fT').value.trim(); if (!title) return;
  const b = editing ? { ...editing } : {};
  b.title = title; b.author = $('#fA').value.trim(); b.read = $('#fR').checked;
  if (pendingCover) { b.cover_url = pendingCover; b.cover_checked = true; }
  if (await save(b)) { $('#dlg').close(); toast(editing ? 'Livro atualizado' : 'Livro adicionado'); load(); }
};
$('#delB').onclick = async () => {
  const d = $('#delB'); if (!editing) return;
  if (d.dataset.c !== '1') { d.dataset.c = '1'; d.textContent = 'Confirmar exclusão'; setTimeout(() => { d.dataset.c = ''; d.textContent = 'Excluir'; }, 4000); return; }
  const { error } = await sb.from('books').delete().eq('id', editing.id);
  d.dataset.c = ''; d.textContent = 'Excluir';
  if (error) return toast('Erro ao excluir'); $('#dlg').close(); toast('Livro removido'); load();
};

/* ---------- Capas automáticas (Google Livros, do próprio aparelho) ---------- */
let coverRun = false;
async function autoCovers(force) {
  if (coverRun) return; coverRun = true;
  const todo = books.filter(b => !b.cover_url && (force || !b.cover_checked));
  let found = 0, i = 0, err = '';
  for (const b of todo) {
    if (!me) break;
    i++; $('#status').textContent = `Buscando capas: ${i} de ${todo.length} (${found} encontradas)`;
    try {
      const urls = await searchCovers(b.title, b.author);
      const url = urls[0] || null;
      const { error } = await sb.from('books').update({ cover_url: url, cover_checked: true }).eq('id', b.id);
      if (error) { err = error.message; break; }
      b.cover_checked = true; if (url) { b.cover_url = url; found++; render(); }
    } catch (e) { err = e.message; if (/limite|429|failed to fetch/i.test(e.message)) break; }
    await new Promise(r => setTimeout(r, 700));
  }
  $('#status').textContent = todo.length ? `Capas: ${found} encontradas` + (err ? `. Parou com erro: ${err}` : '') + (todo.length - found ? `. ${todo.length - found} sem capa, dá para enviar foto.` : '') : '';
  coverRun = false;
}
$('#coversBtn').onclick = () => { $('#menu').hidden = true; autoCovers(true); };

/* ---------- Compartilhar ---------- */
async function loadMembers() {
  const { data } = await sb.from('members').select('email,is_owner').order('added_at');
  $('#members').innerHTML = (data || []).map(m => `<li><span>${esc(m.email)}${m.is_owner ? ' (dona)' : ''}</span>${m.is_owner ? '' : `<button type="button" data-e="${esc(m.email)}">Remover</button>`}</li>`).join('');
}
$('#shareBtn').onclick = async () => { $('#menu').hidden = true; await loadMembers(); $('#shareDlg').showModal(); };
$('#shareClose').onclick = () => $('#shareDlg').close();
$('#shareForm').onsubmit = async e => {
  e.preventDefault(); const email = $('#mEmail').value.trim().toLowerCase(); if (!email) return;
  const { error } = await sb.from('members').insert({ email });
  if (error) return toast(/duplicate/.test(error.message) ? 'Esse e-mail já tem acesso' : 'Erro: ' + error.message);
  $('#mEmail').value = ''; toast('Acesso liberado'); loadMembers();
};
$('#members').onclick = async e => {
  const b = e.target.closest('button[data-e]'); if (!b) return;
  if (b.dataset.c !== '1') { b.dataset.c = '1'; b.textContent = 'Confirmar'; return; }
  await sb.from('members').delete().eq('email', b.dataset.e); loadMembers();
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
