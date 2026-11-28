import { createClient } from '@supabase/supabase-js'
import { SUPABASE_URL, SUPABASE_KEY } from './config.js'
import { winnerOf } from './emoji.js'

export const configured = Boolean(SUPABASE_URL && SUPABASE_KEY) && !(typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo'))
const BUCKET = 'spots'

function check({ data, error }) {
  if (error) throw new Error(translateError(error.message))
  return data
}

function translateError(msg = '') {
  const m = msg.toLowerCase()
  if (m.includes('contenuto_vietato')) return 'Il testo contiene parole non consentite. Riformulalo.'
  if (m.includes('row-level security')) return 'Operazione non consentita (il tuo account potrebbe essere bloccato).'
  if (m.includes('invalid login credentials')) return 'Email o password sbagliate.'
  if (m.includes('already registered') || m.includes('already been registered')) return 'Questa email è già registrata. Prova ad accedere.'
  if (m.includes('password should be at least')) return 'La password deve avere almeno 6 caratteri.'
  if (m.includes('email not confirmed')) return 'Devi prima confermare l\'email (controlla la posta).'
  if (m.includes('rate limit')) return 'Troppi tentativi, riprova tra qualche minuto.'
  if (m.includes('failed to fetch') || m.includes('network')) return 'Connessione assente. Controlla internet e riprova.'
  return msg
}

function supabaseApi() {
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  })

  return {
    async getUser() {
      const { data } = await sb.auth.getSession()
      return data.session?.user ?? null
    },
    onAuth(cb) {
      sb.auth.onAuthStateChange((_e, session) => cb(session?.user ?? null))
    },
    async signUp(email, password, username) {
      const data = check(await sb.auth.signUp({ email, password, options: { data: { username } } }))
      return { needsConfirm: !data.session }
    },
    async signIn(email, password) {
      check(await sb.auth.signInWithPassword({ email, password }))
    },
    async signOut() {
      await sb.auth.signOut()
    },
    async getProfile(userId) {
      const [{ data: prof }, { data: adm }] = await Promise.all([
        sb.from('profiles').select('username, banned').eq('id', userId).maybeSingle(),
        sb.from('admins').select('user_id').eq('user_id', userId).maybeSingle(),
      ])
      return { username: prof?.username, banned: !!prof?.banned, admin: !!adm }
    },

    // ---- General map
    async listPlaces() {
      return check(await sb.from('place_summary').select('*').limit(5000))
    },
    async myVotes(userId) {
      const rows = check(await sb.from('votes').select('place_id, emoji, tags').eq('user_id', userId))
      return {
        votes: Object.fromEntries(rows.map((r) => [r.place_id, r.emoji])),
        tags: Object.fromEntries(rows.map((r) => [r.place_id, r.tags || []])),
      }
    },
    async addPlace(name, lat, lng) {
      return check(await sb.from('places').insert({ name, lat, lng }).select('id').single()).id
    },
    async deletePlace(id) {
      check(await sb.from('places').delete().eq('id', id))
    },
    async setVote(placeId, userId, emoji, tags = []) {
      if (emoji == null) {
        check(await sb.from('votes').delete().eq('place_id', placeId).eq('user_id', userId))
      } else {
        check(await sb.from('votes').upsert({ place_id: placeId, user_id: userId, emoji, tags, updated_at: new Date().toISOString() }))
      }
    },

    // ---- Liste
    async listFeed() {
      return check(await sb.from('list_feed').select('*').order('saves', { ascending: false }).order('created_at', { ascending: false }).limit(300))
    },
    async listByCode(code) {
      return check(await sb.rpc('list_by_code', { c: code }))
    },
    async createList({ title, description, visibility }) {
      return check(await sb.from('lists').insert({ title, description: description || null, visibility }).select('id, code').single())
    },
    async updateList(id, fields) {
      check(await sb.from('lists').update(fields).eq('id', id))
    },
    async deleteList(id) {
      check(await sb.from('lists').delete().eq('id', id))
    },
    async myListItems(listIds) {
      if (!listIds.length) return []
      return check(await sb.from('list_items').select('id, list_id, place_id, spot_id').in('list_id', listIds))
    },
    async addListItem(listId, ref) {
      check(await sb.from('list_items').insert({ list_id: listId, ...ref }))
    },
    async removeListItem(id) {
      check(await sb.from('list_items').delete().eq('id', id))
    },
    async saveList(code, value) {
      check(await sb.rpc('save_list', { c: code, value }))
    },

    // ---- My map
    async listMarks() {
      return check(await sb.from('my_marks').select('*').order('created_at', { ascending: false }))
    },
    async addMark(lat, lng, emoji, note) {
      return check(await sb.from('my_marks').insert({ lat, lng, emoji, note: note || null }).select('*').single())
    },
    async deleteMark(id) {
      check(await sb.from('my_marks').delete().eq('id', id))
    },

    // ---- Spot
    async listSpots() {
      return check(await sb.from('spot_feed').select('*').order('created_at', { ascending: false }).limit(1000))
    },
    photoUrl(path) {
      return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
    },
    async addSpot({ userId, lat, lng, title, description, blob }) {
      const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
      check(await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' }))
      try {
        check(await sb.from('spots').insert({ lat, lng, title, description: description || null, photo_path: path }))
      } catch (e) {
        await sb.storage.from(BUCKET).remove([path])
        throw e
      }
    },
    async deleteSpot(spot) {
      check(await sb.from('spots').delete().eq('id', spot.id))
      await sb.storage.from(BUCKET).remove([spot.photo_path])
    },
    async reportSpot(id) {
      const { error } = await sb.from('reports').insert({ spot_id: id })
      if (error && !String(error.code).startsWith('23505')) throw new Error(translateError(error.message))
    },
    async reportPlace(id) {
      const { error } = await sb.from('place_reports').insert({ place_id: id })
      if (error && !String(error.code).startsWith('23505')) throw new Error(translateError(error.message))
    },

    // ---- Solo amministratori
    async setHidden(kind, id, hidden) {
      check(await sb.from(kind === 'place' ? 'places' : 'spots').update({ hidden }).eq('id', id))
      if (!hidden) {
        // ripristinare = ignorare le segnalazioni ricevute finora
        if (kind === 'place') check(await sb.from('place_reports').delete().eq('place_id', id))
        else check(await sb.from('reports').delete().eq('spot_id', id))
      }
    },
    async approveSpot(id) {
      check(await sb.from('spots').update({ approved: true }).eq('id', id))
    },
    async banUser(userId, banned = true) {
      check(await sb.rpc('set_banned', { target: userId, value: banned }))
    },
    async adminQueue() {
      const [places, spots] = await Promise.all([
        sb.from('place_summary').select('*').or('hidden.eq.true,reports.gt.0').order('reports', { ascending: false }),
        sb.from('spot_feed').select('*').or('hidden.eq.true,reports.gt.0,approved.eq.false').order('created_at', { ascending: true }),
      ])
      return { places: check(places), spots: check(spots) }
    },
  }
}

// ---------------------------------------------------------------------
// Versione finta (solo per provare l'interfaccia senza Supabase: ?demo)
// ---------------------------------------------------------------------
function mockApi() {
  const me = { id: 'me', email: 'demo@staychill.app' }
  let user = null
  let authCb = () => {}
  let seq = 100
  const places = [
    { id: 1, name: 'Parco degli Acquedotti', lat: 41.8537, lng: 12.5583, created_by: 'x' },
    { id: 2, name: 'Villa Pamphili', lat: 41.8858, lng: 12.4517, created_by: 'x' },
    { id: 3, name: 'Gianicolo', lat: 41.8915, lng: 12.4612, created_by: 'me' },
  ]
  const votes = [
    { place_id: 1, user_id: 'a', emoji: 4, tags: ['natura', 'cani'] }, { place_id: 1, user_id: 'b', emoji: 4, tags: ['natura', 'vista'] }, { place_id: 1, user_id: 'c', emoji: 3, tags: [] },
    { place_id: 2, user_id: 'a', emoji: 1, tags: ['bagni'] }, { place_id: 2, user_id: 'b', emoji: 4, tags: ['natura'] },
    { place_id: 3, user_id: 'a', emoji: 2, tags: ['vista', 'panchine'] },
  ]
  const lists = [
    { id: 1, user_id: 'b', username: 'giulia', title: 'Tramonti a Roma', description: 'I miei posti preferiti per la golden hour.', visibility: 'public', code: 'demo1', created_at: new Date().toISOString() },
  ]
  const listItems = [{ id: 1, list_id: 1, place_id: 3, spot_id: null, position: 0 }, { id: 2, list_id: 1, place_id: null, spot_id: 1, position: 1 }]
  const listSaves = [{ list_id: 1, user_id: 'a' }, { list_id: 1, user_id: 'c' }]
  const listRow = (l) => ({
    ...l,
    items: listItems.filter((i) => i.list_id === l.id).length,
    saves: listSaves.filter((s) => s.list_id === l.id).length,
    saved: listSaves.some((s) => s.list_id === l.id && s.user_id === 'me'),
    cover: listItems.some((i) => i.list_id === l.id && i.spot_id) ? 'demo' : null,
  })
  const marks = [{ id: 1, user_id: 'me', lat: 41.9009, lng: 12.4833, emoji: 3, note: 'Prova', created_at: new Date().toISOString() }]
  const spots = [
    { id: 2, user_id: 'b', username: 'giulia', lat: 41.8986, lng: 12.4769, title: 'Scalinata tranquilla', description: '', photo_path: 'demo', approved: false, created_at: new Date().toISOString() },
    { id: 1, user_id: 'a', username: 'marco', lat: 41.8892, lng: 12.4707, title: 'Tramonto sul Tevere', description: 'Panchina tranquilla con vista.', photo_path: 'demo', created_at: new Date().toISOString() },
  ]
  const demoPhoto = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f59e5b"/><stop offset="1" stop-color="#5b3a8a"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/><circle cx="200" cy="190" r="50" fill="#ffd27a"/><rect y="210" width="400" height="90" fill="#2a3f5a"/></svg>')
  const wait = (v) => new Promise((r) => setTimeout(() => r(v), 150))
  const summary = (p) => {
    const vs = votes.filter((v) => v.place_id === p.id)
    const c = { 1: 0, 2: 0, 3: 0, 4: 0 }
    vs.forEach((v) => c[v.emoji]++)
    const tc = {}
    vs.forEach((v) => (v.tags || []).forEach((t) => (tc[t] = (tc[t] || 0) + 1)))
    const tags = Object.keys(tc).filter((t) => tc[t] >= Math.max(1, Math.ceil(0.3 * vs.length))).sort((a, b) => tc[b] - tc[a])
    return { ...p, c1: c[1], c2: c[2], c3: c[3], c4: c[4], total: vs.length, winner: winnerOf(c), tags }
  }
  return {
    demo: true,
    async getUser() { return user },
    onAuth(cb) { authCb = cb },
    async signUp() { user = me; authCb(user); return { needsConfirm: false } },
    async signIn() { user = me; authCb(user) },
    async signOut() { user = null; authCb(null) },
    async getProfile() { return { username: 'demo', admin: true, banned: false } },
    async listPlaces() { return wait(places.map(summary)) },
    async myVotes() {
      const mine = votes.filter((v) => v.user_id === 'me')
      return wait({ votes: Object.fromEntries(mine.map((v) => [v.place_id, v.emoji])), tags: Object.fromEntries(mine.map((v) => [v.place_id, v.tags || []])) })
    },
    async listFeed() { return wait(lists.filter((l) => l.user_id === 'me' || l.visibility === 'public' || listSaves.some((s) => s.list_id === l.id && s.user_id === 'me')).map(listRow)) },
    async listByCode(code) {
      const l = lists.find((x) => x.code === code)
      return wait(l ? { list: listRow(l), items: listItems.filter((i) => i.list_id === l.id) } : null)
    },
    async createList({ title, description, visibility }) {
      const l = { id: ++seq, user_id: 'me', username: 'demo', title, description, visibility, code: 'c' + seq, created_at: new Date().toISOString() }
      lists.unshift(l)
      return wait({ id: l.id, code: l.code })
    },
    async updateList(id, fields) { Object.assign(lists.find((l) => l.id === id), fields); return wait() },
    async deleteList(id) { lists.splice(lists.findIndex((l) => l.id === id), 1); return wait() },
    async myListItems(ids) { return wait(listItems.filter((i) => ids.includes(i.list_id))) },
    async addListItem(listId, ref) { listItems.push({ id: ++seq, list_id: listId, place_id: null, spot_id: null, position: 0, ...ref }); return wait() },
    async removeListItem(id) { listItems.splice(listItems.findIndex((i) => i.id === id), 1); return wait() },
    async saveList(code, value) {
      const l = lists.find((x) => x.code === code)
      const i = listSaves.findIndex((s) => s.list_id === l.id && s.user_id === 'me')
      if (value && i < 0) listSaves.push({ list_id: l.id, user_id: 'me' })
      if (!value && i >= 0) listSaves.splice(i, 1)
      return wait()
    },
    async addPlace(name, lat, lng) { const id = ++seq; places.push({ id, name, lat, lng, created_by: 'me' }); return wait(id) },
    async deletePlace(id) { places.splice(places.findIndex((p) => p.id === id), 1) },
    async setVote(placeId, _u, emoji, tags = []) {
      const i = votes.findIndex((v) => v.place_id === placeId && v.user_id === 'me')
      if (i >= 0) votes.splice(i, 1)
      if (emoji != null) votes.push({ place_id: placeId, user_id: 'me', emoji, tags })
      return wait()
    },
    async listMarks() { return wait([...marks]) },
    async addMark(lat, lng, emoji, note) { const m = { id: ++seq, user_id: 'me', lat, lng, emoji, note, created_at: new Date().toISOString() }; marks.unshift(m); return wait(m) },
    async deleteMark(id) { marks.splice(marks.findIndex((m) => m.id === id), 1) },
    async listSpots() { return wait([...spots]) },
    photoUrl(path) { return path.startsWith('blob:') ? path : demoPhoto },
    async addSpot({ lat, lng, title, description, blob }) {
      spots.unshift({ id: ++seq, user_id: 'me', username: 'demo', lat, lng, title, description, photo_path: URL.createObjectURL(blob), created_at: new Date().toISOString() })
      return wait()
    },
    async deleteSpot(spot) { spots.splice(spots.findIndex((s) => s.id === spot.id), 1) },
    async reportSpot(id) { const s = spots.find((x) => x.id === id); if (s) s.reports = (s.reports || 0) + 1; return wait() },
    async reportPlace(id) { const p = places.find((x) => x.id === id); if (p) p.reports = (p.reports || 0) + 1; return wait() },
    async setHidden(kind, id, hidden) { const o = (kind === 'place' ? places : spots).find((x) => x.id === id); if (o) { o.hidden = hidden; if (!hidden) o.reports = 0 } return wait() },
    async banUser() { return wait() },
    async approveSpot(id) { const s = spots.find((x) => x.id === id); if (s) s.approved = true; return wait() },
    async adminQueue() { return wait({ places: places.map(summary).filter((p) => p.hidden || p.reports), spots: spots.filter((s) => s.hidden || s.reports || s.approved === false) }) },
  }
}

const demo = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo')
export const api = configured && !demo ? supabaseApi() : mockApi()
