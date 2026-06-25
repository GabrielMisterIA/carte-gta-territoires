/* ============================================================
   Carte GTA V — Territoires (version partagée multi-utilisateurs)
   Données stockées dans Supabase, protégées par un mot de passe
   commun. Synchro automatique + cache hors-ligne.
   ============================================================ */

(function () {
  'use strict';

  // ---------------------------------------------------------- Backend partagé
  const SB_URL = 'https://jytofkwqpajnkjryttaq.supabase.co';
  const SB_KEY = 'sb_publishable_GYXOQ_FpW5-zfXLRpwa9_w_lM0ZyLgi';
  const SYNC_MS = 4000;

  function rpc(fn, body) {
    return fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  async function rpcJson(fn, body) {
    const r = await rpc(fn, body);
    if (!r.ok) { const e = await r.json().catch(() => ({ message: r.statusText })); e._http = r.status; throw e; }
    const txt = await r.text();
    return txt ? JSON.parse(txt) : null;
  }
  const api = {
    list: () => rpcJson('gta_list_zones', { p_password: password }),
    upsert: (z) => rpcJson('gta_upsert_zone', {
      p_password: password, p_id: z.id, p_owner: z.owner, p_label: z.label || '',
      p_note: z.note || '', p_color: z.color, p_opacity: z.opacity, p_latlngs: z.latlngs }),
    del: (id) => rpcJson('gta_delete_zone', { p_password: password, p_id: id }),
    setPassword: (oldp, newp) => rpcJson('gta_set_password', { p_old: oldp, p_new: newp }),
  };

  // ---------------------------------------------------------- Constantes carte
  const MAP_PX = 8192, TILE = 256, NATIVE_Z = 5, MIN_Z = 1, MAX_Z = 7;
  const CACHE_KEY = 'gta_cache_v2';
  const PW_KEY = 'gta_pw';
  const QUEUE_KEY = 'gta_queue_v2';

  const PALETTE = ['#22c55e', '#3b82f6', '#ef4444', '#f59e0b', '#a855f7',
                   '#ec4899', '#14b8a6', '#eab308', '#f97316', '#06b6d4',
                   '#8b5cf6', '#84cc16', '#e11d48', '#0ea5e9', '#d946ef'];

  // ---------------------------------------------------------- État
  let zones = [];
  const layerById = new Map();
  let isolatedOwner = null;
  let editingId = null;
  let pendingLayer = null;
  let password = localStorage.getItem(PW_KEY) || null;
  let interaction = 0;             // > 0 = dessin/édition en cours (on gèle la synchro)
  let lastHash = null;
  let queue = [];
  try { queue = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch (e) { queue = []; }

  const $ = (s) => document.querySelector(s);
  const uid = () => 'z' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

  // ---------------------------------------------------------- Carte
  const map = L.map('map', {
    crs: L.CRS.Simple, minZoom: MIN_Z, maxZoom: MAX_Z,
    zoomControl: true, attributionControl: false, zoomSnap: 0.25,
  });
  const sw = map.unproject([0, MAP_PX], NATIVE_Z);
  const ne = map.unproject([MAP_PX, 0], NATIVE_Z);
  const BOUNDS = new L.LatLngBounds(sw, ne);

  function makeLayer(style, ext) {
    return L.tileLayer(`assets/tiles/${style}/{z}/{x}/{y}.${ext}`, {
      minZoom: MIN_Z, maxZoom: MAX_Z, minNativeZoom: 0, maxNativeZoom: NATIVE_Z,
      tileSize: TILE, noWrap: true, bounds: BOUNDS,
    });
  }
  const baseLayers = {
    satellite: makeLayer('satellite', 'jpg'),
    atlas: makeLayer('atlas', 'png'),
    roadmap: makeLayer('roadmap', 'jpg'),
  };
  let currentLayer = baseLayers.satellite.addTo(map);
  map.setMaxBounds(BOUNDS.pad(0.25));
  map.fitBounds(BOUNDS);

  // ---------------------------------------------------------- Dessin
  const drawnGroup = new L.FeatureGroup().addTo(map);
  const drawControl = new L.Control.Draw({
    position: 'topleft',
    draw: {
      polygon: { showArea: false, allowIntersection: false, shapeOptions: { color: '#22c55e', weight: 2 } },
      rectangle: { showArea: false, shapeOptions: { color: '#22c55e', weight: 2 } },
      polyline: false, circle: false, circlemarker: false, marker: false,
    },
    edit: { featureGroup: drawnGroup, edit: true, remove: true },
  });
  map.addControl(drawControl);

  // Outils de dessin déclenchables depuis le panneau (plus visibles)
  const polyDrawer = new L.Draw.Polygon(map, drawControl.options.draw.polygon);
  const rectDrawer = new L.Draw.Rectangle(map, drawControl.options.draw.rectangle);

  map.on('draw:drawstart draw:editstart draw:deletestart', () => { interaction++; });
  map.on('draw:drawstop draw:editstop draw:deletestop', () => { interaction = Math.max(0, interaction - 1); });

  // -------- Crayon « main levée » : on suit le curseur, puis on lisse le tracé
  const FreeHand = {
    armed: false, drawing: false, pts: [], line: null,
    enable() {
      this.armed = true; interaction++;
      map.dragging.disable();
      map.getContainer().style.cursor = 'crosshair';
      map.on('mousedown', this._start, this);
    },
    disable() {
      if (!this.armed) return;
      this.armed = false; interaction = Math.max(0, interaction - 1);
      map.dragging.enable();
      map.getContainer().style.cursor = '';
      map.off('mousedown', this._start, this);
      this._cleanup();
      setArmed(null);
    },
    _start(e) {
      this.drawing = true;
      this.pts = [e.latlng];
      this.line = L.polyline(this.pts, { color: '#22c55e', weight: 3, dashArray: '4,4' }).addTo(map);
      map.on('mousemove', this._move, this);
      map.on('mouseup', this._end, this);
      L.DomEvent.preventDefault(e.originalEvent);
    },
    _move(e) { this.pts.push(e.latlng); this.line.addLatLng(e.latlng); },
    _end() {
      map.off('mousemove', this._move, this);
      map.off('mouseup', this._end, this);
      this.drawing = false;
      const latlngs = this._simplify(this.pts);
      this.disable();                 // crayon = un tracé à la fois
      if (latlngs.length >= 3) {
        interaction++;
        pendingLayer = L.polygon(latlngs, { color: '#22c55e', weight: 2 });
        drawnGroup.addLayer(pendingLayer);
        interaction = Math.max(0, interaction - 1);
        openModal(null);
      }
    },
    _simplify(latlngs) {
      // conversion en pixels -> simplification Douglas-Peucker -> retour en latlng
      const z = map.getZoom();
      const pts = latlngs.map((ll) => map.project(ll, z));
      const simp = L.LineUtil.simplify(pts, 6);   // tolérance en px : nettoie le tremblement
      const out = (simp.length >= 3 ? simp : pts).map((p) => map.unproject(p, z));
      return out;
    },
    _cleanup() { if (this.line) { map.removeLayer(this.line); this.line = null; } this.pts = []; },
  };

  function setArmed(which) {
    ['draw-free', 'draw-poly', 'draw-rect'].forEach((b) => $('#' + b).classList.toggle('armed', b === which));
  }
  // Échap annule le crayon ou un tracé en cours
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { FreeHand.disable(); polyDrawer.disable(); rectDrawer.disable(); } });

  // ---------------------------------------------------------- Style & rendu
  function ownerColor(owner) { const z = zones.find((x) => x.owner === owner); return z ? z.color : null; }
  function nextPaletteColor() {
    const used = new Set(zones.map((z) => z.color));
    return PALETTE.find((c) => !used.has(c)) || PALETTE[zones.length % PALETTE.length];
  }
  function styleFor(z) { return { color: z.color, weight: 2, opacity: 1, fillColor: z.color, fillOpacity: z.opacity }; }

  function addLayerForZone(z, layer) {
    const lyr = layer || L.polygon(z.latlngs, styleFor(z));
    lyr.setStyle(styleFor(z));
    lyr._zoneId = z.id;
    bindLabel(lyr, z);
    lyr.on('click', () => { if (interaction === 0) openModal(z.id); });
    drawnGroup.addLayer(lyr);
    layerById.set(z.id, lyr);
    return lyr;
  }
  function bindLabel(lyr, z) {
    const txt = z.label ? `${z.owner} — ${z.label}` : z.owner;
    if (lyr.getTooltip()) lyr.setTooltipContent(txt);
    else lyr.bindTooltip(txt, { permanent: true, direction: 'center', className: 'zone-label', opacity: 1 });
  }
  function refreshLayer(z) {
    const lyr = layerById.get(z.id);
    if (!lyr) return;
    lyr.setStyle(styleFor(z)); bindLabel(lyr, z);
  }

  // ---------------------------------------------------------- Cache local (hors-ligne)
  function cacheSave() { localStorage.setItem(CACHE_KEY, JSON.stringify(zones)); }
  function cacheLoad() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return;
      applyZones(JSON.parse(raw), false);
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------- Synchro
  function setStatus(state, text) {
    const dot = $('#sync-dot'), lbl = $('#save-state');
    dot.className = 'sync-dot ' + state;
    if (text) lbl.textContent = text;
  }
  function hashZones(zs) {
    return JSON.stringify(zs.map((z) => [z.id, z.owner, z.label, z.note, z.color, z.opacity, z.updated_at]));
  }
  function locked() { return interaction > 0 || !$('#modal').hidden || !$('#auth').hidden; }

  // Remplace l'état affiché par la liste fournie
  function applyZones(serverZones, cache) {
    drawnGroup.clearLayers(); layerById.clear();
    zones = serverZones.map((z) => ({
      id: z.id, owner: z.owner, label: z.label || '', note: z.note || '',
      color: z.color, opacity: z.opacity == null ? 0.35 : z.opacity,
      latlngs: z.latlngs, updated_at: z.updated_at,
    }));
    zones.forEach((z) => addLayerForZone(z));
    if (cache !== false) cacheSave();
    renderPanel(); applyIsolation();
  }

  function enqueue(op) { queue.push(op); localStorage.setItem(QUEUE_KEY, JSON.stringify(queue)); }
  async function flushQueue() {
    while (queue.length) {
      const op = queue[0];
      try {
        if (op.t === 'up') await api.upsert(op.z);
        else if (op.t === 'del') await api.del(op.id);
        queue.shift(); localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
      } catch (e) {
        if (e && e.code === '28000') throw e;   // mauvais mot de passe → on remonte
        return false;                           // hors-ligne → on réessaiera
      }
    }
    return true;
  }

  // Envoie immédiatement la file d'attente au serveur (sûr à tout moment)
  async function flush() {
    if (!password) return false;
    try {
      await flushQueue();
      setStatus(queue.length ? 'busy' : 'ok', queue.length ? `Synchro… (${queue.length} en attente)` : 'Synchronisé');
      return queue.length === 0;
    } catch (e) {
      if (e && e.code === '28000') handleBadPassword();
      else setStatus('off', 'Hors-ligne — modifs en attente');
      return false;
    }
  }

  // Cycle périodique : envoie les écritures puis récupère l'état des autres
  async function sync() {
    if (!password) return;
    await flush();
    if (locked()) return;            // on ne reconstruit pas pendant un dessin/une saisie
    try {
      const server = await api.list();
      const h = hashZones(server);
      if (h !== lastHash && !locked()) { lastHash = h; applyZones(server); }
      setStatus('ok', queue.length ? `Synchro… (${queue.length} en attente)` : 'Synchronisé');
    } catch (e) {
      if (e && e.code === '28000') { handleBadPassword(); return; }
      setStatus('off', 'Hors-ligne — modifs en attente');
    }
  }

  // Pousse une zone (optimiste : déjà affichée localement) — envoi immédiat
  function pushZone(z) {
    z.updated_at = new Date().toISOString();
    enqueue({ t: 'up', z: { id: z.id, owner: z.owner, label: z.label, note: z.note, color: z.color, opacity: z.opacity, latlngs: z.latlngs } });
    cacheSave(); setStatus('busy', 'Enregistrement…');
    flush();
  }
  function pushDelete(id) {
    enqueue({ t: 'del', id });
    cacheSave(); setStatus('busy', 'Suppression…');
    flush();
  }

  // ---------------------------------------------------------- Modal zone
  const modal = $('#modal');
  function openModal(id) {
    editingId = id;
    const z = id ? zones.find((x) => x.id === id) : null;
    $('#modal-title').textContent = z ? 'Modifier la zone' : 'Nouvelle zone';
    $('#f-owner').value = z ? z.owner : '';
    $('#f-label').value = z ? z.label : '';
    $('#f-note').value = z ? (z.note || '') : '';
    const color = z ? z.color : nextPaletteColor();
    $('#f-color').value = color;
    $('#f-opacity').value = z ? z.opacity : 0.35;
    buildSwatches(color); refreshOwnerList();
    modal.hidden = false;
    setTimeout(() => $('#f-owner').focus(), 30);
  }
  function closeModal() {
    modal.hidden = true;
    if (!editingId && pendingLayer) drawnGroup.removeLayer(pendingLayer);
    pendingLayer = null; editingId = null;
  }
  function buildSwatches(selected) {
    const box = $('#swatches'); box.innerHTML = '';
    PALETTE.forEach((c) => {
      const s = document.createElement('div');
      s.className = 'swatch' + (c.toLowerCase() === selected.toLowerCase() ? ' sel' : '');
      s.style.background = c; s.title = c;
      s.onclick = () => { $('#f-color').value = c; buildSwatches(c); };
      box.appendChild(s);
    });
  }
  function refreshOwnerList() {
    const dl = $('#owners-list'); dl.innerHTML = '';
    [...new Set(zones.map((z) => z.owner))].forEach((o) => {
      const opt = document.createElement('option'); opt.value = o; dl.appendChild(opt);
    });
  }
  $('#f-owner').addEventListener('change', (e) => {
    const c = ownerColor(e.target.value.trim());
    if (c) { $('#f-color').value = c; buildSwatches(c); }
  });
  $('#zone-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const owner = $('#f-owner').value.trim();
    if (!owner) return;
    const data = {
      owner, label: $('#f-label').value.trim(), note: $('#f-note').value.trim(),
      color: $('#f-color').value, opacity: parseFloat($('#f-opacity').value),
    };
    if (editingId) {
      const z = zones.find((x) => x.id === editingId);
      Object.assign(z, data); refreshLayer(z); pushZone(z);
    } else {
      if (!pendingLayer) { modal.hidden = true; editingId = null; return; }
      const z = Object.assign({ id: uid(), latlngs: pendingLayer.getLatLngs() }, data);
      zones.push(z); addLayerForZone(z, pendingLayer); pendingLayer = null; pushZone(z);
    }
    modal.hidden = true; editingId = null;
    renderPanel();
  });
  $('#modal-cancel').addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  // ---------------------------------------------------------- Événements dessin
  map.on(L.Draw.Event.CREATED, (e) => { pendingLayer = e.layer; drawnGroup.addLayer(pendingLayer); openModal(null); });
  map.on(L.Draw.Event.EDITED, (e) => {
    e.layers.eachLayer((lyr) => {
      const z = zones.find((x) => x.id === lyr._zoneId);
      if (z) { z.latlngs = lyr.getLatLngs(); pushZone(z); }
    });
  });
  map.on(L.Draw.Event.DELETED, (e) => {
    e.layers.eachLayer((lyr) => {
      zones = zones.filter((x) => x.id !== lyr._zoneId);
      layerById.delete(lyr._zoneId);
      pushDelete(lyr._zoneId);
    });
    renderPanel();
  });

  // ---------------------------------------------------------- Panneau
  function ownersSummary() {
    const m = new Map();
    zones.forEach((z) => {
      if (!m.has(z.owner)) m.set(z.owner, { owner: z.owner, color: z.color, count: 0 });
      m.get(z.owner).count++;
    });
    return [...m.values()].sort((a, b) => b.count - a.count);
  }
  function renderLegend() {
    const box = $('#legend'); box.innerHTML = '';
    const owners = ownersSummary();
    $('#legend-empty').hidden = owners.length > 0;
    owners.forEach((o) => {
      const row = document.createElement('div');
      row.className = 'legend-row' + (isolatedOwner && isolatedOwner !== o.owner ? ' dim' : '');
      row.innerHTML = `<span class="legend-dot" style="background:${o.color}"></span>
        <span class="legend-name">${escapeHtml(o.owner)}</span>
        <span class="legend-count">${o.count}</span>`;
      row.onclick = () => { isolatedOwner = (isolatedOwner === o.owner) ? null : o.owner; applyIsolation(); renderLegend(); };
      box.appendChild(row);
    });
  }
  function applyIsolation() {
    zones.forEach((z) => {
      const lyr = layerById.get(z.id); if (!lyr) return;
      const visible = !isolatedOwner || z.owner === isolatedOwner;
      lyr.setStyle({ opacity: visible ? 1 : 0.12, fillOpacity: visible ? z.opacity : 0.04 });
      const tt = lyr.getTooltip();
      if (tt && tt._container) tt._container.style.opacity = visible ? 1 : 0.25;
    });
  }
  function renderZoneList() {
    const list = $('#zone-list'); list.innerHTML = '';
    const q = $('#search').value.trim().toLowerCase();
    const filtered = zones.filter((z) => !q || z.owner.toLowerCase().includes(q)
      || (z.label || '').toLowerCase().includes(q) || (z.note || '').toLowerCase().includes(q));
    $('#zone-count').textContent = zones.length;
    filtered.forEach((z) => {
      const card = document.createElement('div');
      card.className = 'zone-card'; card.style.borderLeftColor = z.color;
      card.innerHTML = `
        <div class="z-top">
          <span class="z-owner">${escapeHtml(z.owner)}</span>
          <span class="zone-actions">
            <button data-act="zoom" title="Aller à la zone">⌖</button>
            <button data-act="edit" title="Modifier">✎</button>
            <button data-act="del" title="Supprimer">🗑</button>
          </span>
        </div>
        ${z.label ? `<div class="z-label">${escapeHtml(z.label)}</div>` : ''}
        ${z.note ? `<div class="z-note">${escapeHtml(z.note)}</div>` : ''}`;
      card.querySelector('[data-act=zoom]').onclick = (e) => { e.stopPropagation(); zoomTo(z.id); };
      card.querySelector('[data-act=edit]').onclick = (e) => { e.stopPropagation(); openModal(z.id); };
      card.querySelector('[data-act=del]').onclick = (e) => { e.stopPropagation(); deleteZone(z.id); };
      card.onclick = () => zoomTo(z.id);
      list.appendChild(card);
    });
  }
  function renderPanel() { renderLegend(); renderZoneList(); refreshOwnerList(); }
  function zoomTo(id) { const lyr = layerById.get(id); if (lyr) map.fitBounds(lyr.getBounds().pad(0.6), { maxZoom: MAX_Z }); }
  function deleteZone(id) {
    const z = zones.find((x) => x.id === id); if (!z) return;
    if (!confirm(`Supprimer la zone de « ${z.owner} » ?`)) return;
    const lyr = layerById.get(id); if (lyr) drawnGroup.removeLayer(lyr);
    layerById.delete(id); zones = zones.filter((x) => x.id !== id);
    pushDelete(id); renderPanel();
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---------------------------------------------------------- Contrôles panneau
  $('#search').addEventListener('input', renderZoneList);
  $('#show-all').addEventListener('click', () => { isolatedOwner = null; applyIsolation(); renderLegend(); });
  $('#draw-free').addEventListener('click', () => {
    polyDrawer.disable(); rectDrawer.disable();
    if (FreeHand.armed) { FreeHand.disable(); } else { FreeHand.enable(); setArmed('draw-free'); }
  });
  $('#draw-poly').addEventListener('click', () => { FreeHand.disable(); rectDrawer.disable(); polyDrawer.enable(); setArmed('draw-poly'); });
  $('#draw-rect').addEventListener('click', () => { FreeHand.disable(); polyDrawer.disable(); rectDrawer.enable(); setArmed('draw-rect'); });
  map.on('draw:drawstop', () => setArmed(null));

  $('#layer-switch').addEventListener('click', (e) => {
    const btn = e.target.closest('button'); if (!btn) return;
    map.removeLayer(currentLayer);
    currentLayer = baseLayers[btn.dataset.layer].addTo(map);
    currentLayer.bringToBack();
    [...e.currentTarget.children].forEach((b) => b.classList.toggle('active', b === btn));
  });
  $('#collapse').addEventListener('click', () => {
    $('#panel').classList.add('hidden'); $('#expand').hidden = false;
    setTimeout(() => map.invalidateSize(), 50);
  });
  $('#expand').addEventListener('click', () => {
    $('#panel').classList.remove('hidden'); $('#expand').hidden = true;
    setTimeout(() => map.invalidateSize(), 50);
  });

  // ---------------------------------------------------------- Export / Import / Reset
  $('#export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(zones, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'territoires-gta.json'; a.click();
    URL.revokeObjectURL(a.href);
  });
  $('#import').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', (e) => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data)) throw new Error('format');
        if (!confirm('Ajouter/mettre à jour ces zones sur la carte partagée ?')) return;
        data.forEach((z) => {
          if (!z.id) z.id = uid();
          if (z.opacity == null) z.opacity = 0.35;
          const existing = zones.find((x) => x.id === z.id);
          if (existing) { Object.assign(existing, z); refreshLayer(existing); }
          else { zones.push(z); addLayerForZone(z); }
          pushZone(zones.find((x) => x.id === z.id));
        });
        renderPanel();
      } catch (err) { alert('Fichier invalide.'); }
    };
    reader.readAsText(file); e.target.value = '';
  });
  $('#reset').addEventListener('click', () => {
    if (!zones.length || !confirm('Tout effacer pour TOUS les utilisateurs ? Action irréversible.')) return;
    [...zones].forEach((z) => pushDelete(z.id));
    drawnGroup.clearLayers(); layerById.clear(); zones = [];
    renderPanel();
  });

  // ---------------------------------------------------------- Mot de passe
  const auth = $('#auth');
  function showAuth(err) {
    auth.hidden = false;
    $('#auth-err').hidden = !err;
    $('#auth-pw').value = '';
    setTimeout(() => $('#auth-pw').focus(), 30);
  }
  function handleBadPassword() {
    password = null; localStorage.removeItem(PW_KEY);
    setStatus('off', 'Mot de passe requis');
    showAuth(true);
  }
  $('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = $('#auth-pw').value;
    if (!pw) return;
    setStatus('busy', 'Vérification…');
    password = pw;
    try {
      const server = await api.list();
      localStorage.setItem(PW_KEY, pw);
      auth.hidden = true;
      lastHash = hashZones(server);
      applyZones(server);
      if (zones.length) map.fitBounds(drawnGroup.getBounds().pad(0.2));
      setStatus('ok', 'Synchronisé');
    } catch (err) {
      password = null;
      if (err && err.code === '28000') showAuth(true);
      else { setStatus('off', 'Serveur injoignable'); $('#auth-err').textContent = 'Serveur injoignable — réessaie.'; $('#auth-err').hidden = false; }
    }
  });
  $('#change-pw').addEventListener('click', async () => {
    const np = prompt('Nouveau mot de passe partagé (à communiquer aux autres) :');
    if (!np) return;
    try { await api.setPassword(password, np); password = np; localStorage.setItem(PW_KEY, np); alert('Mot de passe changé ✓'); }
    catch (e) { alert('Échec du changement de mot de passe.'); }
  });

  // ---------------------------------------------------------- Démarrage
  cacheLoad();                 // affichage immédiat depuis le cache
  renderPanel();
  if (password) {
    // Mot de passe déjà mémorisé → connexion automatique
    auth.hidden = true; setStatus('busy', 'Connexion…');
    api.list()
      .then((server) => {
        lastHash = hashZones(server); applyZones(server);
        if (zones.length) map.fitBounds(drawnGroup.getBounds().pad(0.2));
        setStatus('ok', 'Synchronisé');
      })
      .catch((e) => {
        if (e && e.code === '28000') handleBadPassword();
        else setStatus('off', 'Hors-ligne (cache local)');
      });
  } else {
    showAuth(false);
  }
  setInterval(sync, SYNC_MS);
})();
