import 'leaflet/dist/leaflet.css'
import './style.css'
import L from 'leaflet'
import { Capacitor } from '@capacitor/core'
import { Geolocation } from '@capacitor/geolocation'
import { api, configured } from './api.js'
import { EMOJI, emojiHTML } from './emoji.js'

const ROME = [41.9028, 12.4964]
const isNative = Capacitor.isNativePlatform()
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true

// Versione web (iPhone): la pagina occupa tutto lo schermo e si scosta da notch e barra in basso
if (!isNative) {
  const vp = document.querySelector('meta[name=viewport]')
  if (vp && !vp.content.includes('viewport-fit')) vp.content += ', viewport-fit=cover'
  document.documentElement.classList.add('web')
}
const TABS = {
  explore: { title: 'Esplora', icon: 'compass' },
  general: { title: 'General map', icon: 'map' },
  mine: { title: 'My map', icon: 'pin' },
  spot: { title: 'Spot', icon: 'camera' },
}

// Icone a linea (stile Lucide), disegnate in currentColor
const ICONS = {
  compass: '<circle cx="12" cy="12" r="9.5"/><path d="m15.8 8.2-2 5.6-5.6 2 2-5.6z"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
  pin: '<path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.2 9.2a2.9 2.9 0 0 1 5.6 1c0 1.9-2.8 2.4-2.8 4"/><path d="M12 17.3h.01"/>',
  refresh: '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6L20.5 8.5"/><path d="M20.5 3.5v5h-5"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="m9 6 6 6-6 6"/>',
}
// Tag dei luoghi (gli stessi valori ammessi dal database, vedi supabase/004_liste_tag.sql)
const TAGS = {
  natura: { e: '🌳', l: 'Natura' },
  vista: { e: '🌅', l: 'Bella vista' },
  panchine: { e: '🪑', l: 'Panchine' },
  bagni: { e: '🚻', l: 'Bagni' },
  sera: { e: '🌙', l: 'Sicuro di sera' },
  cani: { e: '🐕', l: 'Cani ok' },
}
const VIS = {
  private: { icon: '🔒', label: 'Privata', hint: 'Solo tu' },
  link: { icon: '🔗', label: 'Con link', hint: 'Chi riceve il link' },
  public: { icon: '🌍', label: 'Pubblica', hint: 'Tutti, in Esplora' },
}
// Canale Telegram di StayChill: novità e nuove versioni dell'APK
const TELEGRAM_URL = 'https://t.me/StayChillapp'
const TG_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.5 4.3 2.9 11.5c-1.3.5-1.3 1.2-.2 1.5l4.8 1.5 1.8 5.6c.2.6.4.8.8.8.4 0 .6-.2.9-.5l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.3-1.5zM9.4 14.3l8.3-7.6c.4-.3-.1-.5-.6-.2L7.6 13l-.1.1z"/></svg>'
const tgClosed = () => { try { return localStorage.getItem('tgClosed') === '1' } catch { return false } }
const tgBox = (closable) => (`
  <div class="tg">
    <a class="tg-main" href="${TELEGRAM_URL}" target="_blank" rel="noopener">
      <span class="tg-ico">${TG_SVG}</span>
      <span class="tg-txt"><b>Canale Telegram di StayChill</b><small>Novità, aggiornamenti e nuove versioni dell'app. Iscriviti per non perderle.</small></span>
    </a>
    ${closable ? `<button class="tg-x" id="tgClose" aria-label="Chiudi">${ico('close', 16)}</button>` : ''}
  </div>`)

// Link condivisi: aprono sempre la versione web (anche se condivisi dall'APK)
const SHARE_BASE = isNative ? 'https://lorisb400-code.github.io/staychill-app/' : location.origin + location.pathname
let pendingLink = (() => {
  const q = new URLSearchParams(location.search)
  if (q.get('lista')) return { kind: 'list', v: q.get('lista') }
  if (q.get('luogo')) return { kind: 'place', v: +q.get('luogo') }
  if (q.get('spot')) return { kind: 'spot', v: +q.get('spot') }
  return null
})()

const ico = (name, size = 22) =>
  `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`

const state = {
  user: null,
  username: '',
  admin: false,
  banned: false,
  tab: 'explore',
  me: null, // ultima posizione GPS nota
  places: [],
  myVotes: {},
  myTags: {},
  marks: [],
  spots: [],
  lists: [],
  tagFilter: null,
  placing: false,
}

const app = document.getElementById('app')
let map, layer, meMarker

// ---------------------------------------------------------------- utilità
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const $ = (sel, root = document) => root.querySelector(sel)
const fmtDate = (iso) => new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' })

function toast(msg, isError = false) {
  const t = $('#toast')
  if (!t) return alert(msg)
  t.textContent = msg
  t.className = 'toast show' + (isError ? ' error' : '')
  clearTimeout(toast._t)
  toast._t = setTimeout(() => (t.className = 'toast'), 3200)
}

async function busy(btn, fn) {
  if (btn) { btn.disabled = true; btn.dataset.label = btn.innerHTML; btn.innerHTML = '<span class="spinner"></span>' }
  try { return await fn() } catch (e) { toast(e.message || 'Qualcosa è andato storto', true) } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = btn.dataset.label }
  }
}

function distanceM(a, b) {
  const R = 6371000, toR = (d) => (d * Math.PI) / 180
  const dLat = toR(b.lat - a.lat), dLng = toR(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

function directionsLink(lat, lng) {
  if (isIOS) return `https://maps.apple.com/?daddr=${lat},${lng}`
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
}

// Ridimensiona e ricomprime la foto: così pesa poco e perde i metadati (GPS, data, telefono)
async function loadImage(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    // Safari più vecchi: passo da un <img>, che rispetta comunque l'orientamento
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      return { width: img.naturalWidth, height: img.naturalHeight, img }
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000) }
  }
}

async function compressImage(file, max = 1600) {
  const loaded = await loadImage(file)
  const bmp = loaded.img ? { width: loaded.width, height: loaded.height, close: null } : loaded
  const source = loaded.img || loaded
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height)
  bmp.close?.()
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Foto non leggibile'))), 'image/jpeg', 0.82))
}

// ---------------------------------------------------------------- login
function renderLogin(mode = 'login') {
  app.innerHTML = `
  <div class="auth">
    <div class="auth-brand">
      <div class="logo">${emojiHTML(4, 56)}</div>
      <h1>StayChill</h1>
      <p>La mappa dei posti, valutata da chi ci è stato.</p>
      <div class="auth-emojis">${[4, 3, 2, 1].map((n) => `<span>${emojiHTML(n, 26)}</span>`).join('')}</div>
    </div>
    <form class="auth-card" id="authForm" novalidate>
      <div class="seg">
        <button type="button" data-mode="login" class="${mode === 'login' ? 'on' : ''}">Accedi</button>
        <button type="button" data-mode="signup" class="${mode === 'signup' ? 'on' : ''}">Registrati</button>
      </div>
      ${mode === 'signup' ? '<label>Nome utente<input name="username" autocomplete="username" maxlength="20" placeholder="come ti vedono gli altri" required></label>' : ''}
      <label>Email<input name="email" type="email" autocomplete="email" required></label>
      <label>Password<input name="password" type="password" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}" minlength="6" required></label>
      <button class="btn primary" type="submit">${mode === 'signup' ? 'Crea account' : 'Entra'}</button>
      ${pendingLink ? `<p class="hint">Accedi per aprire ${pendingLink.kind === 'list' ? 'la lista' : 'il posto'} che ti hanno condiviso.</p>` : ''}
      ${!configured ? '<p class="hint">Modalità demo: i dati non vengono salvati.</p>' : ''}
    </form>
    ${installHint()}
    <div id="toast" class="toast"></div>
  </div>`
  app.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => renderLogin(b.dataset.mode)))
  $('#authForm').onsubmit = (e) => {
    e.preventDefault()
    const f = new FormData(e.target)
    const email = String(f.get('email') || '').trim()
    const password = String(f.get('password') || '')
    const username = String(f.get('username') || '').trim()
    if (!email || password.length < 6) return toast('Inserisci email e una password di almeno 6 caratteri.', true)
    if (mode === 'signup' && username.length < 3) return toast('Il nome utente deve avere almeno 3 caratteri.', true)
    busy(e.target.querySelector('button[type=submit]'), async () => {
      if (mode === 'signup') {
        const { needsConfirm } = await api.signUp(email, password, username)
        if (needsConfirm) toast('Ti abbiamo mandato una email: conferma e poi accedi.')
      } else {
        await api.signIn(email, password)
      }
    })
  }
}

function installHint() {
  if (isNative || isStandalone || !isIOS) return ''
  return `<div class="install">
    <b>Installala sull'iPhone</b>
    <span>In Safari tocca <i class="share">⬆︎</i> <b>Condividi</b>, poi <b>Aggiungi alla schermata Home</b>.</span>
  </div>`
}

// ---------------------------------------------------------------- shell
function renderShell() {
  app.innerHTML = `
  <header class="top">
    <button class="search-pill" id="searchBtn" aria-label="Cerca">
      <span class="brand-dot">${emojiHTML(4, 20)}</span>
      <span class="sp-txt">Cerca su StayChill</span>
      ${ico('search', 20)}
    </button>
    <a class="tg-top" href="${TELEGRAM_URL}" target="_blank" rel="noopener" aria-label="Canale Telegram di StayChill">${TG_SVG}</a>
    <button class="avatar" id="accountBtn" aria-label="Account">${esc((state.username || '?').slice(0, 1).toUpperCase())}</button>
  </header>
  <main class="stage">
    <div class="search" id="search" hidden>
      <form class="search-bar" id="searchForm" autocomplete="off">
        <input id="searchInput" type="search" enterkeyhint="search" placeholder="Cerca un luogo, una via, una città…">
        <button type="button" class="icon-btn" id="searchClose" aria-label="Chiudi">${ico('close', 20)}</button>
      </form>
      <div class="search-results" id="searchResults"></div>
    </div>
    <div class="explore" id="explore"><p class="ex-loading"><span class="spinner"></span></p></div>
    <div class="tag-bar" id="tagBar"></div>
    <div id="map"></div>
    <div class="crosshair" id="crosshair" hidden><div></div></div>
    <div class="place-bar" id="placeBar" hidden>
      <span>Sposta la mappa sul punto</span>
      <button class="btn ghost" id="placeCancel">Annulla</button>
      <button class="btn primary" id="placeOk">Qui</button>
    </div>
    <div class="map-tools">
      <button class="icon-btn round" id="legendBtn" aria-label="Legenda">${ico('help', 20)}</button>
      <button class="icon-btn round" id="refreshBtn" aria-label="Aggiorna">${ico('refresh', 20)}</button>
      <button class="icon-btn round" id="locateBtn" aria-label="La mia posizione">${ico('locate', 20)}</button>
    </div>
    <button class="fab" id="fab" aria-label="Aggiungi">${ico('plus', 30)}</button>
  </main>
  <nav class="tabs">
    ${Object.entries(TABS).map(([k, t]) => `<button data-tab="${k}"><span class="ti">${ico(t.icon, 22)}</span><span>${t.title}</span></button>`).join('')}
  </nav>
  <div class="backdrop" id="backdrop"></div>
  <section class="sheet" id="sheet" aria-live="polite"><div class="grip"></div><div id="sheetBody"></div></section>
  <div id="toast" class="toast"></div>`

  map = L.map('map', { zoomControl: false, attributionControl: true }).setView(ROME, 13)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
  }).addTo(map)
  layer = L.layerGroup().addTo(map)

  app.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)))
  $('#fab').onclick = startPlacing
  $('#placeCancel').onclick = stopPlacing
  $('#placeOk').onclick = confirmPlacing
  $('#locateBtn').onclick = () => locate(true)
  $('#refreshBtn').onclick = (e) => busy(e.currentTarget, () => loadTab(true))
  $('#legendBtn').onclick = showLegend
  $('#accountBtn').onclick = showAccount
  $('#searchBtn').onclick = openSearch
  $('#searchClose').onclick = closeSearch
  $('#searchForm').onsubmit = (e) => { e.preventDefault(); runSearch(true) }
  $('#searchInput').oninput = () => { clearTimeout(runSearch._t); runSearch._t = setTimeout(() => runSearch(false), 450) }
  $('#backdrop').onclick = closeSheet
  enableSheetDrag()

  switchTab('explore')
  locate(false)
  if (!tourSeen()) showTour()
}

// ---------------------------------------------------------------- mini tutorial
// Compare una volta per dispositivo; alzare TOUR_VERSION quando ci sono novità da raccontare.
const TOUR_VERSION = '2'
const tourSeen = () => { try { return localStorage.getItem('tour') === TOUR_VERSION } catch { return true } }

function tourSteps() {
  const steps = [
    { art: `<span class="tour-logo">${emojiHTML(4, 64)}</span>`, title: 'Benvenuto nella nuova StayChill',
      text: 'Nuova grafica, mappa a tutto schermo e un po\' di novità. Te le mostriamo in 30 secondi.' },
    { art: `<div class="tour-emo">${[4, 3, 2, 1].map((n) => `<span>${emojiHTML(n, 34)}<small>${EMOJI[n].label}</small></span>`).join('')}</div>`, title: 'Vota i posti',
      text: 'Su ogni posto scegli un\'emoji: da <b>Vai chill</b> ad <b>Assolutamente no</b>. Sulla mappa vince quella più votata.' },
    { art: `<span class="tour-ico">${ico('compass', 56)}</span>`, title: 'Esplora',
      text: 'La nuova prima schermata: spot recenti, i posti più chill vicino a te e quelli che aspettano il tuo voto.' },
    { art: `<div class="chips tour-chips">${Object.values(TAGS).map((t) => `<span class="chip">${t.e} ${t.l}</span>`).join('')}</div>`, title: 'Tag e filtri',
      text: 'Quando voti puoi dire com\'è un posto: natura, bagni, sicuro di sera, cani ok… Sulla General map filtri per tag e trovi solo quello che ti serve.' },
    { art: `<span class="tour-ico">📚</span>`, title: 'Le tue liste',
      text: 'Raccogli posti e spot in liste, tipo "Serata chill a Roma". Tienile per te, mandale con un link o rendile pubbliche per tutti.' },
    { art: `<span class="tour-ico">🔗</span>`, title: 'Condividi',
      text: 'Ogni posto, spot e lista ha il tasto <b>Condividi</b>: lo mandi su WhatsApp e chi lo apre ci arriva dritto.' },
    { art: `<div class="tour-bdg">${['👣', '🧭', '🏅', '🚩', '📸', '📚'].map((e) => `<span>${e}</span>`).join('')}</div>`, title: 'Badge',
      text: 'Vota, aggiungi posti, pubblica spot e crea liste: sblocchi i badge. Li trovi in Esplora e nel tuo profilo.' },
  ]
  steps.push({ art: `<span class="tour-ico tg-big">${TG_SVG}</span>`, title: 'Resta aggiornato',
    text: 'Novità, aggiornamenti e nuove versioni dell\'app escono sul canale Telegram di StayChill. Iscriviti per non perderle.', tg: true })
  return steps
}

function showTour(start = 0) {
  const steps = tourSteps()
  let i = start
  document.querySelector('.tour')?.remove()
  const el = document.createElement('div')
  el.className = 'tour'
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-modal', 'true')
  document.body.appendChild(el)
  const done = () => { try { localStorage.setItem('tour', TOUR_VERSION) } catch {} el.remove() }
  const render = () => {
    const s = steps[i], last = i === steps.length - 1
    el.innerHTML = `
      <div class="tour-card">
        ${last ? '' : '<button class="tour-skip" id="tourSkip">Salta</button>'}
        <div class="tour-art" key="${i}">${s.art}</div>
        <h2>${s.title}</h2>
        <p>${s.text}</p>
        ${s.tg ? `<a class="btn ghost wide tour-tg" href="${TELEGRAM_URL}" target="_blank" rel="noopener">Apri il canale Telegram</a>` : ''}
        <div class="tour-dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
        <div class="tour-nav">
          ${i > 0 ? '<button class="btn ghost" id="tourBack">Indietro</button>' : '<span></span>'}
          <button class="btn primary" id="tourNext">${last ? 'Inizia' : 'Avanti'}</button>
        </div>
      </div>`
    const skip = $('#tourSkip'); if (skip) skip.onclick = done
    $('#tourNext').onclick = () => (last ? done() : (i++, render()))
    const back = $('#tourBack'); if (back) back.onclick = () => { i--; render() }
  }
  let x0 = null
  el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX }, { passive: true })
  el.addEventListener('touchend', (e) => {
    if (x0 == null) return
    const dx = e.changedTouches[0].clientX - x0
    x0 = null
    if (dx < -50 && i < steps.length - 1) { i++; render() } else if (dx > 50 && i > 0) { i--; render() }
  })
  render()
}

// ---------------------------------------------------------------- ricerca
let searchMarker = null
let searchSeq = 0

function openSearch() {
  closeSheet()
  stopPlacing()
  $('#search').hidden = false
  const inp = $('#searchInput')
  inp.focus()
  // carica anche le sezioni non ancora aperte, così la ricerca trova tutto
  Promise.all([
    state.places.length ? null : api.listPlaces().then((r) => (state.places = r)),
    state.spots.length ? null : api.listSpots().then((r) => (state.spots = r)),
    state.marks.length ? null : api.listMarks().then((r) => (state.marks = r)),
  ]).catch(() => {})
  if (inp.value) runSearch(false)
}
function closeSearch() {
  $('#search').hidden = true
  $('#searchResults').innerHTML = ''
  $('#searchInput').blur()
}

function norm(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

// Cerca indirizzi e luoghi su OpenStreetMap (servizio gratuito Photon)
async function geocode(q) {
  const c = map.getCenter()
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&lat=${c.lat.toFixed(4)}&lon=${c.lng.toFixed(4)}`
  const res = await fetch(url)
  if (!res.ok) throw new Error('Ricerca non disponibile, riprova tra poco.')
  const data = await res.json()
  return (data.features || []).map((f) => {
    const p = f.properties || {}
    const street = [p.street, p.housenumber].filter(Boolean).join(' ')
    const title = p.name || street || p.city || p.county || 'Luogo'
    const sub = [p.name && street ? street : null, p.postcode, p.city || p.town || p.village, p.state, p.country !== 'Italia' && p.country !== 'Italy' ? p.country : null]
      .filter((x) => x && x !== title).join(', ')
    const [lng, lat] = f.geometry.coordinates
    const big = ['city', 'town', 'state', 'county', 'country', 'region'].includes(p.type) || p.osm_value === 'city'
    return { title, sub, lat, lng, zoom: big ? 13 : 17 }
  })
}

async function runSearch(submitted) {
  const q = $('#searchInput').value.trim()
  const box = $('#searchResults')
  if (q.length < 2) { box.innerHTML = ''; return }
  const seq = ++searchSeq
  const nq = norm(q)

  // 1) prima i risultati di StayChill (già in memoria)
  const local = []
  for (const p of state.places) if (norm(p.name).includes(nq)) local.push({ kind: 'place', id: p.id, title: p.name, sub: 'General map', icon: p.winner ? emojiHTML(p.winner, 22) : '📍', lat: p.lat, lng: p.lng })
  for (const s of state.spots) if (norm(s.title).includes(nq)) local.push({ kind: 'spot', id: s.id, title: s.title, sub: 'Spot', icon: '📸', lat: s.lat, lng: s.lng })
  for (const m of state.marks) if (norm(m.note).includes(nq)) local.push({ kind: 'mark', id: m.id, title: m.note, sub: 'My map', icon: emojiHTML(m.emoji, 22), lat: m.lat, lng: m.lng })

  const render = (geo, loading, err) => {
    if (seq !== searchSeq) return
    box.innerHTML = `
      ${local.length ? `<p class="sr-head">Su StayChill</p>${local.slice(0, 6).map((r, i) => `
        <button class="sr" data-local="${i}"><span class="sr-ico">${r.icon}</span><span class="sr-txt"><b>${esc(r.title)}</b><small>${r.sub}</small></span></button>`).join('')}` : ''}
      <p class="sr-head">Sulla mappa</p>
      ${loading ? '<p class="sr-note"><span class="spinner"></span></p>' : ''}
      ${err ? `<p class="sr-note">${esc(err)}</p>` : ''}
      ${geo && !geo.length && !loading ? '<p class="sr-note">Nessun risultato.</p>' : ''}
      ${(geo || []).map((r, i) => `
        <button class="sr" data-geo="${i}"><span class="sr-ico">📍</span><span class="sr-txt"><b>${esc(r.title)}</b><small>${esc(r.sub)}</small></span></button>`).join('')}`
    box.querySelectorAll('[data-local]').forEach((b) => (b.onclick = () => pickLocal(local[+b.dataset.local])))
    box.querySelectorAll('[data-geo]').forEach((b) => (b.onclick = () => pickGeo(geo[+b.dataset.geo])))
  }

  render(null, true)
  try {
    const geo = await geocode(q)
    render(geo, false)
    if (submitted && !local.length && geo.length === 1) pickGeo(geo[0])
  } catch (e) {
    render([], false, navigator.onLine === false ? 'Sei offline.' : e.message)
  }
}

function pickGeo(r) {
  closeSearch()
  if (state.tab === 'explore') switchTab('general')
  map.flyTo([r.lat, r.lng], r.zoom, { duration: 0.8 })
  if (searchMarker) searchMarker.remove()
  searchMarker = L.marker([r.lat, r.lng], {
    icon: L.divIcon({ className: 'pin-wrap', html: '<div class="search-pin"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
    interactive: false,
  }).addTo(map)
  setTimeout(() => { searchMarker?.remove(); searchMarker = null }, 15000)
}

function pickLocal(r) {
  closeSearch()
  const tab = r.kind === 'place' ? 'general' : r.kind === 'spot' ? 'spot' : 'mine'
  if (state.tab !== tab) switchTab(tab)
  map.flyTo([r.lat, r.lng], 17, { duration: 0.6 })
  setTimeout(() => (r.kind === 'place' ? openPlace(r.id) : r.kind === 'spot' ? openSpot(r.id) : openMark(r.id)), 650)
}

function switchTab(tab) {
  state.tab = tab
  stopPlacing()
  closeSheet()
  app.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab))
  app.dataset.view = tab
  $('#explore').hidden = tab !== 'explore'
  $('#fab').className = 'fab fab-' + tab
  loadTab()
}

async function loadTab(force = false) {
  const tab = state.tab
  try {
    if (tab === 'explore') {
      const [places, mv, spots, marks, lists] = await Promise.all([
        api.listPlaces(), api.myVotes(state.user.id), api.listSpots(), api.listMarks(),
        api.listFeed().catch(() => []), // le liste esistono solo dopo aver eseguito 004_liste_tag.sql
      ])
      Object.assign(state, { places, myVotes: mv.votes, myTags: mv.tags, spots, marks, lists })
    } else if (tab === 'general') {
      const [places, mv] = await Promise.all([api.listPlaces(), api.myVotes(state.user.id)])
      state.places = places; state.myVotes = mv.votes; state.myTags = mv.tags
    } else if (tab === 'mine') {
      state.marks = await api.listMarks()
    } else {
      state.spots = await api.listSpots()
    }
    if (state.tab === tab) tab === 'explore' ? renderExplore() : drawMarkers()
    if (force) toast('Aggiornato')
    refreshAdminBadge()
    if (tab === 'explore') openPendingLink()
  } catch (e) {
    toast(e.message, true)
  }
}

// Pallino sul tasto 👤 con il numero di cose da controllare (solo admin)
async function refreshAdminBadge() {
  if (!state.admin) return
  try {
    const { places, spots } = await api.adminQueue()
    const n = places.length + spots.length
    const btn = $('#accountBtn')
    if (btn) btn.dataset.badge = n > 0 ? String(n) : ''
  } catch { /* ignora: la tabella potrebbe non esistere ancora */ }
}

// ---------------------------------------------------------------- marker
function pin(inner, cls = '', badge = '') {
  return L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin ${cls}">${inner}${badge ? `<b class="badge">${badge}</b>` : ''}</div>`,
    iconSize: [44, 52],
    iconAnchor: [22, 50],
  })
}

function renderTagBar() {
  const bar = $('#tagBar')
  if (!bar) return
  const f = state.tagFilter
  bar.innerHTML = `<button class="chip ${f ? '' : 'on'}" data-tag="">Tutti</button>` +
    Object.entries(TAGS).map(([k, t]) => `<button class="chip ${f === k ? 'on' : ''}" data-tag="${k}">${t.e} ${t.l}</button>`).join('')
  bar.querySelectorAll('[data-tag]').forEach((b) => (b.onclick = () => {
    state.tagFilter = b.dataset.tag || null
    renderTagBar()
    drawMarkers()
  }))
}

function drawMarkers() {
  layer.clearLayers()
  if (state.tab === 'general') {
    renderTagBar()
    for (const p of state.places) {
      if (state.tagFilter && !(p.tags || []).includes(state.tagFilter)) continue
      const inner = p.winner ? emojiHTML(p.winner, 26) : '<span class="q">?</span>'
      const cls = (p.winner ? `w${p.winner}` : 'empty') + (p.hidden ? ' is-hidden' : '')
      L.marker([p.lat, p.lng], { icon: pin(inner, cls, p.total > 1 ? p.total : '') })
        .on('click', () => openPlace(p.id))
        .addTo(layer)
    }
  } else if (state.tab === 'mine') {
    for (const m of state.marks) {
      L.marker([m.lat, m.lng], { icon: pin(emojiHTML(m.emoji, 26), `w${m.emoji} mine`) })
        .on('click', () => openMark(m.id))
        .addTo(layer)
    }
  } else {
    for (const s of state.spots) {
      const icon = L.divIcon({
        className: 'pin-wrap',
        html: `<div class="photo-pin${s.hidden ? ' is-hidden' : ''}${s.approved === false ? ' is-pending' : ''}"><img src="${esc(api.photoUrl(s.photo_path))}" alt="" loading="lazy"></div>`,
        iconSize: [52, 60],
        iconAnchor: [26, 58],
      })
      L.marker([s.lat, s.lng], { icon }).on('click', () => openSpot(s.id)).addTo(layer)
    }
  }
}

// ---------------------------------------------------------------- posizione
async function locate(fly) {
  try {
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000 })
    const ll = [pos.coords.latitude, pos.coords.longitude]
    const first = !state.me
    state.me = { lat: ll[0], lng: ll[1] }
    if (first && state.tab === 'explore') renderExplore()
    if (!meMarker) {
      meMarker = L.marker(ll, { icon: L.divIcon({ className: 'pin-wrap', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, zIndexOffset: 1000 }).addTo(map)
    } else meMarker.setLatLng(ll)
    map.flyTo(ll, Math.max(map.getZoom(), 15), { duration: fly ? 0.8 : 0 })
  } catch {
    if (fly) toast('Non riesco a trovare la tua posizione. Controlla che il GPS sia attivo e che l\'app abbia il permesso.', true)
  }
}

// ---------------------------------------------------------------- aggiunta punto
function startPlacing() {
  closeSheet()
  state.placing = true
  $('#crosshair').hidden = false
  $('#placeBar').hidden = false
  $('#fab').hidden = true
}
function stopPlacing() {
  state.placing = false
  const c = $('#crosshair'); if (c) c.hidden = true
  const b = $('#placeBar'); if (b) b.hidden = true
  const f = $('#fab'); if (f) f.hidden = false
}
function confirmPlacing() {
  const c = map.getCenter()
  stopPlacing()
  const at = { lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6) }
  if (state.tab === 'general') newPlaceForm(at)
  else if (state.tab === 'mine') newMarkForm(at)
  else newSpotForm(at)
}

function tagPicker(selected = [], disabled = false) {
  return `<div class="chips">${Object.entries(TAGS).map(([k, t]) => `
    <button type="button" class="chip ${selected.includes(k) ? 'on' : ''}" data-mytag="${k}" ${disabled ? 'disabled' : ''}>${t.e} ${t.l}</button>`).join('')}</div>`
}

// ---------------------------------------------------------------- condivisione
async function share(title, param, value) {
  const url = `${SHARE_BASE}?${param}=${encodeURIComponent(value)}`
  if (navigator.share) {
    try { await navigator.share({ title, text: `${title} su StayChill`, url }); return } catch (e) { if (e.name === 'AbortError') return }
  }
  try { await navigator.clipboard.writeText(url); toast('Link copiato: incollalo dove vuoi') } catch { prompt('Copia il link:', url) }
}

function openPendingLink() {
  const l = pendingLink
  if (!l) return
  pendingLink = null
  const q = new URLSearchParams(location.search)
  ;['lista', 'luogo', 'spot'].forEach((k) => q.delete(k))
  history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : ''))
  if (l.kind === 'list') return openList(l.v)
  const arr = l.kind === 'place' ? state.places : state.spots
  const o = arr.find((x) => x.id === l.v)
  if (!o) return toast('Questo posto non è più disponibile.', true)
  pickLocal({ kind: l.kind, id: o.id, lat: o.lat, lng: o.lng })
}

function emojiPicker(selected) {
  return `<div class="picker">${[1, 2, 3, 4].map((n) => `
    <button type="button" class="pick w${n} ${selected === n ? 'on' : ''}" data-emoji="${n}">
      ${emojiHTML(n, 34)}<span>${EMOJI[n].label}</span>
    </button>`).join('')}</div>`
}

// ---------------------------------------------------------------- sheet
function openSheet(html) {
  $('#sheetBody').innerHTML = html
  const s = $('#sheet')
  s.style.transform = ''
  s.classList.add('open')
  $('#backdrop').classList.add('show')
  return $('#sheetBody')
}
function closeSheet() {
  $('#sheet')?.classList.remove('open')
  $('#backdrop')?.classList.remove('show')
}
function enableSheetDrag() {
  const s = $('#sheet')
  let y0 = null, dy = 0
  s.addEventListener('touchstart', (e) => {
    if (s.scrollTop > 0 && !e.target.closest('.grip')) return
    y0 = e.touches[0].clientY; dy = 0
  }, { passive: true })
  s.addEventListener('touchmove', (e) => {
    if (y0 == null) return
    dy = Math.max(0, e.touches[0].clientY - y0)
    if (dy > 0) s.style.transform = `translateY(${dy}px)`
  }, { passive: true })
  s.addEventListener('touchend', () => {
    if (y0 == null) return
    s.style.transform = ''
    if (dy > 90) closeSheet()
    y0 = null
  })
}

// ---------------------------------------------------------------- 0. ESPLORA
const fmtDist = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`)

function renderExplore() {
  const box = $('#explore')
  if (!box) return
  const me = state.me
  const near = (arr) => (me ? arr.map((o) => ({ o, d: distanceM(me, o) })).sort((a, b) => a.d - b.d) : arr.map((o) => ({ o, d: null })))
  const visible = state.places.filter((p) => !p.hidden)
  const chill = near(visible.filter((p) => p.winner === 4)).slice(0, 5)
  const toVote = near(visible.filter((p) => state.myVotes[p.id] == null)).slice(0, 3)
  const spots = state.spots.filter((s) => s.approved !== false && !s.hidden).slice(0, 10)
  const mySpots = state.spots.filter((s) => s.user_id === state.user.id).length
  const dist = (d) => (d == null ? '' : ` · ${fmtDist(d)}`)
  const myLists = state.lists.filter((l) => l.user_id === state.user.id || l.saved)
  const communityLists = state.lists.filter((l) => l.visibility === 'public' && l.user_id !== state.user.id).slice(0, 10)

  const row = ({ o, d }, cta) => `
    <button class="ex-row" data-place="${o.id}">
      <span class="ex-ico ${o.winner ? 'w' + o.winner : 'empty'}">${o.winner ? emojiHTML(o.winner, 26) : '<span class="q">?</span>'}</span>
      <span class="ex-txt"><b>${esc(o.name)}</b><small>${o.winner ? EMOJI[o.winner].label + ' · ' : ''}${o.total} ${o.total === 1 ? 'voto' : 'voti'}${dist(d)}${o.tags?.length ? ' · ' + o.tags.map((t) => TAGS[t]?.e || '').join('') : ''}</small></span>
      ${cta ? '<span class="ex-cta">Vota</span>' : ico('arrow', 18)}
    </button>`

  box.innerHTML = `
    <div class="ex-hello">
      <h1>Ciao${state.username ? ' ' + esc(state.username) : ''} 👋</h1>
      <p>${me ? 'Ecco cosa c\'è di chill intorno a te.' : 'Attiva la posizione per vedere cosa c\'è vicino a te.'}</p>
    </div>
    <div class="ex-stats">
      <div><b>${Object.keys(state.myVotes).length}</b><span>voti dati</span></div>
      <div><b>${state.marks.length}</b><span>posti salvati</span></div>
      <div><b>${mySpots}</b><span>spot pubblicati</span></div>
    </div>

    ${tgClosed() ? '' : tgBox(true)}

    ${badgesHTML()}

    <div class="ex-head"><h2>Spot recenti</h2><button class="ex-more" data-go="spot">Mappa ${ico('arrow', 16)}</button></div>
    <div class="ex-rail">
      ${spots.map((s) => `
        <button class="ex-card" data-spot="${s.id}">
          <img src="${esc(api.photoUrl(s.photo_path))}" alt="" loading="lazy">
          <span><b>${esc(s.title)}</b><small>di ${esc(s.username || 'utente')}${me ? ' · ' + fmtDist(distanceM(me, s)) : ''}</small></span>
        </button>`).join('')}
      <button class="ex-card add" data-add="spot">${ico('plus', 28)}<span><b>Pubblica uno spot</b><small>Foto di un posto bello</small></span></button>
    </div>

    ${communityLists.length ? `
    <div class="ex-head"><h2>Liste della community</h2></div>
    <div class="ex-rail">${communityLists.map(listCard).join('')}</div>` : ''}

    <div class="ex-head"><h2>I più chill ${me ? 'vicino a te' : ''}</h2><button class="ex-more" data-go="general">Mappa ${ico('arrow', 16)}</button></div>
    <div class="ex-list">
      ${chill.length ? chill.map((x) => row(x)).join('') : `<button class="ex-empty" data-add="general">${ico('plus', 20)} Nessun posto “Vai chill” ancora: aggiungine uno</button>`}
    </div>

    ${toVote.length ? `
    <div class="ex-head"><h2>Ci sei stato?</h2></div>
    <p class="ex-sub">Il tuo voto aiuta gli altri a scegliere dove andare.</p>
    <div class="ex-list">${toVote.map((x) => row(x, true)).join('')}</div>` : ''}

    <div class="ex-head"><h2>Le tue liste</h2></div>
    <div class="ex-rail">
      ${myLists.map(listCard).join('')}
      <button class="ex-card list add" id="exNewList">${ico('plus', 28)}<span><b>Nuova lista</b><small>Raccogli i tuoi posti</small></span></button>
    </div>`

  bindBadges(box)
  const tgX = $('#tgClose')
  if (tgX) tgX.onclick = () => { try { localStorage.setItem('tgClosed', '1') } catch {} tgX.parentElement.remove() }
  box.querySelectorAll('[data-list]').forEach((b) => (b.onclick = () => busy(null, () => openList(b.dataset.list))))
  $('#exNewList').onclick = () => listForm()
  const place = (id) => state.places.find((p) => p.id === id)
  box.querySelectorAll('[data-place]').forEach((b) => (b.onclick = () => {
    const p = place(+b.dataset.place)
    if (p) pickLocal({ kind: 'place', id: p.id, lat: p.lat, lng: p.lng })
  }))
  box.querySelectorAll('[data-spot]').forEach((b) => (b.onclick = () => {
    const s = state.spots.find((x) => x.id === +b.dataset.spot)
    if (s) pickLocal({ kind: 'spot', id: s.id, lat: s.lat, lng: s.lng })
  }))
  box.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => switchTab(b.dataset.go)))
  box.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => { switchTab(b.dataset.add); startPlacing() }))
}

// ---------------------------------------------------------------- 1. GENERAL MAP
function newPlaceForm(at) {
  const near = state.places
    .map((p) => ({ p, d: distanceM(at, p) }))
    .filter((x) => x.d < 60)
    .sort((a, b) => a.d - b.d)[0]

  const body = openSheet(`
    <h2>Nuovo luogo</h2>
    ${near ? `<div class="notice">C'è già <b>${esc(near.p.name)}</b> a ${Math.round(near.d)} m. Meglio votare quello, così i voti non si dividono.
      <button class="btn small" id="openNear">Apri ${esc(near.p.name)}</button></div>` : ''}
    <label>Nome del luogo<input id="pName" maxlength="60" placeholder="es. Panchina del laghetto"></label>
    <p class="label">Il tuo voto</p>
    ${emojiPicker(null)}
    <p class="label">Com'è? (facoltativo)</p>
    ${tagPicker()}
    <button class="btn primary wide" id="pSave">Aggiungi alla mappa</button>`)
  let chosen = null
  const tags = new Set()
  body.querySelectorAll('.pick').forEach((b) => (b.onclick = () => {
    chosen = +b.dataset.emoji
    body.querySelectorAll('.pick').forEach((x) => x.classList.toggle('on', x === b))
  }))
  body.querySelectorAll('[data-mytag]').forEach((b) => (b.onclick = () => {
    const t = b.dataset.mytag
    tags.has(t) ? tags.delete(t) : tags.add(t)
    b.classList.toggle('on', tags.has(t))
  }))
  if (near) $('#openNear').onclick = () => openPlace(near.p.id)
  $('#pSave').onclick = (e) => busy(e.currentTarget, async () => {
    const name = $('#pName').value.trim()
    if (!name) return toast('Dai un nome al luogo.', true)
    if (!chosen) return toast('Scegli un\'emoji.', true)
    const id = await api.addPlace(name, at.lat, at.lng)
    await api.setVote(id, state.user.id, chosen, [...tags])
    closeSheet()
    await loadTab()
    toast('Luogo aggiunto')
  })
}

function openPlace(id) {
  const p = state.places.find((x) => x.id === id)
  if (!p) return
  map.panTo([p.lat, p.lng])
  const mine = state.myVotes[id] ?? null
  const max = Math.max(1, p.c1, p.c2, p.c3, p.c4)
  const body = openSheet(`
    <div class="place-head">
      <div class="big ${p.winner ? 'w' + p.winner : 'empty'}">${p.winner ? emojiHTML(p.winner, 46) : '<span class="q">?</span>'}</div>
      <div>
        <h2>${esc(p.name)}</h2>
        <p class="muted">${p.winner ? `<b>${EMOJI[p.winner].label}</b> · ` : ''}${p.total} ${p.total === 1 ? 'voto' : 'voti'}</p>
      </div>
    </div>
    <div class="bars">${[1, 2, 3, 4].map((n) => `
      <div class="bar-row">${emojiHTML(n, 22)}
        <div class="bar"><i style="width:${(p['c' + n] / max) * 100}%;background:${EMOJI[n].color}"></i></div>
        <b>${p['c' + n]}</b></div>`).join('')}
    </div>
    ${p.tags?.length ? `<div class="chips static">${p.tags.map((t) => `<span class="chip">${TAGS[t]?.e} ${TAGS[t]?.l}</span>`).join('')}</div>` : ''}
    <p class="label">${mine ? 'Il tuo voto (tocca di nuovo per toglierlo)' : 'Vota questo luogo'}</p>
    ${emojiPicker(mine)}
    <p class="label">Com'è? ${mine ? '' : '<span class="hint-inline">· prima vota</span>'}</p>
    ${tagPicker(state.myTags[id] || [], !mine)}
    ${p.hidden ? '<div class="notice">Nascosto agli altri per segnalazioni.</div>' : ''}
    <div class="row">
      <a class="btn ghost" href="${directionsLink(p.lat, p.lng)}">Portami qui</a>
      <button class="btn ghost" id="pShare">Condividi</button>
    </div>
    <div class="row">
      <button class="btn ghost" id="pList">${ico('plus', 18)} Aggiungi a lista</button>
      ${p.created_by !== state.user.id ? '<button class="btn ghost" id="pRep">Segnala</button>' : ''}
    </div>
    ${modRow(p.created_by === state.user.id, p.created_by, p.hidden, p.reports)}`)
  body.querySelectorAll('.pick').forEach((b) => (b.onclick = () => busy(null, async () => {
    const n = +b.dataset.emoji
    const next = mine === n ? null : n
    body.querySelectorAll('.pick').forEach((x) => (x.disabled = true))
    await api.setVote(id, state.user.id, next, state.myTags[id] || [])
    await loadTab()
    openPlace(id)
  })))
  body.querySelectorAll('[data-mytag]').forEach((b) => (b.onclick = () => busy(null, async () => {
    const cur = new Set(state.myTags[id] || [])
    const t = b.dataset.mytag
    cur.has(t) ? cur.delete(t) : cur.add(t)
    b.classList.toggle('on', cur.has(t))
    await api.setVote(id, state.user.id, mine, [...cur])
    await loadTab()
    openPlace(id)
  })))
  $('#pShare').onclick = () => share(p.name, 'luogo', id)
  $('#pList').onclick = (e) => busy(e.currentTarget, () => addToList({ place_id: id }))
  const rep = $('#pRep')
  if (rep) rep.onclick = (e) => {
    if (!confirm(`Segnalare "${p.name}" come inappropriato?`)) return
    busy(e.currentTarget, async () => { await api.reportPlace(id); toast('Grazie, segnalazione inviata') })
  }
  bindMod({
    kind: 'place', id, authorId: p.created_by,
    remove: async () => {
      if (p.total > 1 && !confirm(`Eliminare "${p.name}"? Si perderanno anche i ${p.total} voti.`)) return false
      await api.deletePlace(id)
    },
  })
}

// Riga di moderazione: Elimina (autore o admin), Ripristina e Blocca autore (solo admin)
function modRow(own, authorId, hidden, reports, pending = false) {
  const btns = []
  if (state.admin && pending) btns.push('<button class="btn primary" id="modApprove">Approva</button>')
  if (own || state.admin) btns.push('<button class="btn danger" id="modDel">Elimina</button>')
  if (state.admin && (hidden || reports > 0)) btns.push(`<button class="btn ghost" id="modRestore">${hidden ? 'Ripristina' : 'Ignora segnalazioni'}</button>`)
  if (state.admin && !own && authorId) btns.push('<button class="btn danger" id="modBan">Blocca autore</button>')
  if (!btns.length) return ''
  return `${state.admin && reports > 0 ? `<p class="label">Segnalazioni ricevute: <b>${reports}</b></p>` : ''}<div class="row mod">${btns.join('')}</div>`
}

function bindMod({ kind, id, authorId, remove }) {
  const del = $('#modDel')
  if (del) del.onclick = (e) => {
    if (!confirm('Eliminare definitivamente?')) return
    busy(e.currentTarget, async () => {
      if ((await remove()) === false) return
      closeSheet(); await loadTab(); toast('Eliminato')
    })
  }
  const approve = $('#modApprove')
  if (approve) approve.onclick = (e) => busy(e.currentTarget, async () => {
    await api.approveSpot(id); closeSheet(); await loadTab(); toast('Spot approvato: ora lo vedono tutti')
  })
  const restore = $('#modRestore')
  if (restore) restore.onclick = (e) => busy(e.currentTarget, async () => {
    await api.setHidden(kind, id, false); closeSheet(); await loadTab(); toast('Ripristinato')
  })
  const ban = $('#modBan')
  if (ban) ban.onclick = (e) => {
    if (!confirm('Bloccare questo utente? Non potrà più pubblicare, votare né segnalare.')) return
    busy(e.currentTarget, async () => { await api.banUser(authorId, true); toast('Utente bloccato') })
  }
}

// ---------------------------------------------------------------- 2. MY MAP
function newMarkForm(at) {
  const body = openSheet(`
    <h2>Segna questo posto</h2>
    <p class="muted">Lo vedi solo tu.</p>
    ${emojiPicker(null)}
    <label>Nota (facoltativa)<textarea id="mNote" maxlength="200" rows="2" placeholder="Solo per te"></textarea></label>
    <button class="btn primary wide" id="mSave">Salva</button>`)
  let chosen = null
  body.querySelectorAll('.pick').forEach((b) => (b.onclick = () => {
    chosen = +b.dataset.emoji
    body.querySelectorAll('.pick').forEach((x) => x.classList.toggle('on', x === b))
  }))
  $('#mSave').onclick = (e) => busy(e.currentTarget, async () => {
    if (!chosen) return toast('Scegli un\'emoji.', true)
    await api.addMark(at.lat, at.lng, chosen, $('#mNote').value.trim())
    closeSheet()
    await loadTab()
    toast('Salvato nella tua mappa')
  })
}

function openMark(id) {
  const m = state.marks.find((x) => x.id === id)
  if (!m) return
  map.panTo([m.lat, m.lng])
  openSheet(`
    <div class="place-head">
      <div class="big w${m.emoji}">${emojiHTML(m.emoji, 46)}</div>
      <div><h2>${EMOJI[m.emoji].label}</h2><p class="muted">Segnato il ${fmtDate(m.created_at)} · privato</p></div>
    </div>
    ${m.note ? `<p class="note">${esc(m.note)}</p>` : ''}
    <div class="row">
      <a class="btn ghost" href="${directionsLink(m.lat, m.lng)}">Portami qui</a>
      <button class="btn danger" id="mDel">Elimina</button>
    </div>`)
  $('#mDel').onclick = (e) => busy(e.currentTarget, async () => { await api.deleteMark(id); closeSheet(); await loadTab(); toast('Eliminato') })
}

// ---------------------------------------------------------------- 3. SPOT
function newSpotForm(at) {
  let blob = null
  const body = openSheet(`
    <h2>Nuovo spot</h2>
    <div class="photo-drop" id="sPreview"><span>Aggiungi una foto</span></div>
    <div class="row">
      <label class="btn ghost file">📷 Scatta<input type="file" accept="image/*" capture="environment" id="sCam"></label>
      <label class="btn ghost file">🖼️ Galleria<input type="file" accept="image/*" id="sGal"></label>
    </div>
    <label>Titolo<input id="sTitle" maxlength="60" placeholder="es. Panchina con vista"></label>
    <label>Descrizione (facoltativa)<textarea id="sDesc" maxlength="300" rows="2"></textarea></label>
    <p class="hint">La posizione e gli altri dati nascosti nella foto vengono rimossi prima di pubblicarla.</p>
    <button class="btn primary wide" id="sSave">Pubblica</button>`)
  const onFile = (e) => busy(null, async () => {
    const f = e.target.files?.[0]
    if (!f) return
    blob = await compressImage(f)
    $('#sPreview').innerHTML = `<img src="${URL.createObjectURL(blob)}" alt="">`
  })
  $('#sCam').onchange = onFile
  $('#sGal').onchange = onFile
  $('#sSave').onclick = (e) => busy(e.currentTarget, async () => {
    const title = $('#sTitle').value.trim()
    if (!blob) return toast('Aggiungi una foto.', true)
    if (!title) return toast('Dai un titolo allo spot.', true)
    await api.addSpot({ userId: state.user.id, lat: at.lat, lng: at.lng, title, description: $('#sDesc').value.trim(), blob })
    closeSheet()
    await loadTab()
    toast(state.admin ? 'Spot pubblicato' : 'Spot inviato: sarà visibile a tutti dopo l\'approvazione')
  })
}

function openSpot(id) {
  const s = state.spots.find((x) => x.id === id)
  if (!s) return
  map.panTo([s.lat, s.lng])
  const own = s.user_id === state.user.id
  openSheet(`
    <img class="spot-img" src="${esc(api.photoUrl(s.photo_path))}" alt="">
    <h2>${esc(s.title)}</h2>
    ${s.description ? `<p class="note">${esc(s.description)}</p>` : ''}
    <p class="muted">di <b>${esc(s.username || 'utente')}</b> · ${fmtDate(s.created_at)}${s.hidden ? ' · <b>nascosto per segnalazioni</b>' : ''}</p>
    ${s.approved === false ? `<div class="notice">${own && !state.admin ? 'In attesa di approvazione: per ora lo vedi solo tu.' : 'In attesa di approvazione: gli altri utenti non lo vedono ancora.'}</div>` : ''}
    <div class="row">
      <a class="btn ghost" href="${directionsLink(s.lat, s.lng)}">Portami qui</a>
      <button class="btn ghost" id="sShare">Condividi</button>
    </div>
    <div class="row">
      <button class="btn ghost" id="sList">${ico('plus', 18)} Aggiungi a lista</button>
      ${!own ? '<button class="btn ghost" id="sRep">Segnala</button>' : ''}
    </div>
    ${modRow(own, s.user_id, s.hidden, s.reports, s.approved === false)}`)
  bindMod({ kind: 'spot', id, authorId: s.user_id, remove: () => api.deleteSpot(s) })
  $('#sShare').onclick = () => share(s.title, 'spot', id)
  $('#sList').onclick = (e) => busy(e.currentTarget, () => addToList({ spot_id: id }))
  const rep = $('#sRep')
  if (rep) rep.onclick = (e) => {
    if (!confirm('Segnalare questa foto come inappropriata?')) return
    busy(e.currentTarget, async () => { await api.reportSpot(id); toast('Grazie, segnalazione inviata') })
  }
}

// ---------------------------------------------------------------- 4. LISTE
const refreshLists = async () => { state.lists = await api.listFeed() }

function listCard(l) {
  return `<button class="ex-card list" data-list="${esc(l.code)}">
    ${l.cover ? `<img src="${esc(api.photoUrl(l.cover))}" alt="" loading="lazy">` : `<span class="lc-art">${ico('map', 34)}</span>`}
    <span><b>${esc(l.title)}</b><small>${VIS[l.visibility].icon} ${l.items} ${l.items === 1 ? 'posto' : 'posti'}${l.user_id !== state.user.id ? ' · di ' + esc(l.username || 'utente') : ''}${l.saves ? ` · ♥ ${l.saves}` : ''}</small></span>
  </button>`
}

async function openList(code) {
  const res = await api.listByCode(code)
  if (!res?.list) return toast('Lista non trovata o privata.', true)
  if (!state.places.length || !state.spots.length) {
    const [places, spots] = await Promise.all([api.listPlaces(), api.listSpots()])
    Object.assign(state, { places, spots })
  }
  const l = res.list
  const own = l.user_id === state.user.id
  const rows = res.items.map((it) => ({ it, p: it.place_id && state.places.find((x) => x.id === it.place_id), s: it.spot_id && state.spots.find((x) => x.id === it.spot_id) })).filter((x) => x.p || x.s)
  const row = ({ it, p, s }) => `
    <div class="li">
      <button class="ex-row" data-open="${p ? 'place' : 'spot'}:${p ? p.id : s.id}">
        ${p
          ? `<span class="ex-ico ${p.winner ? 'w' + p.winner : 'empty'}">${p.winner ? emojiHTML(p.winner, 26) : '<span class="q">?</span>'}</span>`
          : `<span class="ex-ico photo"><img src="${esc(api.photoUrl(s.photo_path))}" alt=""></span>`}
        <span class="ex-txt"><b>${esc(p ? p.name : s.title)}</b><small>${p ? `${p.winner ? EMOJI[p.winner].label + ' · ' : ''}${p.total} ${p.total === 1 ? 'voto' : 'voti'}` : 'Spot · di ' + esc(s.username || 'utente')}${state.me ? ' · ' + fmtDist(distanceM(state.me, p || s)) : ''}</small></span>
      </button>
      ${own ? `<button class="li-del" data-del="${it.id}" aria-label="Togli dalla lista">${ico('close', 18)}</button>` : ''}
    </div>`
  const body = openSheet(`
    <div class="list-top">
      <span class="lc-badge">${VIS[l.visibility].icon} ${VIS[l.visibility].label}</span>
      <h2>${esc(l.title)}</h2>
      <p class="muted">di <b>${esc(l.username || 'utente')}</b> · ${rows.length} ${rows.length === 1 ? 'posto' : 'posti'}${l.saves ? ` · salvata da ${l.saves}` : ''}</p>
      ${l.description ? `<p class="note">${esc(l.description)}</p>` : ''}
    </div>
    <div class="row">
      ${l.visibility !== 'private' ? '<button class="btn ghost" id="lShare">Condividi</button>' : ''}
      ${own ? '<button class="btn ghost" id="lEdit">Modifica</button>' : `<button class="btn ${l.saved ? 'ghost' : 'primary'}" id="lSave">${l.saved ? '♥ Salvata' : '♡ Salva'}</button>`}
    </div>
    <p class="label">Posti</p>
    <div class="ex-list">${rows.length ? rows.map(row).join('') : '<p class="muted">Ancora vuota. Apri un luogo o uno spot e tocca <b>Aggiungi a lista</b>.</p>'}</div>
    ${state.admin ? '<button class="btn danger wide" id="lDel">Elimina lista</button>' : ''}`)
  body.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => {
    const [kind, id] = b.dataset.open.split(':')
    const o = (kind === 'place' ? state.places : state.spots).find((x) => x.id === +id)
    pickLocal({ kind, id: o.id, lat: o.lat, lng: o.lng })
  }))
  body.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => busy(b, async () => {
    await api.removeListItem(+b.dataset.del); await refreshLists(); openList(code)
  })))
  const sh = $('#lShare'); if (sh) sh.onclick = () => share(l.title, 'lista', l.code)
  const ed = $('#lEdit'); if (ed) ed.onclick = () => listForm(l, () => openList(code))
  const sv = $('#lSave'); if (sv) sv.onclick = (e) => busy(e.currentTarget, async () => {
    await api.saveList(code, !l.saved); await refreshLists()
    if (state.tab === 'explore') renderExplore()
    toast(l.saved ? 'Tolta dalle salvate' : 'Lista salvata'); openList(code)
  })
  const del = $('#lDel'); if (del) del.onclick = (e) => {
    if (!confirm(`Eliminare la lista "${l.title}"? Non si può annullare.`)) return
    busy(e.currentTarget, async () => {
      await api.deleteList(l.id); await refreshLists(); closeSheet()
      if (state.tab === 'explore') renderExplore()
      toast('Lista eliminata')
    })
  }
}

function listForm(l = null, after = null) {
  let vis = l?.visibility || 'link'
  const body = openSheet(`
    <h2>${l ? 'Modifica lista' : 'Nuova lista'}</h2>
    <label>Titolo<input id="lTitle" maxlength="60" value="${esc(l?.title || '')}" placeholder="es. Serata chill a Roma"></label>
    <label>Descrizione (facoltativa)<textarea id="lDesc" maxlength="300" rows="2">${esc(l?.description || '')}</textarea></label>
    <p class="label">Chi può vederla</p>
    <div class="vis">${Object.entries(VIS).map(([k, v]) => `
      <button type="button" data-vis="${k}" class="${k === vis ? 'on' : ''}"><b>${v.icon} ${v.label}</b><small>${v.hint}</small></button>`).join('')}</div>
    <button class="btn primary wide" id="lSubmit">${l ? 'Salva modifiche' : 'Crea lista'}</button>`)
  body.querySelectorAll('[data-vis]').forEach((b) => (b.onclick = () => {
    vis = b.dataset.vis
    body.querySelectorAll('[data-vis]').forEach((x) => x.classList.toggle('on', x === b))
  }))
  $('#lSubmit').onclick = (e) => busy(e.currentTarget, async () => {
    const title = $('#lTitle').value.trim()
    if (!title) return toast('Dai un titolo alla lista.', true)
    const fields = { title, description: $('#lDesc').value.trim() || null, visibility: vis }
    let created = null
    if (l) await api.updateList(l.id, fields)
    else created = await api.createList(fields)
    await refreshLists()
    if (state.tab === 'explore') renderExplore()
    if (after) return after(created && { ...created, title })
    toast(l ? 'Lista aggiornata' : 'Lista creata')
    openList(l ? l.code : created.code)
  })
}

async function addToList(ref) {
  await refreshLists()
  const mine = state.lists.filter((l) => l.user_id === state.user.id)
  const items = await api.myListItems(mine.map((l) => l.id))
  const key = ref.place_id ? 'place_id' : 'spot_id'
  const inList = (l) => items.find((i) => i.list_id === l.id && i[key] === ref[key])
  const body = openSheet(`
    <h2>Aggiungi a lista</h2>
    <p class="muted">${mine.length ? 'Tocca una lista per aggiungere o togliere questo posto.' : 'Non hai ancora liste: creane una.'}</p>
    <div class="ex-list" style="margin-top:14px">${mine.map((l) => `
      <button class="ex-row ${inList(l) ? 'in' : ''}" data-lid="${l.id}">
        <span class="ex-ico lc">${VIS[l.visibility].icon}</span>
        <span class="ex-txt"><b>${esc(l.title)}</b><small>${l.items} ${l.items === 1 ? 'posto' : 'posti'} · ${VIS[l.visibility].label}</small></span>
        <span class="check">${inList(l) ? '✓' : ''}</span>
      </button>`).join('')}</div>
    <button class="btn ghost wide" id="newList">${ico('plus', 18)} Nuova lista</button>`)
  body.querySelectorAll('[data-lid]').forEach((b) => (b.onclick = () => busy(null, async () => {
    const l = mine.find((x) => x.id === +b.dataset.lid)
    const it = inList(l)
    if (it) await api.removeListItem(it.id)
    else await api.addListItem(l.id, ref)
    toast(it ? `Tolto da "${l.title}"` : `Aggiunto a "${l.title}"`)
    await addToList(ref)
  })))
  $('#newList').onclick = () => listForm(null, async (created) => {
    await api.addListItem(created.id, ref)
    toast(`Aggiunto a "${created.title}"`)
    await addToList(ref)
  })
}

// ---------------------------------------------------------------- badge
function badges() {
  const me = state.user.id
  const votes = Object.keys(state.myVotes).length
  const places = state.places.filter((p) => p.created_by === me).length
  const spots = state.spots.filter((s) => s.user_id === me && s.approved !== false).length
  const lists = state.lists.filter((l) => l.user_id === me && l.visibility === 'public').length
  return [
    { icon: '👣', name: 'Primo passo', desc: 'Dai il tuo primo voto', have: votes, need: 1 },
    { icon: '🧭', name: 'Esploratore', desc: 'Vota 10 posti', have: votes, need: 10 },
    { icon: '🏅', name: 'Guida locale', desc: 'Vota 50 posti', have: votes, need: 50 },
    { icon: '🚩', name: 'Pioniere', desc: 'Aggiungi 5 luoghi', have: places, need: 5 },
    { icon: '📸', name: 'Fotografo', desc: 'Pubblica 3 spot approvati', have: spots, need: 3 },
    { icon: '📚', name: 'Curatore', desc: 'Crea una lista pubblica', have: lists, need: 1 },
  ].map((b) => ({ ...b, done: b.have >= b.need }))
}

function badgesHTML() {
  const list = badges()
  const done = list.filter((b) => b.done).length
  return `
    <div class="ex-head"><h2>I tuoi badge</h2><span class="ex-count">${done}/${list.length}</span></div>
    <div class="ex-rail badges">${list.map((b, i) => `
      <button class="bdg ${b.done ? 'done' : ''}" data-badge="${i}">
        <span class="bdg-ico">${b.icon}</span>
        <b>${b.name}</b>
        ${b.done ? '<small>Ottenuto</small>' : `<span class="bdg-bar"><i style="width:${Math.min(100, (b.have / b.need) * 100)}%"></i></span><small>${Math.min(b.have, b.need)}/${b.need}</small>`}
      </button>`).join('')}</div>`
}
function bindBadges(root) {
  const list = badges()
  root.querySelectorAll('[data-badge]').forEach((b) => (b.onclick = () => {
    const x = list[+b.dataset.badge]
    toast(`${x.icon} ${x.name}: ${x.desc}${x.done ? ' ✓' : ''}`)
  }))
}

// ---------------------------------------------------------------- legenda e account
function showLegend() {
  openSheet(`
    <h2>Come funziona</h2>
    <div class="legend">${[1, 2, 3, 4].map((n) => `<div>${emojiHTML(n, 30)}<b>${EMOJI[n].label}</b></div>`).join('')}</div>
    <p class="muted"><b>Esplora</b>: spot recenti, liste, badge, i posti più chill vicino a te e quelli che puoi votare.</p>
    <p class="muted"><b>Tag</b>: quando voti puoi dire com'è un posto (natura, bagni, sicuro di sera…). Sulla General map puoi filtrare per tag.</p>
    <p class="muted"><b>Liste</b>: raccogli posti e spot, poi tienile per te, mandale con un link o rendile pubbliche.</p>
    <p class="muted"><b>General map</b>: ognuno vota i luoghi; sulla mappa compare l'emoji scelta più volte. A parità vince la più prudente.</p>
    <p class="muted"><b>My map</b>: i tuoi segni, visibili solo a te.</p>
    <p class="muted"><b>Spot</b>: foto di posti belli dove fermarsi, visibili a tutti.</p>
    <p class="muted">Tocca <b>+</b>, sposta la mappa sul punto e premi <b>Qui</b>.</p>
    <button class="btn ghost wide" id="tourAgain">Rivedi il tutorial</button>`)
  $('#tourAgain').onclick = () => { closeSheet(); showTour() }
}

function showAccount() {
  openSheet(`
    <h2>${esc(state.username || 'Account')}</h2>
    <p class="muted">${esc(state.user.email || '')}${state.admin ? ' · <b>amministratore</b>' : ''}</p>
    ${state.banned ? '<div class="notice">Il tuo account è stato bloccato: puoi guardare la mappa ma non pubblicare, votare o segnalare.</div>' : ''}
    <div class="acc-badges">${badgesHTML()}</div>
    ${tgBox(false)}
    ${state.admin ? '<button class="btn primary wide" id="queueBtn">Segnalazioni e contenuti nascosti</button>' : ''}
    ${installHint() ? `<div style="margin-top:14px">${installHint()}</div>` : ''}
    <button class="btn ghost wide" id="logout">Esci</button>`)
  bindBadges($('#sheetBody'))
  $('#logout').onclick = () => { closeSheet(); api.signOut() }
  const q = $('#queueBtn')
  if (q) q.onclick = (e) => busy(e.currentTarget, showQueue)
}

async function showQueue() {
  const { places, spots } = await api.adminQueue()
  const item = (kind, o, title, img) => `
    <button class="q-item" data-kind="${kind}" data-id="${o.id}">
      ${img ? `<img src="${esc(img)}" alt="">` : `<span class="q-ico">${o.winner ? emojiHTML(o.winner, 26) : '?'}</span>`}
      <span class="q-txt"><b>${esc(title)}</b><small>${o.approved === false ? '<span class="pending-tag">Da approvare</span> ' : ''}${o.reports ? `${o.reports} segnalazion${o.reports === 1 ? 'e' : 'i'}` : ''}${o.hidden ? ' · nascosto' : ''}</small></span>
    </button>`
  openSheet(`
    <h2>Da controllare</h2>
    <p class="muted">Tocca un elemento per aprirlo ed eliminarlo, ripristinarlo o bloccarne l'autore.</p>
    <p class="label">Spot da approvare o segnalati</p>
    ${spots.length ? spots.map((s) => item('spot', s, s.title, api.photoUrl(s.photo_path))).join('') : '<p class="muted">Nessuno spot segnalato.</p>'}
    <p class="label">Luoghi</p>
    ${places.length ? places.map((p) => item('place', p, p.name)).join('') : '<p class="muted">Nessun luogo segnalato.</p>'}`)
  document.querySelectorAll('.q-item').forEach((b) => (b.onclick = async () => {
    const id = +b.dataset.id
    if (b.dataset.kind === 'spot') {
      if (state.tab !== 'spot') { switchTab('spot'); await loadTab() }
      if (!state.spots.find((x) => x.id === id)) state.spots.push(spots.find((x) => x.id === id))
      openSpot(id)
    } else {
      if (state.tab !== 'general') { switchTab('general'); await loadTab() }
      if (!state.places.find((x) => x.id === id)) state.places.push(places.find((x) => x.id === id))
      openPlace(id)
    }
  }))
}

// ---------------------------------------------------------------- avvio
async function onUser(user) {
  const changed = (user?.id ?? null) !== (state.user?.id ?? null)
  state.user = user
  if (!changed && $('#map')) return
  if (!user) { map?.remove(); map = null; meMarker = null; renderLogin(); return }
  const prof = await api.getProfile(user.id).catch(() => null)
  state.username = prof?.username || ''
  state.admin = !!prof?.admin
  state.banned = !!prof?.banned
  map?.remove(); meMarker = null
  renderShell()
}

;(async () => {
  api.onAuth((u) => onUser(u))
  const u = await api.getUser()
  if (u) onUser(u)
  else renderLogin()
})()
