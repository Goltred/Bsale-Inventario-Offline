/* Conteo de inventario · Guild Dreams. Funciona sin conexión; todos los datos quedan en este equipo. */
(function () {
  'use strict';
  var VERSION = '1.6.0';
  var C = window.Core;

  // ---------- Utilidades ----------
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function localStamp(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function fmt(n) { return (n || 0).toLocaleString('es-CL'); }

  // ---------- Almacenamiento (IndexedDB) ----------
  var db;
  function openDB() {
    return new Promise(function (res, rej) {
      var req = indexedDB.open('gd-inventario', 1);
      req.onupgradeneeded = function () {
        var d = req.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('events')) d.createObjectStore('events', { keyPath: 'id' });
      };
      req.onsuccess = function () { res(req.result); };
      req.onerror = function () { rej(req.error); };
    });
  }
  function tx(store, mode, fn) {
    return new Promise(function (res, rej) {
      var t = db.transaction(store, mode), out;
      t.oncomplete = function () { res(out); };
      t.onerror = t.onabort = function () { rej(t.error || new Error('Error al guardar')); };
      out = fn(t.objectStore(store));
    });
  }
  function kvGet(k) {
    return new Promise(function (res, rej) {
      var r = db.transaction('kv').objectStore('kv').get(k);
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
    });
  }
  function kvSet(k, v) { return tx('kv', 'readwrite', function (s) { s.put(v, k); }); }
  function allEvents() {
    return new Promise(function (res, rej) {
      var r = db.transaction('events').objectStore('events').getAll();
      r.onsuccess = function () { res(r.result || []); }; r.onerror = function () { rej(r.error); };
    });
  }
  function putEvents(list) { return tx('events', 'readwrite', function (s) { list.forEach(function (e) { s.put(e); }); }); }
  function clearEvents() { return tx('events', 'readwrite', function (s) { s.clear(); }); }

  // ---------- Estado ----------
  var S = {
    catalog: null, template: null, stock: null, products: null, base: null, learned: {}, ajustes: {}, resueltos: {}, index: C.buildIndex([]), events: [], places: [], place: '', boxes: {}, bySku: {},
    settings: { device: '', sound: true, fast: false, bigQty: 30, showBsale: false }, deviceId: ''
  };
  var totalsCache = null;
  function sortEvents() { S.events.sort(function (a, b) { return a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0; }); totalsCache = null; }
  // Vista de los registros: lo contado, más las correcciones de la revisión (S.ajustes) y las sugerencias. S.events nunca se corrige.
  function T() {
    if (!totalsCache) { var view = C.resolveEvents(C.applyChanges(S.events, S.ajustes), S.index, S.learned); totalsCache = C.totals(view); totalsCache.view = view; }
    return totalsCache;
  }
  function V() { return T().view; }
  function NF() { var t = T(); return t.nf || (t.nf = C.knownNotFound(V())); } // no encontrados ya registrados, por código
  function placeOf(e) { // sector actual del registro
    var t = T();
    if (!t.place) {
      var moved = C.movedPlaces(S.events); t.place = {};
      t.view.forEach(function (x) { if (x.type === 'conteo') t.place[x.id] = (!x.lugarFijo && moved[x.id]) || x.lugar; });
    }
    return t.place[e.id] || e.lugar;
  }
  function voidedSet() { var v = {}; S.events.forEach(function (e) { if (e.type === 'anulacion') v[e.anula] = e; }); return v; }

  function setSaved(ok, msg) {
    var el = $('stSaved');
    el.textContent = msg || (ok ? 'Guardado en este equipo' : 'ERROR AL GUARDAR');
    el.className = ok ? 'ok' : 'bad';
  }

  // ---------- Sonido y vibración ----------
  // Vibración: una corta = un registro guardado; una larga = no se guardó o falta algo. Leer un código no vibra.
  var actx;
  function beep(kind) {
    try {
      if (navigator.vibrate && (kind === 'save' || kind === 'error')) navigator.vibrate(kind === 'save' ? 70 : 450);
    } catch (e) {}
    if (!S.settings.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      var seq = kind === 'ok' ? [[1400, 0.08]] : kind === 'choose' ? [[1000, 0.07], [1300, 0.07]] : kind === 'save' ? [[1800, 0.05]] : [[220, 0.35]];
      var t = actx.currentTime;
      seq.forEach(function (n) {
        var o = actx.createOscillator(), g = actx.createGain();
        o.type = kind === 'error' ? 'square' : 'sine'; o.frequency.value = n[0];
        g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + n[1]);
        o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + n[1]);
        t += n[1] + 0.05;
      });
    } catch (e) {}
  }

  // ---------- Modal ----------
  var modalOpen = false;
  function openModal(html, onMount) {
    $('modalCard').innerHTML = html;
    $('modal').classList.remove('hidden');
    modalOpen = true;
    if (onMount) onMount($('modalCard'));
  }
  function closeModal() {
    $('modal').classList.add('hidden');
    $('modalCard').innerHTML = '';
    modalOpen = false;
    focusScan();
  }
  function focusScan() {
    if (!modalOpen && currentTab === 'scan' && !camRunning) setTimeout(function () { $('scanInput').focus(); }, 30);
  }
  function alertBox(title, text, cb) {
    openModal('<h2>' + esc(title) + '</h2><p>' + text + '</p><div class="actions"><button class="primary" id="mOk">Entendido</button></div>', function () {
      $('mOk').focus();
      $('mOk').onclick = function () { closeModal(); if (cb) cb(); };
    });
  }

  // ---------- Lugares ----------
  function renderPlaces() {
    var sel = $('placeSel');
    sel.innerHTML = '<option value="">— elige sector —</option>' + S.places.map(function (p) {
      return '<option' + (p === S.place ? ' selected' : '') + '>' + esc(p) + '</option>';
    }).join('');
    var lp = $('logPlace'), cur = lp.value;
    lp.innerHTML = '<option value="">Todos los sectores</option>' + placesInUse().map(function (p) { return '<option' + (p === cur ? ' selected' : '') + '>' + esc(p) + '</option>'; }).join('');
    $('placeList').innerHTML = S.places.map(function (p, i) {
      var n = C.activeEvents(V()).filter(function (e) { return e.lugar === p; }).length;
      return '<li><span>' + esc(p) + ' <small class="muted">(' + n + ' registros)</small></span>' +
        '<span><button class="ghost small" data-ren="' + i + '">Renombrar</button> <button class="ghost small" data-del="' + i + '">Quitar</button></span></li>';
    }).join('') || '<li class="muted">Aún no hay sectores. Agrega por ejemplo "Bodega A", "Bodega B" y "Tienda".</li>';
    updateStatus();
  }
  function placesInUse() {
    var out = S.places.slice();
    S.events.forEach(function (e) { if (e.lugar && out.indexOf(e.lugar) < 0) out.push(e.lugar); });
    return out;
  }
  function savePlaces() { return kvSet('places', S.places).then(function () { return kvSet('place', S.place); }); }

  // ---------- Estado visible ----------
  function inTemplate() { return S.catalog.items.reduce(function (n, it) { return n + (it.soloLista ? 0 : 1); }, 0); }
  // Etiqueta para productos que están en la lista completa pero no en la plantilla de inventario.
  function stateText(it) { return !it.soloLista ? '' : C.listState(it) === 'Activo' ? 'No está en la toma de inventario' : C.listState(it) + ' en Bsale'; }
  function updateStatus() {
    $('stCatalog').textContent = S.catalog ? ('Catálogo: ' + fmt(inTemplate()) + ' SKU' + (S.products ? ' + ' + fmt(S.catalog.items.length - inTemplate()) + ' inactivos o sin stock' : '') + (S.catalog.meta.Sucursal ? ' · ' + S.catalog.meta.Sucursal : '') + (!S.base ? ' · falta la lista de productos' : '')) : 'Sin archivos de Bsale';
    var n = S.place ? C.activeEvents(V()).filter(function (e) { return e.lugar === S.place; }).reduce(function (a, e) { return a + e.cantidad; }, 0) : 0;
    $('stPlace').textContent = S.place ? (S.place + ': ' + fmt(n) + ' unidades') : '';
    $('noPlaceWarn').classList.toggle('hidden', !!S.place);
    $('noCatalogWarn').classList.toggle('hidden', !!S.catalog);
    $('fastBox').classList.toggle('on', S.settings.fast);
    $('fastHint').textContent = S.settings.fast ? 'Activado: cada lectura suma 1 sin preguntar' : 'Apagado: pregunta la cantidad';
    document.body.classList.toggle('no-place', !S.place);
  }

  // ---------- Flujo de escaneo ----------
  function handleCode(raw, source) {
    var code = C.norm(raw);
    if (!code) return;
    if (!S.place) { beep('error'); alertBox('Falta el sector', 'Elige arriba en qué sector estás antes de escanear.', function () { $('placeSel').focus(); }); return; }
    if (!S.catalog) { beep('error'); alertBox('Falta la lista de productos', 'Carga la lista de productos de Bsale en Ajustes.'); return; }
    var r = C.lookup(S.index, code), box = getBox(code), nf = NF()[code];
    if (box) { beep('ok'); askQty(S.bySku[box.sku], code, 'caja sellada', box); return; }
    // Un código ya registrado como "no encontrado" se reconoce con el mismo nombre.
    if (nf && r.kind !== 'exact') {
      if (r.kind === 'choose' && r.reason !== 'parcial') r.options = [nf].concat(r.options);
      else {
        if (S.settings.fast) { record(nf, 1, code, 'no encontrado, repetido (rápido)'); return; }
        beep('ok'); askQty(nf, code, 'no encontrado, repetido'); return;
      }
    }
    if (r.kind === 'exact') {
      if (S.settings.fast) { record(r.item, 1, code, 'exacta (rápido)'); return; }
      beep('ok');
      askQty(r.item, code, 'exacta');
    } else if (r.kind === 'choose') {
      beep('choose');
      chooseItem(r, code);
    } else {
      // Sin coincidencia por código: probar por nombre (lo escrito puede ser parte del nombre).
      var byName = searchAll(String(raw), 60);
      if (byName.length === 1) { beep('ok'); askQty(byName[0], byName[0].codigo || '', 'búsqueda: ' + String(raw).trim()); return; }
      if (byName.length > 1) { beep('choose'); chooseItem({ reason: 'nombre', options: byName, code: String(raw).trim() }, String(raw).trim()); return; }
      beep('error');
      notFound(code);
    }
  }

  // Busca por nombre en Bsale y entre los productos no encontrados que ya se registraron.
  function searchAll(q, limit) {
    var nf = NF(), list = Object.keys(nf).map(function (k) { return Object.assign({}, nf[k], { nombreBsale: k }); });
    return C.searchText({ items: list }, q, limit).concat(C.searchText(S.index, q, limit)).slice(0, limit);
  }

  // Resultados en vivo mientras se escribe (código, SKU o nombre).
  var liveTimer, liveItems = [];
  function hideLive() { clearTimeout(liveTimer); liveItems = []; $('liveResults').innerHTML = ''; $('liveResults').classList.add('hidden'); }
  function renderLive(q) {
    q = String(q || '').trim();
    if (q.length < 2 || !S.catalog) { hideLive(); return; }
    var r = C.lookup(S.index, q), seen = {}, list = [];
    (r.kind === 'exact' ? [r.item] : r.options).concat(searchAll(q, 40)).forEach(function (it) { var k = it && (it.sku || 'nf ' + it.codigo); if (it && !seen[k]) { seen[k] = 1; list.push(it); } });
    liveItems = list.slice(0, 40);
    var box = $('liveResults');
    box.innerHTML = liveItems.length ? '<div class="live-head">' + liveItems.length + (liveItems.length === 40 ? '+' : '') + ' resultados · Enter busca el código exacto</div>' + liveItems.map(optionRow).join('')
      : '<div class="live-head">Sin resultados para "' + esc(q) + '"</div>';
    box.classList.remove('hidden');
  }

  function itemCard(it, code) {
    var t = it.nf ? T().notFound[it.codigo] : T().bySku[it.sku];
    var here = t && t.porLugar[S.place] ? t.porLugar[S.place] : 0;
    var lugares = t ? Object.keys(t.porLugar).map(function (p) { return esc(p) + ': ' + fmt(t.porLugar[p]); }).join(' · ') : 'nada todavía';
    return '<div class="item-card">' +
      '<div class="item-name">' + esc(it.producto) + '</div>' +
      (it.variante ? '<div class="item-variant">' + esc(it.variante) + '</div>' : '') +
      (it.nf ? '<div class="nf-tag">No encontrado en Bsale</div>' : it.soloLista ? '<div class="nf-tag">' + esc(stateText(it)) + '</div>' : '') +
      '<div class="item-codes">' + (it.nf ? 'Código' : 'SKU') + ' <b>' + esc(it.sku || it.codigo) + '</b>' + (it.barcode && it.barcode !== it.sku ? ' · Código ' + esc(it.barcode) : '') + (code && code !== it.sku && code !== it.barcode && !it.nf ? ' · Leído ' + esc(code) : '') + '</div>' +
      '<div class="item-stats">' + (S.settings.showBsale && it.stock != null ? '<span>Bsale: <b>' + fmt(it.stock) + '</b>' + (it.porDespachar ? ' (por despachar ' + fmt(it.porDespachar) + ')' : '') + '</span>' : '') +
      '<span>Contado total: <b>' + fmt(t ? t.total : 0) + '</b></span><span>Aquí: <b>' + fmt(here) + '</b></span></div>' +
      '<div class="muted small">Por sector: ' + lugares + '</div></div>';
  }

  // Pide la cantidad. Con "box" (caja sellada) pregunta cuántas cajas y registra el total de sobres.
  function askQty(it, code, match, box) {
    var byBox = !!box;
    var own = box ? C.lookup(S.index, code) : null; // la caja puede tener además su propio SKU en Bsale
    openModal(
      '<h2 id="qTitle"></h2>' + itemCard(it, code) +
      '<div class="place-badge">SECTOR <b>' + esc(S.place) + '</b></div>' +
      (box ? '<div class="seg"><button id="qBoxes">Cajas de ' + fmt(box.porCaja) + '</button><button id="qLoose">Sobres sueltos</button></div>' : '') +
      '<div class="qty-row"><button class="qbtn" data-d="-1">−1</button><input id="qtyIn" inputmode="numeric" value="1" autocomplete="off" aria-label="Cantidad u operación"><button class="qbtn" data-d="1">+1</button></div>' +
      '<div class="ops">' + ['×', '+', '-', '(', ')'].map(function (o) { return '<button data-op="' + o + '">' + o + '</button>'; }).join('') + '</div>' +
      '<div class="quick">' + [1, 2, 3, 4, 5, 6, 10, 12, 20, 24].map(function (n) { return '<button data-q="' + n + '">' + n + '</button>'; }).join('') + '</div>' +
      '<div id="qtyRes" class="qty-res"></div><div id="qtyErr" class="err"></div>' +
      '<div class="actions"><button class="ghost" id="qCancel">Cancelar</button><button class="ghost" id="qOther">No es este producto</button>' +
      (!box && code ? '<button class="ghost" id="qMakeBox">Es una caja sellada</button>' : '') +
      (own && own.kind === 'exact' && own.item !== it ? '<button class="ghost" id="qOwn">Registrar la caja con su SKU</button>' : '') +
      '<button class="primary big" id="qOk">Registrar</button></div>',
      function (card) {
        var inp = $('qtyIn'), confirmBig = false;
        function refresh() {
          confirmBig = false; $('qtyErr').textContent = '';
          $('qTitle').textContent = byBox ? '¿Cuántas cajas?' : box ? '¿Cuántos sobres?' : '¿Cuántas unidades?';
          if (box) { $('qBoxes').classList.toggle('on', byBox); $('qLoose').classList.toggle('on', !byBox); }
          var p = C.parseQty(inp.value);
          $('qtyRes').textContent = p.error ? '' : byBox ? fmt(p.value) + (p.value === 1 ? ' caja × ' : ' cajas × ') + fmt(box.porCaja) + ' = ' + fmt(p.value * box.porCaja) + ' sobres' : p.expr ? p.expr + ' = ' + fmt(p.value) : '';
        }
        // Los botones no le quitan el foco al campo, para no cerrar el teclado ni perder el cursor.
        card.querySelectorAll('.qbtn, .ops button, .quick button, .seg button').forEach(function (b) { b.onpointerdown = b.onmousedown = function (e) { e.preventDefault(); }; });
        card.querySelectorAll('.qbtn').forEach(function (b) { b.onclick = function () { var p = C.parseQty(inp.value); inp.value = Math.max(1, (p.value || 0) + parseInt(b.dataset.d, 10)); refresh(); }; });
        card.querySelectorAll('.quick button').forEach(function (b) { b.onclick = function () { inp.value = b.dataset.q; refresh(); }; });
        card.querySelectorAll('.ops button').forEach(function (b) {
          b.onclick = function () { var n = inp.value.length; inp.setSelectionRange(n, n); inp.value += b.dataset.op; inp.focus(); refresh(); };
        });
        if (box) {
          $('qBoxes').onclick = function () { byBox = true; refresh(); };
          $('qLoose').onclick = function () { byBox = false; refresh(); };
        }
        $('qCancel').onclick = closeModal;
        $('qOther').onclick = function () { closeModal(); if (it.nf) notFound(code); else searchByName(it.producto.split(':')[0]); };
        if ($('qMakeBox')) $('qMakeBox').onclick = function () { closeModal(); defineBox(code, !it.nf && code !== it.sku && code !== it.barcode ? it : null); };
        if ($('qOwn')) $('qOwn').onclick = function () { closeModal(); askQty(own.item, code, 'exacta'); };
        function submit() {
          var p = C.parseQty(inp.value);
          if (p.error) {
            // Si el lector escribió un código de barras en este campo, se rechaza.
            if (p.barcode) { inp.value = '1'; refresh(); }
            $('qtyErr').textContent = p.error; beep('error'); inp.focus(); if (p.barcode) inp.select(); return;
          }
          if (p.value > (S.settings.bigQty || 30) && !confirmBig) {
            $('qtyErr').textContent = '¿Seguro que son ' + fmt(p.value) + (byBox ? ' cajas' : ' unidades') + '? Presiona Registrar de nuevo para confirmar.';
            confirmBig = true; beep('choose'); inp.focus(); return;
          }
          var total = byBox ? p.value * box.porCaja : p.value;
          if (total > 99999) { $('qtyErr').textContent = 'La cantidad es demasiado grande.'; beep('error'); return; }
          var extra = {};
          if (p.expr) extra.operacion = p.expr;
          if (byBox) { extra.cajas = p.value; extra.sobresPorCaja = box.porCaja; }
          closeModal();
          record(it, total, code, box && !byBox ? 'caja sellada (sobres sueltos)' : match, '', extra);
        }
        inp.oninput = refresh;
        inp.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); submit(); } else if (e.key === 'Escape') closeModal(); };
        $('qOk').onclick = submit;
        refresh(); inp.focus(); inp.select();
      });
  }

  // ---------- Cajas selladas ----------
  // Relación local: código de la caja -> SKU del sobre y cuántos sobres trae. La caja no se crea en Bsale.
  function getBox(code) { var b = S.boxes[code]; return b && !b.borrada && S.bySku[b.sku] ? b : null; }
  function saveBox(code, data) {
    var next = Object.assign({}, S.boxes); next[code] = Object.assign({ codigo: code, ts: new Date().toISOString() }, data);
    return kvSet('boxes', next).then(function () { S.boxes = next; renderBoxes(); });
  }
  function askPerBox(code, it, done) {
    var old = S.boxes[code];
    openModal('<h2>Sobres por caja</h2><p class="muted">Caja: <b>' + esc(code) + '</b></p><div class="item-card"><div class="item-name">' + esc(it.producto) + '</div>' +
      (it.variante ? '<div class="item-variant">' + esc(it.variante) + '</div>' : '') + '<div class="item-codes">SKU <b>' + esc(it.sku) + '</b></div></div>' +
      '<label>¿Cuántos sobres trae una caja sellada? <input id="bxQty" inputmode="numeric" autocomplete="off" value="' + (old && !old.borrada ? old.porCaja : '') + '" placeholder="Ej: 24"></label><div id="bxErr" class="err"></div>' +
      '<div class="actions"><button class="ghost" id="bxNo">Cancelar</button><button class="primary" id="bxOk">Guardar</button></div>', function () {
        $('bxQty').focus(); $('bxNo').onclick = closeModal;
        function ok() {
          var p = C.parseQty($('bxQty').value);
          if (p.error || p.value > 9999) { $('bxErr').textContent = p.error || 'Es una cantidad demasiado grande para una caja.'; beep('error'); return; }
          saveBox(code, { sku: it.sku, producto: it.producto, variante: it.variante, porCaja: p.value }).then(function () { closeModal(); done(); })
            .catch(function (err) { alertBox('No se pudo guardar', esc(err.message)); });
        }
        $('bxOk').onclick = ok;
        $('bxQty').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); ok(); } };
      });
  }
  function defineBox(code, it) {
    function withItem(x) {
      if (x.sku === code || x.barcode === code) { alertBox('Es el mismo código', 'Ese código es el del propio sobre. Para ingresar varias cajas usa una operación en la cantidad, por ejemplo 24x3.'); return; }
      askPerBox(code, x, function () { askQty(x, code, 'caja sellada', S.boxes[code]); });
    }
    if (it) withItem(it); else searchByName('', code, withItem, '¿Qué sobre trae la caja?', true);
  }
  function renderBoxes() {
    var keys = Object.keys(S.boxes).filter(function (k) { return !S.boxes[k].borrada; });
    $('boxList').innerHTML = keys.map(function (k) {
      var b = S.boxes[k];
      return '<li><span>' + esc(b.producto) + (b.variante ? ' — ' + esc(b.variante) : '') + '<br><small class="muted">Caja ' + esc(k) + ' · SKU ' + esc(b.sku) + ' · ' + fmt(b.porCaja) + ' sobres por caja' +
        (S.catalog && !S.bySku[b.sku] ? ' · <span class="bad-t">el SKU no está en los archivos de Bsale</span>' : '') + '</small></span>' +
        '<span class="li-actions"><button class="ghost small" data-boxedit="' + esc(k) + '">Editar</button> <button class="ghost small" data-boxdel="' + esc(k) + '">Quitar</button></span></li>';
    }).join('') || '<li class="muted">Aún no hay cajas. Escanea una caja sellada y elige "Es una caja sellada".</li>';
  }
  function exportBoxes() {
    if (!Object.keys(S.boxes).length) { alertBox('Sin cajas', 'Todavía no hay cajas selladas para exportar.'); return; }
    download('Cajas_selladas.json', JSON.stringify({ app: 'gd-inventario-cajas', version: VERSION, cajas: S.boxes }, null, 1));
  }
  function mergeInBoxes(cajas) {
    var next = C.mergeBoxes(S.boxes, cajas);
    return kvSet('boxes', next).then(function () { S.boxes = next; renderBoxes(); });
  }
  function importBoxes(file) {
    var r = new FileReader();
    r.onload = function () {
      try {
        var d = JSON.parse(r.result);
        if ((d.app !== 'gd-inventario-cajas' && d.app !== 'gd-inventario') || !d.cajas) throw new Error('El archivo no trae cajas selladas de esta app.');
        mergeInBoxes(d.cajas).then(function () { alertBox('Cajas importadas', 'La lista de cajas selladas quedó actualizada.'); })
          .catch(function (err) { alertBox('No se pudo importar', esc(err.message)); });
      } catch (e) { alertBox('No se pudo importar', esc(e.message)); }
    };
    r.readAsText(file);
  }

  function optionRow(it, i) {
    var t = it.nf ? T().notFound[it.codigo] : T().bySku[it.sku];
    return '<button class="opt" data-i="' + i + '"><span class="opt-name">' + esc(it.producto) + (it.variante ? ' — <b>' + esc(it.variante) + '</b>' : '') + (it.soloLista ? ' <span class="nf-tag">' + esc(stateText(it)) + '</span>' : '') + '</span>' +
      '<span class="opt-meta">' + (it.nf ? 'No encontrado en Bsale · ' + esc(it.codigo) : 'SKU ' + esc(it.sku)) + (it.barcode !== it.sku ? ' · Cód. ' + esc(it.barcode) : '') + (S.settings.showBsale && it.stock != null ? ' · Bsale ' + fmt(it.stock) : '') + ' · Contado ' + fmt(t ? t.total : 0) + '</span></button>';
  }

  function chooseItem(r, code) {
    var title = r.reason === 'variantes' ? 'Este código tiene ' + r.options.length + ' versiones. ¿Cuál es?' :
      r.reason === 'repetido' ? 'Este código está en varios productos. ¿Cuál es?' : r.reason === 'nombre' ? r.options.length + ' productos coinciden. ¿Cuál es?' : 'No hay coincidencia exacta. ¿Es alguno de estos?';
    openModal('<h2>' + esc(title) + '</h2><p class="muted">' + (r.reason === 'nombre' ? 'Búsqueda' : 'Código leído') + ': <b>' + esc(code) + '</b> · Sector: <b>' + esc(S.place) + '</b></p>' +
      '<div class="opts">' + r.options.map(optionRow).join('') + '</div>' +
      '<div class="actions"><button class="ghost" id="cCancel">Cancelar</button><button class="ghost" id="cName">Buscar por nombre</button>' + (r.reason === 'nombre' ? '' : '<button class="ghost" id="cBox">Es una caja sellada</button>') + '<button class="ghost" id="cNF">Ninguno: registrar como no encontrado</button></div>',
      function (card) {
        card.querySelectorAll('.opt').forEach(function (b) {
          b.onclick = function () { var it = r.options[+b.dataset.i]; closeModal(); askQty(it, it.nf ? it.codigo : r.reason === 'nombre' ? '' : code, r.reason === 'parcial' ? 'parcial (elegido)' : r.reason === 'nombre' ? 'búsqueda: ' + code : 'variante (elegida)'); };
        });
        // No se enfoca ninguna opción: así un Enter del lector no elige una por accidente.
        card.setAttribute('tabindex', '-1'); card.focus();
        $('cCancel').onclick = closeModal;
        $('cName').onclick = function () { closeModal(); searchByName('', code); };
        if ($('cBox')) $('cBox').onclick = function () { closeModal(); defineBox(code); };
        $('cNF').onclick = function () { closeModal(); registerNotFound(code); };
      });
  }

  function notFound(code) {
    openModal('<h2 class="bad-t">Código no encontrado</h2><p>No hay ningún producto con el código <b>' + esc(code) + '</b> en la planilla cargada.</p>' +
      '<div class="actions col"><button class="primary" id="nName">Buscar el producto por nombre</button><button id="nBox">Es una caja sellada de sobres</button><button id="nReg">Registrar como no encontrado (con nota)</button><button class="ghost" id="nCancel">Cancelar (leí mal)</button></div>',
      function (card) {
        card.setAttribute('tabindex', '-1'); card.focus();
        $('nName').onclick = function () { closeModal(); searchByName('', code); };
        $('nBox').onclick = function () { closeModal(); defineBox(code); };
        $('nReg').onclick = function () { closeModal(); registerNotFound(code); };
        $('nCancel').onclick = closeModal;
      });
  }

  function registerNotFound(code) {
    openModal('<h2>Registrar sin producto</h2><p class="muted">Código: <b>' + esc(code || '(sin código)') + '</b> · Sector: <b>' + esc(S.place) + '</b></p>' +
      '<label>Describe el producto <input id="nfNote" placeholder="Ej: Catan edición 2024, caja dañada"></label>' +
      '<label>Cantidad (acepta operaciones, ej. 24x3) <input id="nfQty" inputmode="numeric" value="1"></label><div id="nfErr" class="err"></div>' +
      '<div class="actions"><button class="ghost" id="nfCancel">Cancelar</button><button class="primary" id="nfOk">Registrar</button></div>',
      function () {
        $('nfNote').focus();
        $('nfCancel').onclick = closeModal;
        function ok() {
          var p = C.parseQty($('nfQty').value);
          if (p.error) { $('nfErr').textContent = p.error; return; }
          if (!$('nfNote').value.trim()) { $('nfErr').textContent = 'Escribe qué producto es, para poder ubicarlo después.'; return; }
          var note = $('nfNote').value.trim();
          closeModal();
          record(null, p.value, code, 'no encontrado', note, p.expr ? { operacion: p.expr } : null);
        }
        $('nfOk').onclick = ok;
        $('nfQty').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); ok(); } };
      });
  }

  function searchByName(q, code, onPick, title, isBox) {
    openModal('<h2>' + esc(title || 'Buscar por nombre') + '</h2>' + (code ? '<p class="muted">Código leído: <b>' + esc(code) + '</b>' + (isBox ? '. Busca el sobre tal como está en Bsale.' : ' (quedará anotado en el registro)') + '</p>' : '') +
      '<input id="sQ" placeholder="Escribe parte del nombre, variante o SKU" value="' + esc(q || '') + '" autocomplete="off">' +
      '<div class="opts" id="sRes"></div><div class="actions"><button class="ghost" id="sCancel">Cancelar</button></div>',
      function () {
        var res = [];
        function run() {
          res = C.searchText(S.index, $('sQ').value, 60);
          $('sRes').innerHTML = res.length ? res.map(optionRow).join('') : '<p class="muted">Sin resultados.</p>';
          $('sRes').querySelectorAll('.opt').forEach(function (b) {
            b.onclick = function () { var it = res[+b.dataset.i]; closeModal(); if (onPick) onPick(it); else askQty(it, code || '', code ? LEARN : 'búsqueda por nombre'); };
          });
        }
        $('sQ').oninput = run; $('sQ').focus(); run();
        $('sCancel').onclick = closeModal;
      });
  }

  function record(it, qty, code, match, note, extra) {
    var now = new Date();
    if (it && it.nf) { note = it.producto; it = null; } // no encontrado repetido: mismo código y mismo nombre
    var e = {
      id: uid(), type: 'conteo', ts: now.toISOString(), local: localStamp(now), lugar: S.place,
      codigo: code || '', sku: it ? it.sku : '', barcode: it ? it.barcode : '', producto: it ? it.producto : '', variante: it ? it.variante : '',
      cantidad: qty, match: match, nota: note || '', equipo: S.settings.device || '', deviceId: S.deviceId, v: VERSION
    };
    if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
    S.events.push(e); totalsCache = null; if (e.match === LEARN) learnCodes();
    putEvents([e]).then(function () {
      setSaved(true, 'Guardado ' + e.local.slice(11));
      beep('save');
      flash(it ? ('+' + fmt(qty) + ' ' + it.producto + (it.variante ? ' — ' + it.variante : '')) : ('+' + qty + ' no encontrado: ' + (note || code)), true);
    }).catch(function (err) {
      setSaved(false);
      beep('error');
      alertBox('No se pudo guardar', 'El registro NO quedó guardado: ' + esc(err.message) + '. Vuelve a intentarlo.');
      S.events = S.events.filter(function (x) { return x.id !== e.id; }); totalsCache = null;
    }).then(function () { renderRecent(); updateStatus(); if (currentTab !== 'scan') renderTab(currentTab); });
  }

  function voidEvent(target) {
    if (!target || target.type !== 'conteo') return;
    if (voidedSet()[target.id]) return;
    var desc = (target.producto || target.nota || target.codigo) + ' ×' + target.cantidad + ' (' + target.local + ', ' + placeOf(target) + ')';
    openModal('<h2>¿Anular este registro?</h2><p>' + esc(desc) + '</p><p class="muted">El registro original no se borra: queda una anulación en el historial con fecha y hora.</p>' +
      '<div class="actions"><button class="ghost" id="vNo">No</button><button class="danger" id="vYes">Sí, anular</button></div>', function () {
        $('vNo').focus();
        $('vNo').onclick = closeModal;
        $('vYes').onclick = function () {
          var now = new Date();
          var a = { id: uid(), type: 'anulacion', anula: target.id, anulaN: desc, ts: now.toISOString(), local: localStamp(now), lugar: placeOf(target),
            codigo: target.codigo, sku: target.sku, barcode: target.barcode, producto: target.producto, variante: target.variante, cantidad: 0,
            equipo: S.settings.device || '', deviceId: S.deviceId, v: VERSION };
          S.events.push(a); totalsCache = null;
          putEvents([a]).then(function () { if (target.match === LEARN) rebuildCatalog(); setSaved(true, 'Anulado ' + a.local.slice(11)); closeModal(); flash('Anulado: ' + desc, false); })
            .catch(function (err) { S.events = S.events.filter(function (x) { return x.id !== a.id; }); totalsCache = null; setSaved(false); alertBox('No se pudo anular', esc(err.message)); })
            .then(function () { renderRecent(); updateStatus(); renderTab(currentTab); renderPlaces(); });
        };
      });
  }

  // Cambia el sector de un registro, o de todos los de ese producto que estén en el mismo sector.
  // No modifica el conteo: agrega un "traslado" al historial, así que las cantidades nunca cambian.
  function moveEvent(target) {
    if (!target || target.type !== 'conteo' || voidedSet()[target.id]) return;
    var from = placeOf(target), v = voidedSet();
    var dest = S.places.filter(function (p) { return p !== from; });
    if (!dest.length) { alertBox('Falta un sector', 'Crea primero el otro sector en Ajustes → Sectores.'); return; }
    var same = V().filter(function (e) {
      return e.type === 'conteo' && !v[e.id] && !e.excluido && placeOf(e) === from && (target.sku ? e.sku === target.sku : !e.sku && C.nfKey(e) === C.nfKey(target));
    });
    var total = same.reduce(function (a, e) { return a + e.cantidad; }, 0);
    openModal('<h2>Cambiar de sector</h2><div class="item-card"><div class="item-name">' + esc(target.producto || target.nota || target.codigo) + '</div>' +
      (target.variante ? '<div class="item-variant">' + esc(target.variante) + '</div>' : '') + '<div class="item-codes">' + (target.sku ? 'SKU' : 'Código') + ' <b>' + esc(target.sku || target.codigo) + '</b></div></div>' +
      '<div class="place-badge">AHORA EN <b>' + esc(from) + '</b></div>' +
      '<label>Mover a <select id="mvTo"><option value="">— elige sector —</option>' + dest.map(function (p) { return '<option>' + esc(p) + '</option>'; }).join('') + '</select></label><div id="mvErr" class="err"></div>' +
      '<div class="actions"><button class="ghost" id="mvNo">Cancelar</button>' +
      (same.length > 1 ? '<button id="mvAll">Todo lo de ' + esc(from) + ': ' + fmt(total) + ' u. en ' + same.length + ' registros</button>' : '') +
      '<button class="primary" id="mvOne">Solo este registro: ' + fmt(target.cantidad) + ' u.</button></div>', function (card) {
        card.setAttribute('tabindex', '-1'); card.focus(); // un Enter del lector no debe mover nada
        $('mvNo').onclick = closeModal; $('mvTo').onchange = function () { $('mvErr').textContent = ''; };
        function go(list) {
          var to = $('mvTo').value;
          if (!to) { $('mvErr').textContent = 'Elige el sector de destino.'; beep('error'); return; }
          // Siempre posterior a los traslados ya hechos, aunque el reloj de otro equipo esté adelantado.
          var now = new Date(), last = S.events.reduce(function (a, e) { return e.type === 'traslado' && e.ts > a ? e.ts : a; }, '');
          list.forEach(function (e) { if (e.corregido && e.corregido.ts > last) last = e.corregido.ts; });
          var ts = now.toISOString(); if (ts <= last) ts = new Date(Date.parse(last) + 1).toISOString();
          var out = list.map(function (e) {
            return { id: uid(), type: 'traslado', mueve: e.id, mueveN: (e.producto || e.nota || e.codigo) + ' ×' + e.cantidad + ' (' + e.local + '): ' + from + ' → ' + to,
              desde: from, lugar: to, ts: ts, local: localStamp(now), codigo: e.codigo, sku: e.sku, barcode: e.barcode, producto: e.producto, variante: e.variante, cantidad: 0,
              equipo: S.settings.device || '', deviceId: S.deviceId, v: VERSION };
          });
          var units = list.reduce(function (a, e) { return a + e.cantidad; }, 0);
          putEvents(out).then(function () {
            S.events = S.events.concat(out); sortEvents(); closeModal(); beep('save');
            setSaved(true, 'Movido ' + localStamp(now).slice(11)); flash(fmt(units) + ' u. movidas a ' + to, true);
            renderRecent(); updateStatus(); renderPlaces(); renderTab(currentTab);
          }).catch(function (err) { setSaved(false); beep('error'); alertBox('No se pudo mover', esc(err.message)); });
        }
        $('mvOne').onclick = function () { go([target]); };
        if ($('mvAll')) $('mvAll').onclick = function () { go(same); };
      });
  }

  var flashTimer;
  function flash(text, ok) {
    var el = document.querySelector('.flash');
    if (!el) { el = document.createElement('div'); el.className = 'flash'; document.body.appendChild(el); }
    el.textContent = text; el.classList.toggle('flash-bad', !ok); el.classList.add('show');
    clearTimeout(flashTimer); flashTimer = setTimeout(function () { el.classList.remove('show'); }, 2500);
  }

  // Detalle de cómo se llegó a la cantidad: cajas u operación.
  function qtyDetail(e) {
    return (e.cajas ? ' · ' + fmt(e.cajas) + (e.cajas === 1 ? ' caja × ' : ' cajas × ') + fmt(e.sobresPorCaja) : '') + (e.operacion ? ' · ' + e.operacion : '');
  }
  function fixText(e) {
    if (!e.corregido) return '';
    if (e.excluido) return ' · <b class="fix-t">NO SE CUENTA (revisión)</b>';
    var o = e.original, w = [];
    if (o.cantidad !== e.cantidad) w.push('contado: ' + fmt(o.cantidad));
    if (e.corregido.codigo) w.push('leído: ' + o.codigo);
    if (o.sku !== e.sku) w.push('leído como: ' + (o.producto || o.nota || o.codigo));
    return ' · <b class="fix-t">CORREGIDO' + (w.length ? ' (' + esc(w.join(', ')) + ')' : '') + '</b>';
  }
  function rowActions(e) {
    return '<span class="row-actions"><button class="ghost small" data-move="' + e.id + '">Mover</button><button class="ghost small" data-void="' + e.id + '">Anular</button></span>';
  }
  function renderRecent() {
    var v = voidedSet();
    var mine = V().filter(function (e) { return e.type === 'conteo' && e.deviceId === S.deviceId; }).slice(-15).reverse();
    $('recentList').innerHTML = mine.map(function (e) {
      var dead = !!v[e.id] || e.excluido;
      return '<li class="' + (dead ? 'voided' : '') + '"><div><b>+' + e.cantidad + '</b> ' + esc(e.producto || ('NO ENCONTRADO: ' + (e.nota || ''))) + (e.variante ? ' — ' + esc(e.variante) : '') +
        '<div class="muted small">' + esc(e.local.slice(11)) + ' · ' + esc(placeOf(e)) + ' · ' + esc(e.sku || e.codigo) + esc(qtyDetail(e)) + fixText(e) + (dead && !e.excluido ? ' · ANULADO' : '') + '</div></div>' +
        (dead ? '' : rowActions(e)) + '</li>';
    }).join('') || '<li class="muted">Todavía no hay registros.</li>';
  }

  // ---------- Registro ----------
  function renderLog() {
    var v = voidedSet(), pl = $('logPlace').value, f = C.fold($('logFilter').value.trim());
    var rows = V().map(function (e, i) { return { e: e, n: i + 1 }; }).filter(function (x) {
      if (pl && placeOf(x.e) !== pl) return false;
      if (f && C.fold([x.e.sku, x.e.codigo, x.e.producto, x.e.variante, x.e.nota].join(' ')).indexOf(f) < 0) return false;
      return true;
    }).reverse();
    $('logCount').textContent = rows.length + ' registros' + (rows.length > 500 ? ' (se muestran los últimos 500)' : '');
    $('logTable').querySelector('tbody').innerHTML = rows.slice(0, 500).map(function (x) {
      var e = x.e;
      if (e.type === 'anulacion') return '<tr class="void-row"><td>' + x.n + '</td><td>' + esc(e.local) + '</td><td>' + esc(e.lugar) + '</td><td colspan="3">ANULA: ' + esc(e.anulaN) + '</td></tr>';
      if (e.type === 'traslado') return '<tr class="move-row"><td>' + x.n + '</td><td>' + esc(e.local) + '</td><td>' + esc(e.lugar) + '</td><td colspan="3">MOVIDO: ' + esc(e.mueveN) + '</td></tr>';
      var dead = !!v[e.id] || e.excluido, here = placeOf(e), was = e.original ? e.original.lugar : e.lugar;
      return '<tr class="' + (dead ? 'voided' : '') + '"><td>' + x.n + '</td><td>' + esc(e.local) + '</td><td>' + esc(here) + (here !== was ? '<div class="muted small">antes ' + esc(was) + '</div>' : '') + '</td><td>' + esc(e.producto || ('NO ENCONTRADO: ' + e.nota)) + (e.variante ? ' — ' + esc(e.variante) : '') +
        '<div class="muted small">' + esc(e.match) + (e.sugerido ? ' · calza con ' + esc(e.sugerido.producto) + ', sin confirmar' : '') + esc(qtyDetail(e)) + (e.equipo ? ' · ' + esc(e.equipo) : '') + fixText(e) + (dead && !e.excluido ? ' · ANULADO' : '') + '</div>' + (v[e.id] ? '' : '<span class="row-actions"><button class="ghost small" data-fix="' + e.id + '">Corregir</button></span>') + (dead ? '' : rowActions(e)) + '</td><td>' + esc(e.sku || e.codigo) + '</td><td>' + e.cantidad + '</td></tr>';
    }).join('');
  }

  // ---------- Resumen ----------
  var PEND_COLS = ['Qué hacer', 'Producto', 'Variante', 'Unidades', 'SKU en Bsale', 'Código leído', 'Estado en Bsale', 'Sugerencia', 'Nota del conteo', 'Sectores', 'Equipos'];
  var ALERT_COLS = ['Qué revisar', 'Producto', 'Variante', 'Cantidades', 'Unidades', 'SKU', 'Sector', 'Equipos', 'Desde', 'Hasta'];
  var REV_COLS = ['Qué hacer', 'Producto', 'Detalle', 'Unidades', 'SKU', 'Sector', 'Equipos'];
  var DONE_COLS = ['Tipo', 'Producto', 'Antes', 'Ahora', 'Nota', 'Equipo', 'Fecha'];
  var sumRows = []; // filas que se ven en la tabla de Resumen, para los botones
  function openAlerts() { return C.countAlerts(V()).filter(function (r) { return !C.isSolved(r, S.resueltos); }); }
  function pendingRows() { return C.pendingInBsale(S.index, V(), !!S.products); }
  // Productos cuyo código leído no es el de Bsale. Se resuelven usando el código de Bsale en esos registros, o cambiándolo en Bsale.
  var MARK = 'Cambiar código en Bsale';
  function markKey(r) { return 'codigo|' + r._sku + '|' + r._code; }
  function isMarked(r) { var m = S.resueltos[markKey(r)]; return !!m && !m.deshecho; }
  function codeRows() {
    return C.codeDiffs(S.catalog.items, V()).map(function (r) { r.Estado = r._tipo !== 'distinto' ? '' : isMarked(r) ? 'Se cambiará en Bsale' : r._asignado ? 'Asignado en la revisión' : 'Por resolver'; return r; });
  }
  function openCodes() { return codeRows().filter(function (r) { return r._tipo === 'distinto' && r._toma && (!r._asignado || isMarked(r)); }); } // no repite los que ya salen por activar, ni los que alguien ya asignó en la revisión
  // Todo lo que falta resolver, en una sola lista.
  function reviewRows(alerts, pend, codes) {
    return alerts.map(function (r) {
      return { 'Qué hacer': 'REVISAR CONTEO: ' + r['Qué revisar'], 'Producto': r.Producto + (r.Variante ? ' — ' + r.Variante : ''), 'Detalle': r.Cantidades + ' · ' + r.Desde + (r.Hasta !== r.Desde ? ' a ' + r.Hasta.slice(11) : ''), 'Unidades': r.Unidades, 'SKU': r.SKU, 'Sector': r.Sector, 'Equipos': r.Equipos, _alert: r };
    }).concat(pend.map(function (r) {
      return { 'Qué hacer': r['Qué hacer'], 'Producto': r.Producto + (r.Variante ? ' — ' + r.Variante : ''), 'Detalle': [r['Estado en Bsale'], r.Sugerencia, r['Nota del conteo'] ? 'Anotado: ' + r['Nota del conteo'] : ''].filter(Boolean).join('. '), 'Unidades': r.Unidades, 'SKU': r['SKU en Bsale'] || r['Código leído'], 'Sector': r.Sectores, 'Equipos': r.Equipos, _pend: r };
    })).concat(codes.map(function (r) {
      return { 'Qué hacer': isMarked(r) ? 'CAMBIAR CÓDIGO EN BSALE' : 'CÓDIGO DISTINTO', 'Producto': r.Producto + (r.Variante ? ' — ' + r.Variante : ''), 'Detalle': 'Leído ' + r['Código leído'] + (r.Revisar ? '. ' + r.Revisar : ''), 'Unidades': r.Unidades, 'SKU': r['SKU en Bsale'], 'Sector': r.Sectores, 'Equipos': r.Equipos, _codeRow: r };
    }));
  }
  function doneRows() {
    var out = [], byId = {}, codeFix = {};
    V().forEach(function (e) { byId[e.id] = e; });
    Object.keys(S.ajustes).forEach(function (id) {
      var c = S.ajustes[id], e = byId[id]; if (c.deshecho || !e || !e.original) return;
      var o = e.original;
      if (c.codigo && c.cantidad == null && !c.sku && !c.lugar && !c.excluir) { // solo cambió el código: una línea por producto
        var k = e.sku + '|' + o.codigo, g = codeFix[k];
        if (!g) { g = codeFix[k] = { 'Tipo': 'Código de Bsale', 'Producto': e.producto, 'Antes': 'Leído ' + o.codigo, 'Ahora': 'SKU ' + e.sku, 'Nota': '', 'Equipo': c.equipo || '', 'Fecha': c.local, _undoIds: [], _ts: c.ts }; out.push(g); }
        g._undoIds.push(id); g.Nota = g._undoIds.length + (g._undoIds.length === 1 ? ' registro' : ' registros'); return;
      }
      out.push({ 'Tipo': 'Corrección', 'Producto': e.producto || e.nota || e.codigo, 'Antes': '×' + o.cantidad + ' · ' + o.lugar + ' · ' + (o.sku || o.nota || o.codigo), 'Ahora': e.excluido ? 'No se cuenta' : '×' + e.cantidad + ' · ' + placeOf(e) + ' · ' + (e.sku || e.nota || e.codigo),
        'Nota': c.nota || '', 'Equipo': c.equipo || '', 'Fecha': c.local, _undo: id, _ts: c.ts });
    });
    Object.keys(S.resueltos).forEach(function (k) {
      var x = S.resueltos[k]; if (x.deshecho) return;
      if (x.que === MARK) { out.push({ 'Tipo': 'Marcado para cambiar en Bsale', 'Producto': x.producto, 'Antes': x.detalle, 'Ahora': 'Pendiente en Bsale', 'Nota': x.nota || '', 'Equipo': x.equipo || '', 'Fecha': x.local, _reopen: k, _mark: true, _ts: x.ts }); return; }
      out.push({ 'Tipo': 'Aviso solucionado', 'Producto': x.producto, 'Antes': x.que + ' (' + x.detalle + ')', 'Ahora': 'Solucionado', 'Nota': x.nota || '', 'Equipo': x.equipo || '', 'Fecha': x.local, _reopen: k, _ts: x.ts });
    });
    return out.sort(function (a, b) { return a._ts < b._ts ? 1 : -1; });
  }
  function rowButtons(r) {
    var i = sumRows.indexOf(r), p = r._pend || (r._key != null ? r : null), h = '';
    if (r._codeRow || r._code) { var cr = r._codeRow || r; return cr._tipo === 'distinto' ? '<span class="row-actions"><button class="small' + (isMarked(cr) ? '' : ' primary') + '" data-code="' + i + '">' + (isMarked(cr) ? 'Ver' : 'Resolver') + '</button></span>' : ''; }
    if (r._undo || r._undoIds || r._reopen) return '<button class="small" data-undo="' + i + '">Deshacer</button>';
    if (p && p._sug) h += '<button class="small primary" data-confirm="' + esc(p._key) + '" data-sku="' + esc(p._sug) + '">Confirmar</button>';
    if (p && (!p._ids || p['Qué hacer'] !== 'ACTIVAR' || p._sug)) h += '<button class="small" data-assign="' + esc(p._key) + '">Asignar</button>';
    if (r._ids || r._alert || r._pend) h += '<button class="small' + (p ? '' : ' primary') + '" data-review="' + i + '">Revisar</button>';
    return '<span class="row-actions">' + h + '</span>';
  }
  var CODE_COLS = ['SKU en Bsale', 'Código leído', 'Producto', 'Variante', 'Unidades', 'Registros', 'Diferencia de código', 'Estado', 'Revisar', 'Sectores', 'Equipos'];
  function renderSummary() {
    if (!S.catalog) { $('sumCards').innerHTML = '<p class="muted">Carga la planilla para ver el resumen.</p>'; $('sumTable').innerHTML = ''; return; }
    var rep = C.buildReport(S.catalog.items, V(), S.places, {});
    var counted = rep.resumen.filter(function (r) { return r.Estado !== 'NO CONTADO'; });
    var diff = counted.filter(function (r) { return r.Diferencia !== 0 && r.Diferencia !== ''; });
    var unitsC = counted.reduce(function (a, r) { return a + r.Contado; }, 0);
    var unitsB = S.stock ? fmt(S.catalog.items.reduce(function (a, it) { return a + (it.stock || 0); }, 0)) : '—';
    var nf = rep.noEncontrados.reduce(function (a, r) { return a + r.Cantidad; }, 0);
    var pend = pendingRows(), alerts = openAlerts(), codes = openCodes();
    var cards = [
      ['Por resolver', fmt(pend.length + alerts.length + codes.length)],
      ['SKU en la toma de inventario', fmt(inTemplate())], ['SKU contados', fmt(counted.length)], ['SKU sin contar', fmt(rep.noContados.length)],
      ['Sin contar con stock en Bsale', fmt(rep.noContados.filter(function (r) { return r['Stock Bsale'] > 0; }).length)], ['SKU con diferencia', fmt(diff.length)], ['Unidades contadas', fmt(unitsC)], ['Unidades en Bsale', unitsB], ['Unidades no encontradas', fmt(nf)], ['Productos por activar, crear o revisar', fmt(pend.length)], ['Posibles problemas de conteo', fmt(alerts.length)], ['Códigos leídos distintos', fmt(codes.length)]
    ].filter(function (c) { return S.stock || ['Sin contar con stock en Bsale', 'SKU con diferencia', 'Unidades en Bsale'].indexOf(c[0]) < 0; });
    $('sumCards').innerHTML = cards.map(function (c) { return '<div class="card"><div class="card-n">' + c[1] + '</div><div class="card-l">' + c[0] + '</div></div>'; }).join('');

    var mode = $('sumMode').value, f = C.fold($('sumFilter').value.trim());
    var rows, cols;
    $('codeDiffBox').classList.toggle('hidden', mode !== 'codes'); $('pendBox').classList.toggle('hidden', mode !== 'pending');
    $('alertBoxSum').classList.toggle('hidden', mode !== 'alerts');
    $('reviewBox').classList.toggle('hidden', mode !== 'review'); $('doneBox').classList.toggle('hidden', mode !== 'done');
    var done = mode === 'review' || mode === 'done' ? doneRows() : [];
    if (mode === 'review') {
      rows = reviewRows(alerts, pend, codes); cols = [''].concat(REV_COLS);
      $('reviewLeft').textContent = rows.length ? 'Quedan ' + fmt(rows.length) + ' por resolver' : 'Todo resuelto: 0 por resolver';
      var cnt = {}; pend.forEach(function (r) { cnt[r['Qué hacer']] = (cnt[r['Qué hacer']] || 0) + 1; });
      var toChange = codes.filter(isMarked).length;
      if (codes.length > toChange) cnt['CÓDIGO DISTINTO'] = codes.length - toChange;
      if (toChange) cnt['CAMBIAR CÓDIGO EN BSALE'] = toChange;
      $('reviewInfo').textContent = ['Conteo por revisar: ' + alerts.length].concat(Object.keys(cnt).map(function (k) { return k.charAt(0) + k.slice(1).toLowerCase().replace('bsale', 'Bsale') + ': ' + cnt[k]; })).join(' · ') +
        ' — Ya hechos: ' + fmt(done.filter(function (r) { return !r._mark; }).length);
      var sug = pend.filter(function (r) { return r._sug; }).length;
      $('btnConfirmAll2').classList.toggle('hidden', !sug); $('btnConfirmAll2').textContent = 'Confirmar los ' + sug + ' que calzan por código';
      $('reviewWarn').classList.toggle('hidden', !!S.products);
    } else if (mode === 'done') {
      rows = done; cols = [''].concat(DONE_COLS); $('btnReset').classList.toggle('hidden', !done.length);
      $('doneInfo').textContent = done.length + (done.length === 1 ? ' cambio' : ' cambios') + ' de revisión. Lo contado sigue guardado tal como se registró.';
    } else if (mode === 'alerts') { rows = alerts; cols = [''].concat(ALERT_COLS); }
    else if (mode === 'pending') {
      rows = pend; cols = [''].concat(PEND_COLS);
      var by = {}; pend.forEach(function (r) { by[r['Qué hacer']] = (by[r['Qué hacer']] || 0) + 1; });
      $('pendInfo').textContent = pend.length ? Object.keys(by).map(function (k) { return k + ': ' + by[k]; }).join(' · ') : 'Todo lo contado está en la toma de inventario.';
      var sg = pend.filter(function (r) { return r._sug; }).length;
      $('btnConfirmAll').classList.toggle('hidden', !sg); $('btnConfirmAll').textContent = 'Confirmar los ' + sg + ' que calzan por código';
      $('pendWarn').classList.toggle('hidden', !!S.products);
    } else if (mode === 'codes') {
      rows = codeRows(); cols = [''].concat(CODE_COLS);
      var dist = rows.filter(function (r) { return r._tipo === 'distinto'; }), skus = {};
      dist.forEach(function (r) { skus[r['SKU en Bsale']] = true; });
      var np = Object.keys(skus).length;
      $('codeDiffInfo').textContent = np + (np === 1 ? ' producto' : ' productos') + ' con un código leído distinto al SKU de Bsale (' + dist.length + (dist.length === 1 ? ' código' : ' códigos') + '). Aparte, variantes sin sufijo o con ese código de barras ya en Bsale: ' + (rows.length - dist.length) + '.';
      if (!$('codeAll').checked) rows = rows.filter(function (r) { return r._tipo === 'distinto'; });
    } else if (mode === 'notfound') { rows = rep.noEncontrados; cols = [''].concat(['Código leído', 'Cantidad', 'Notas'], rep.lugares); }
    else {
      rows = mode === 'diff' && S.stock ? diff : mode === 'diff' ? counted : mode === 'counted' ? counted : mode === 'notcounted' ? rep.resumen.filter(function (r) { return r.Estado === 'NO CONTADO'; }) : rep.resumen;
      cols = ['SKU', 'Producto', 'Variante', 'Stock Bsale', 'Contado', 'Diferencia'].concat(rep.lugares);
    }
    if (f) rows = rows.filter(function (r) { return C.fold(cols.map(function (c) { return r[c]; }).join(' ')).indexOf(f) >= 0; });
    sumRows = rows;
    $('sumTable').querySelector('thead').innerHTML = '<tr>' + cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr>';
    $('sumTable').querySelector('tbody').innerHTML = rows.slice(0, 1000).map(function (r) {
      return '<tr>' + cols.map(function (c) {
        if (c === '') return '<td>' + rowButtons(r) + '</td>';
        var v = r[c]; var cls = c === 'Diferencia' && v ? (v > 0 ? ' class="pos"' : ' class="neg"') : '';
        return '<td' + cls + '>' + esc(typeof v === 'number' && c === 'Diferencia' && v > 0 ? '+' + v : v) + '</td>';
      }).join('') + '</tr>';
    }).join('') || '<tr><td colspan="' + cols.length + '" class="muted">Nada que mostrar.</td></tr>';
  }


  // Registros vigentes de una fila de Resumen. La clave es "nf:código o nota" o "sku:SKU".
  function groupOf(key) {
    var bySkuKey = key.indexOf('sku:') === 0, k = key.replace(/^(sku|nf):/, '');
    return C.activeEvents(V()).filter(function (e) { return bySkuKey ? e.sku === k : !e.sku && C.nfKey(e) === k; });
  }

  // ---------- Revisión: correcciones y avisos solucionados ----------
  // Se guardan aparte de los registros ("ajustes" y "resueltos"), así que siempre se puede volver a lo contado.
  function stampOf(prev) { // fecha siempre posterior a la del cambio anterior, aunque venga de un equipo con el reloj adelantado
    var now = new Date(), ts = now.toISOString();
    if (prev && ts <= prev.ts) ts = new Date(Date.parse(prev.ts) + 1).toISOString();
    return { ts: ts, local: localStamp(now), equipo: S.settings.device || '', v: VERSION };
  }
  function afterReview() { rebuildCatalog(); renderRecent(); updateStatus(); renderPlaces(); renderTab(currentTab); }
  // list: [{ id, campos }]. Con campos null se vuelve a lo contado. Con keep se conservan las otras correcciones del registro.
  function saveChanges(list, keep) {
    var next = Object.assign({}, S.ajustes);
    list.forEach(function (x) {
      var prev = next[x.id], base = keep && prev && !prev.deshecho ? prev : {};
      next[x.id] = Object.assign({}, base, x.campos || { deshecho: true }, stampOf(prev));
    });
    return kvSet('ajustes', next).then(function () { S.ajustes = next; totalsCache = null; setSaved(true, 'Corregido ' + localStamp(new Date()).slice(11)); afterReview(); });
  }
  function saveMark(r, on) {
    var k = markKey(r), next = Object.assign({}, S.resueltos);
    next[k] = Object.assign({ que: MARK, ids: [], producto: r.Producto, detalle: 'SKU ' + r['SKU en Bsale'] + ', leído ' + r._code }, on ? {} : { deshecho: true }, stampOf(next[k]));
    return kvSet('resueltos', next).then(function () { S.resueltos = next; renderTab(currentTab); });
  }
  // Decide qué hacer cuando el código leído no es el de Bsale. El producto y las cantidades no cambian, salvo que se elija el otro producto.
  function openCode(r) {
    r = r._codeRow || r;
    var ids = r._ids, marked = isMarked(r), other = r._otro ? S.bySku[r._otro] : null;
    var list = V().filter(function (e) { return ids.indexOf(e.id) >= 0; });
    openModal('<h2>Código distinto</h2><p><b>' + esc(r.Producto) + '</b>' + (r.Variante ? ' — ' + esc(r.Variante) : '') + '</p>' +
      '<div class="item-card"><div class="item-codes">En Bsale <b>' + esc(r['SKU en Bsale']) + '</b></div><div class="item-codes">Leído <b>' + esc(r._code) + '</b></div></div>' +
      (r.Revisar ? '<p' + (r._riesgo ? ' class="bad-t"' : ' class="muted"') + '>' + esc(r.Revisar) + '.</p>' : '') +
      '<p class="muted">' + (marked ? 'Está marcado para cambiarlo en Bsale. Se cierra al cargar una lista de productos con el código nuevo.' : 'Las ' + fmt(r.Unidades) + ' unidades ya suman a este producto. Elige qué código queda.') + '</p>' +
      (other ? '<p>El código leído es de este otro producto:</p>' + itemCard(other, '') + '<button id="cdOther">Los registros son de este otro producto</button>' : '') +
      '<div class="btn-col"><button' + (r._riesgo ? '' : ' class="primary"') + ' id="cdUse">Usar el código de Bsale en ' + (ids.length === 1 ? 'este registro' : 'estos ' + ids.length + ' registros') + '</button>' +
      (other && !marked ? '' : '<button id="cdMark">' + (marked ? 'Ya no lo cambiaré en Bsale' : 'Lo cambiaré en Bsale') + '</button>') + '</div><ul class="confirm-list">' +
      list.map(function (e) { return '<li class="rev-li"><span><b>×' + fmt(e.cantidad) + '</b> · ' + esc(placeOf(e)) + ' · ' + esc(e.local) + '<br><small class="muted">' + esc(e.equipo || '') + ' · ' + esc(e.match) + '</small></span><button class="small" data-fixin="' + e.id + '">Corregir</button></li>'; }).join('') +
      '</ul><div class="actions"><button class="ghost" id="cdNo">Cerrar</button></div>', function (card) {
        card.setAttribute('tabindex', '-1'); card.focus();
        $('cdNo').onclick = closeModal;
        card.querySelectorAll('[data-fixin]').forEach(function (b) { b.onclick = function () { closeModal(); openFix(b.dataset.fixin); }; });
        $('cdUse').onclick = function () {
          this.disabled = true;
          saveChanges(ids.map(function (id) { return { id: id, campos: { codigo: r._sku } }; }), true).then(function () { closeModal(); beep('save'); flash('Queda con el código de Bsale', true); }).catch(failSave);
        };
        if ($('cdMark')) $('cdMark').onclick = function () { this.disabled = true; saveMark(r, !marked).then(function () { closeModal(); flash(marked ? 'Marca quitada' : 'Marcado para cambiar en Bsale', true); }).catch(failSave); };
        if (other) $('cdOther').onclick = function () { this.disabled = true; saveAssign([{ group: list, it: other }], 'Asignado a ' + other.sku); };
      });
  }
  function productFields(it) { return { sku: it.sku, barcode: it.barcode, producto: it.producto, variante: it.variante }; }
  function failSave(err) { setSaved(false); beep('error'); alertBox('No se pudo guardar', esc(err.message)); }
  function saveAssign(pairs, okText) {
    var list = [];
    pairs.forEach(function (p) { p.group.forEach(function (e) { list.push({ id: e.id, campos: Object.assign(productFields(p.it), { codigo: '' }) }); }); });
    return saveChanges(list, true).then(function () { closeModal(); flash(okText, true); }).catch(failSave);
  }
  function solveAlert(r, nota) {
    var key = r['Qué revisar'] + '|' + r._ids.slice().sort().join(','), next = Object.assign({}, S.resueltos);
    next[key] = Object.assign({ que: r['Qué revisar'], ids: r._ids, producto: r.Producto, detalle: r.Cantidades + ', ' + r.Sector, nota: nota || '' }, stampOf(S.resueltos[key]));
    return kvSet('resueltos', next).then(function () { S.resueltos = next; renderTab(currentTab); });
  }
  function undoDone(r) {
    if (r._undo) return saveChanges([{ id: r._undo, campos: null }]).then(function () { flash('Corrección deshecha', true); }).catch(failSave);
    if (r._undoIds) return saveChanges(r._undoIds.map(function (id) { return { id: id, campos: null }; })).then(function () { flash('Corrección deshecha', true); }).catch(failSave);
    var next = Object.assign({}, S.resueltos); next[r._reopen] = Object.assign({}, next[r._reopen], stampOf(next[r._reopen]), { deshecho: true });
    return kvSet('resueltos', next).then(function () { S.resueltos = next; renderTab(currentTab); flash('Aviso abierto otra vez', true); }).catch(failSave);
  }
  function recordOf(id) { return V().filter(function (e) { return e.id === id; })[0]; }
  function rawOf(id) { return S.events.filter(function (e) { return e.id === id; })[0]; }

  // Corrige un registro: cantidad, producto, sector, o no contarlo. "draft" conserva lo escrito al elegir otro producto.
  function openFix(id, done, draft) {
    var e = recordOf(id), raw = rawOf(id); if (!e || !raw || voidedSet()[id]) return;
    var rawPlace = C.movedPlaces(S.events)[id] || raw.lugar;
    var d = draft || { cantidad: e.corregido && e.corregido.operacion ? e.corregido.operacion : String(e.cantidad), lugar: placeOf(e), it: e.sku ? { sku: e.sku, barcode: e.barcode, producto: e.producto, variante: e.variante } : null, excluir: !!e.excluido, nota: e.corregido ? e.corregido.nota || '' : '' };
    var places = placesInUse(); if (places.indexOf(d.lugar) < 0) places.push(d.lugar);
    openModal('<h2>Corregir registro</h2><p class="muted">Contado: <b>×' + fmt(raw.cantidad) + '</b>' + esc(qtyDetail(raw)) + ' · ' + esc(raw.local) + ' · ' + esc(raw.lugar) + (raw.equipo ? ' · ' + esc(raw.equipo) : '') + (raw.codigo ? ' · leído ' + esc(raw.codigo) : '') + (raw.nota ? ' · "' + esc(raw.nota) + '"' : '') + '</p>' +
      '<div class="item-card"><div class="item-name">' + esc(d.it ? d.it.producto : 'NO ENCONTRADO: ' + (raw.nota || raw.codigo)) + '</div>' + (d.it && d.it.variante ? '<div class="item-variant">' + esc(d.it.variante) + '</div>' : '') +
      (d.it ? '<div class="item-codes">SKU <b>' + esc(d.it.sku) + '</b></div>' : '') + '<button class="small" id="fxItem">Cambiar producto</button></div>' +
      '<label>Cantidad (acepta operaciones, ej. 24x3) <input id="fxQty" inputmode="numeric" autocomplete="off" value="' + esc(d.cantidad) + '"></label><div class="ops">' + ['×', '+', '-', '(', ')'].map(function (o) { return '<button data-op="' + o + '">' + o + '</button>'; }).join('') + '</div><div id="fxRes" class="qty-res"></div>' +
      '<label>Sector <select id="fxPlace">' + places.map(function (p) { return '<option' + (p === d.lugar ? ' selected' : '') + '>' + esc(p) + '</option>'; }).join('') + '</select></label>' +
      '<label class="check"><input type="checkbox" id="fxOut"' + (d.excluir ? ' checked' : '') + '> No contar este registro (por ejemplo, si está repetido)</label>' +
      '<label>Nota (opcional) <input id="fxNote" autocomplete="off" value="' + esc(d.nota) + '"></label><div id="fxErr" class="err"></div>' +
      '<div class="actions"><button class="ghost" id="fxNo">Cancelar</button>' + (e.corregido ? '<button class="ghost" id="fxBack">Volver a lo contado</button>' : '') + '<button class="primary" id="fxOk">Guardar corrección</button></div>', function (card) {
        var inp = $('fxQty');
        card.setAttribute('tabindex', '-1'); card.focus();
        function finish() { closeModal(); if (done) done(); }
        function read() { return { cantidad: inp.value, lugar: $('fxPlace').value, it: d.it, excluir: $('fxOut').checked, nota: $('fxNote').value.trim() }; }
        function show() { var p = C.parseQty(inp.value); $('fxRes').textContent = !p.error && p.expr ? p.expr + ' = ' + fmt(p.value) : ''; $('fxErr').textContent = ''; }
        inp.oninput = show; show();
        card.querySelectorAll('.ops button').forEach(function (b) {
          b.onpointerdown = b.onmousedown = function (ev) { ev.preventDefault(); };
          b.onclick = function () { inp.value += b.dataset.op; inp.focus(); show(); };
        });
        $('fxItem').onclick = function () {
          var now = read(); closeModal();
          searchByName((raw.nota || raw.producto || '').split(/\s+/).slice(0, 3).join(' '), raw.codigo, function (it) { now.it = productFields(it); openFix(id, done, now); }, 'Cambiar producto');
        };
        $('fxNo').onclick = finish;
        if ($('fxBack')) $('fxBack').onclick = function () { saveChanges([{ id: id, campos: null }]).then(finish).catch(failSave); };
        $('fxOk').onclick = function () {
          var x = read(), p = C.parseQty(x.cantidad), c = {};
          if (p.error && !x.excluir) { $('fxErr').textContent = p.error + (/1 o más/.test(p.error) ? ' Si no hay ninguna, marca "No contar este registro".' : ''); beep('error'); return; }
          if (!p.error && p.value !== raw.cantidad) { c.cantidad = p.value; if (p.expr) c.operacion = p.expr; }
          if (x.it && x.it.sku !== raw.sku) Object.assign(c, x.it);
          if (x.lugar !== rawPlace) c.lugar = x.lugar;
          if (x.excluir) c.excluir = true;
          if (e.corregido && e.corregido.codigo && x.it && x.it.sku === e.sku) c.codigo = e.corregido.codigo;
          if (!Object.keys(c).length) c = null; else if (x.nota) c.nota = x.nota;
          if (!c && !e.corregido) { finish(); return; } // nada cambió
          this.disabled = true;
          saveChanges([{ id: id, campos: c }]).then(function () { beep('save'); finish(); flash(c ? 'Corrección guardada' : 'Quedó como se contó', true); }).catch(failSave);
        };
      });
  }

  // Muestra los registros de una fila de Resumen para corregirlos o darla por solucionada.
  function openReview(r) {
    var a = r._alert || (r['Qué revisar'] ? r : null), p = a ? null : r._pend || r, ids = (a || p)._ids, v = voidedSet();
    var list = V().filter(function (e) { return ids.indexOf(e.id) >= 0; });
    var open = a && openAlerts().some(function (x) { return x['Qué revisar'] === a['Qué revisar'] && x._ids.some(function (id) { return ids.indexOf(id) >= 0; }); });
    var help = a ? (open ? 'Si está bien, márcalo como solucionado. Si no, corrige el registro que tenga el problema.' : 'Con la corrección, este aviso ya no aparece.')
      : p['Qué hacer'] === 'ACTIVAR' ? 'Actívalo en Bsale. Esta línea se cierra al cargar una lista de productos nueva donde aparezca activo.' + (p._sug ? ' Antes, confirma que es el producto correcto.' : '')
      : p['Qué hacer'] === 'PODRÍA EXISTIR' ? 'El código leído no está en Bsale, pero hay productos con un nombre parecido. Si es uno de estos, elígelo. Si ninguno corresponde, búscalo en Bsale antes de crearlo.'
      : p['Qué hacer'] === 'ELEGIR VERSIÓN' ? 'El código leído sirve para varios productos. Elige cuál se contó.'
      : p['Qué hacer'] === 'BUSCAR O CREAR' ? 'El código leído no está en Bsale, pero el producto puede existir con otro código, activo o inactivo. Búscalo por nombre antes de crearlo. Si existe y está activo, usa Asignar. Si no existe, créalo con este código y carga una lista nueva.'
      : p['Qué hacer'] === 'LISTA NUEVA' ? 'Ya está activo. Esta línea se cierra al cargar una lista de productos nueva.' : p.Sugerencia;
    var cand = p ? (p._cand || []).map(function (s) { return S.bySku[s]; }).filter(Boolean) : [];
    openModal('<h2>' + esc(a ? a['Qué revisar'] : p['Qué hacer']) + '</h2><p><b>' + esc((a || p).Producto) + '</b>' + ((a || p).Variante ? ' — ' + esc((a || p).Variante) : '') + '</p><p class="muted">' + esc(help) + '</p>' + cand.map(function (it, i) {
        return '<div class="rev-li cand"><span><b>' + esc(it.producto + (it.variante ? ' — ' + it.variante : '')) + '</b><br><small class="muted">SKU ' + esc(C.skuOut(it)) + ' · ' + esc(it.soloLista ? C.listState(it) : 'Activo') + '</small></span><button class="small" data-cand="' + i + '">Es este</button></div>';
      }).join('') + '<ul class="confirm-list">' +
      list.map(function (e) {
        var dead = v[e.id] || e.excluido;
        return '<li class="rev-li"><span class="' + (dead ? 'voided' : '') + '"><b>×' + fmt(e.cantidad) + '</b> · ' + esc(placeOf(e)) + ' · ' + esc(e.local) + '<br><small class="muted">' + esc(e.equipo || '') + ' · ' + esc(e.match) + esc(qtyDetail(e)) + fixText(e) + '</small></span>' +
          (v[e.id] ? '' : '<button class="small" data-fixin="' + e.id + '">Corregir</button>') + '</li>';
      }).join('') + '</ul>' + (open ? '<label>Nota (opcional) <input id="rvNote" autocomplete="off" placeholder="Ej: contado otra vez, está bien"></label>' : '') +
      '<div class="actions"><button class="ghost" id="rvNo">Cerrar</button>' + (open ? '<button class="primary" id="rvOk">Marcar como solucionado</button>' : '') + '</div>', function (card) {
        card.setAttribute('tabindex', '-1'); card.focus();
        $('rvNo').onclick = closeModal;
        card.querySelectorAll('[data-cand]').forEach(function (b) { b.onclick = function () { closeModal(); askAssign(p._key, cand[+b.dataset.cand], '¿Asignar?'); }; });
        card.querySelectorAll('[data-fixin]').forEach(function (b) { b.onclick = function () { closeModal(); openFix(b.dataset.fixin, function () { openReview(r); }); }; });
        if (open) $('rvOk').onclick = function () { this.disabled = true; solveAlert(a, $('rvNote').value.trim()).then(function () { closeModal(); beep('save'); flash('Solucionado', true); }).catch(failSave); };
      });
  }

  // Descarta todas las correcciones y avisos solucionados. Los registros contados no se tocan.
  function resetReview() {
    var n = doneRows().length;
    openModal('<h2 class="bad-t">Volver al conteo original</h2><p>Se descartarán los <b>' + n + '</b> cambios de revisión de este equipo. Los registros contados quedan tal como se hicieron, con las anulaciones y traslados hechos con "Anular" y "Mover". Antes se descarga un respaldo.</p><p>Escribe <b>REINICIAR</b> para confirmar.</p>' +
      '<input id="rsIn" autocomplete="off"><div class="actions"><button class="ghost" id="rsNo">Cancelar</button><button class="danger" id="rsYes">Reiniciar</button></div>', function () {
        $('rsIn').focus(); $('rsNo').onclick = closeModal;
        $('rsYes').onclick = function () {
          if ($('rsIn').value.trim().toUpperCase() !== 'REINICIAR') return;
          backup();
          function clear(map) { var o = {}; Object.keys(map).forEach(function (k) { o[k] = map[k].deshecho ? map[k] : Object.assign({}, map[k], stampOf(map[k]), { deshecho: true }); }); return o; }
          var a = clear(S.ajustes), b = clear(S.resueltos);
          Promise.all([kvSet('ajustes', a), kvSet('resueltos', b)]).then(function () { S.ajustes = a; S.resueltos = b; totalsCache = null; closeModal(); afterReview(); flash('Volviste al conteo original', true); }).catch(failSave);
        };
      });
  }
  function units(group) { return group.reduce(function (a, e) { return a + e.cantidad; }, 0); }
  function askAssign(key, it, title) {
    var group = groupOf(key); if (!group.length || !it) return;
    var notes = []; group.forEach(function (e) { var n = e.nota || e.producto; if (n && notes.indexOf(n) < 0) notes.push(n); });
    openModal('<h2>' + esc(title) + '</h2><p><b>' + fmt(units(group)) + '</b> unidades (' + group.length + ' registros) de "' + esc(notes.join(' | ') || key.replace(/^(sku|nf):/, '')) + '" pasarán a:</p>' + itemCard(it, '') +
      '<div class="actions"><button class="ghost" id="aNo">Cancelar</button><button class="primary" id="aYes">' + esc(title.replace(/[¿?]/g, '')) + '</button></div>', function () {
        $('aNo').onclick = closeModal;
        $('aYes').onclick = function () { this.disabled = true; saveAssign([{ group: group, it: it }], 'Asignado a ' + it.sku); };
      });
  }
  function assignNotFound(key) {
    var group = groupOf(key); if (!group.length) return;
    var hint = (group[0].nota || group[0].producto || '').split(/\s+/).slice(0, 3).join(' ');
    searchByName(hint, group[0].codigo || '', function (it) { askAssign(key, it, '¿Asignar?'); }, 'Asignar a un producto de Bsale');
  }
  // Muestra todos los que calzan por código, para revisarlos antes de confirmarlos juntos.
  function confirmAll() {
    var pairs = pendingRows().filter(function (r) { return r._sug; }).map(function (r) { return { r: r, group: groupOf(r._key), it: S.bySku[r._sug] }; });
    if (!pairs.length) return;
    openModal('<h2>¿Confirmar ' + pairs.length + ' productos?</h2><p class="muted">Compara lo que se escribió al contar con el producto de Bsale. Si alguno no corresponde, cancela y usa "Asignar" en ese.</p><ul class="confirm-list">' +
      pairs.map(function (p) { return '<li>"' + esc(p.r['Nota del conteo'] || p.group[0].producto || p.group[0].codigo) + '" ×' + fmt(units(p.group)) + '<br><b>' + esc(p.it.producto + (p.it.variante ? ' — ' + p.it.variante : '')) + '</b></li>'; }).join('') +
      '</ul><div class="actions"><button class="ghost" id="caNo">Cancelar</button><button class="primary" id="caYes">Confirmar todos</button></div>', function () {
        $('caNo').onclick = closeModal;
        $('caYes').onclick = function () { this.disabled = true; saveAssign(pairs, pairs.length + ' productos confirmados'); };
      });
  }

  function sheet(rows, cols) {
    rows = rows.map(function (r) { var o = {}; cols.forEach(function (c) { o[c] = r[c]; }); return o; }); // solo las columnas pedidas
    var ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{}], { header: cols });
    ws['!cols'] = cols.map(function (c) { return { wch: Math.min(60, Math.max(8, c.length + 2, c === 'Producto' ? 45 : 0)) }; });
    return ws;
  }

  function stamp() { return localStamp(new Date()).replace(/[-: ]/g, '').slice(0, 12); }

  // Archivo para "Toma de inventario" de Bsale: mismas columnas que la plantilla, solo productos activos.
  function tomaRows() {
    return C.buildToma(S.catalog.items, V(), { soloContados: !$('optAll').checked });
  }
  function checkBeforeToma(next) {
    if (!S.catalog) { alertBox('Faltan archivos', 'Carga la lista de productos de Bsale en Ajustes.'); return; }
    if (!S.base) { alertBox('Falta la lista de productos', 'Para generar el archivo de carga necesito la lista de productos de Bsale. Cárgala en Ajustes.'); return; }
    if (S.base.tipo === 'plantilla' && S.base.rows.some(function (r) { return !r.skuBsale; })) {
      alertBox('Carga la lista de productos', 'La plantilla se cargó con una versión anterior de la app, que quitaba los espacios de algunos SKU y Bsale podría no reconocerlos. Carga en Ajustes la lista completa de productos; los registros no cambian.'); return;
    }
    var T0 = T().bySku;
    var zeroed = S.catalog.items.filter(function (it) { return !T0[it.sku] && it.stock > 0; });
    var msgs = [];
    if ($('optAll').checked && zeroed.length) msgs.push('<b>' + fmt(zeroed.length) + ' SKU con stock en Bsale no fueron contados</b> y quedarán en <b>0</b> (suman ' + fmt(zeroed.reduce(function (a, it) { return a + it.stock; }, 0)) + ' unidades). Revisa la hoja "No contados" del informe.');
    var pend = pendingRows(), alerts = openAlerts().length;
    if (pend.length) msgs.push('<b class="bad-t">' + fmt(pend.length) + ' productos contados quedan FUERA del archivo</b> (' + fmt(pend.reduce(function (a, r) { return a + r.Unidades; }, 0)) + ' unidades), porque no están activos en Bsale, no existen o falta confirmarlos. Están en Resumen → Por resolver.');
    if (alerts) msgs.push('Quedan <b>' + fmt(alerts) + ' posibles problemas de conteo</b> por revisar.');
    if (!msgs.length) { next(); return; }
    openModal('<h2>Antes de descargar</h2><p>' + msgs.join('</p><p>') + '</p><div class="actions"><button class="ghost" id="tNo">Volver</button><button class="primary" id="tYes">Descargar igual</button></div>', function () {
      $('tNo').onclick = closeModal; $('tYes').onclick = function () { closeModal(); next(); };
    });
  }
  function exportTomaXlsx() {
    checkBeforeToma(function () {
      var rows = tomaRows();
      var aoa = [['SKU', 'Variante', 'Cantidad', 'Serie']].concat(rows.map(function (r) { return [r.sku, r.nombre, r.cantidad, '']; }));
      var ws = XLSX.utils.aoa_to_sheet(aoa);
      for (var i = 1; i <= rows.length; i++) { var c = ws['A' + (i + 1)]; c.t = 's'; c.z = '@'; } // SKU siempre como texto
      ws['!cols'] = [{ wch: 18 }, { wch: 70 }, { wch: 10 }, { wch: 10 }];
      var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
      XLSX.writeFile(wb, 'Toma_inventario_Bsale_' + stamp() + '.xlsx');
    });
  }
  function exportTomaHtml() {
    // Mismo formato que entrega Bsale (tabla HTML con extensión .xls y SKU como ="...").
    checkBeforeToma(function () {
      var rows = tomaRows();
      var html = '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">\n<html xmlns="http://www.w3.org/1999/xhtml" >\n  <head>\n    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />\n  </head>\n  <body>\n    <table>\n  <thead>\n    <tr>\n      <td>SKU</td>\n      <td>Variante</td>\n      <td>Cantidad</td>\n      <td>Serie</td>\n    </tr>\n  </thead>\n  <tbody>\n' +
        rows.map(function (r) { return '        <tr>\n          <td>="' + esc(r.sku) + '"</td>\n          <td>' + esc(r.nombre) + '</td>\n          <td>' + r.cantidad + '</td>\n        </tr>\n'; }).join('') +
        '  </tbody>\n</table>\n  </body>\n</html>\n';
      download('Toma_inventario_Bsale_' + stamp() + '.xls', html, 'application/vnd.ms-excel');
    });
  }

  // Lista de trabajo para dejar Bsale listo antes de cargar una lista de productos nueva.
  function exportPending() {
    var rows = pendingRows();
    if (!rows.length) { alertBox('Nada que descargar', 'Todo lo contado está en la toma de inventario.'); return; }
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet(rows, PEND_COLS), 'Activar o crear');
    XLSX.writeFile(wb, 'Activar_o_crear_en_Bsale_' + stamp() + '.xlsx');
  }

  function exportReview() {
    var rows = reviewRows(openAlerts(), pendingRows(), openCodes());
    if (!rows.length) { alertBox('Nada que descargar', 'No queda nada por resolver.'); return; }
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet(rows, REV_COLS), 'Por resolver');
    XLSX.writeFile(wb, 'Por_resolver_' + stamp() + '.xlsx');
  }
  function exportAlerts() {
    var rows = openAlerts();
    if (!rows.length) { alertBox('Nada que descargar', 'No se ven posibles problemas de conteo.'); return; }
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet(rows, ALERT_COLS), 'Revisar conteo');
    XLSX.writeFile(wb, 'Revisar_conteo_' + stamp() + '.xlsx');
  }

  // Lista para corregir los SKU en Bsale: código que tiene hoy y código que se leyó en el producto.
  function exportCodes() {
    var rows = codeRows();
    if (!$('codeAll').checked) rows = rows.filter(function (r) { return r._tipo === 'distinto'; });
    if (!rows.length) { alertBox('Nada que descargar', 'No hay productos contados con un código distinto al de Bsale.'); return; }
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet(rows, CODE_COLS), 'Códigos distintos');
    XLSX.writeFile(wb, 'Codigos_distintos_' + stamp() + '.xlsx');
  }

  function exportFinal() {
    if (!S.catalog) { alertBox('Faltan archivos', 'Carga los archivos de Bsale primero.'); return; }
    var rep = C.buildReport(S.catalog.items, V(), S.places, {});
    var wb = XLSX.utils.book_new();
    var L = rep.lugares;
    XLSX.utils.book_append_sheet(wb, sheet(rep.resumen, ['SKU', 'Código de barras', 'Producto', 'Variante', 'Stock Bsale', 'Por despachar', 'Contado', 'Diferencia', 'Estado'].concat(L)), 'Resumen por SKU');
    XLSX.utils.book_append_sheet(wb, sheet(rep.noContados.filter(function (r) { return r['Stock Bsale'] > 0; }), ['SKU', 'Código de barras', 'Producto', 'Variante', 'Stock Bsale', 'Por despachar']), 'No contados con stock');
    XLSX.utils.book_append_sheet(wb, sheet(rep.noEncontrados, ['Código leído', 'Cantidad', 'Registros', 'Notas'].concat(L)), 'No encontrados');
    XLSX.utils.book_append_sheet(wb, sheet(codeRows(), CODE_COLS), 'Códigos distintos');
    XLSX.utils.book_append_sheet(wb, sheet(pendingRows(), PEND_COLS), 'Activar o crear');
    XLSX.utils.book_append_sheet(wb, sheet(openAlerts(), ALERT_COLS), 'Revisar conteo');
    XLSX.utils.book_append_sheet(wb, sheet(doneRows(), DONE_COLS), 'Correcciones');
    XLSX.utils.book_append_sheet(wb, sheet(rep.registro, ['N°', 'Fecha y hora', 'Sector', 'Sector original', 'Tipo', 'Código leído', 'SKU', 'Producto', 'Variante', 'Cantidad', 'Cantidad contada', 'Corrección', 'Cajas', 'Sobres por caja', 'Operación', 'Coincidencia', 'Anula registro', 'Mueve registro', 'Equipo', 'Nota', 'ID']), 'Registro');
    var devices = {}; S.events.forEach(function (e) { devices[e.equipo || e.deviceId] = true; });
    var info = [
      { 'Dato': 'Generado', 'Valor': localStamp(new Date()) },
      { 'Dato': 'Plantilla toma de inventario', 'Valor': S.template ? S.template.fileName + ' (cargada ' + S.template.loadedAt + ')' : 'no cargada' },
      { 'Dato': 'Planilla de stock', 'Valor': S.stock ? S.stock.fileName + ' (cargada ' + S.stock.loadedAt + ')' : 'no cargada' },
      { 'Dato': 'Lista completa de productos', 'Valor': S.products ? S.products.fileName + ' (cargada ' + S.products.loadedAt + ')' : 'no cargada' },
      { 'Dato': 'Sucursal', 'Valor': S.stock && S.stock.meta.Sucursal || '' },
      { 'Dato': 'Filtro de la planilla de stock', 'Valor': S.stock && S.stock.meta.Filtros || '' },
      { 'Dato': 'Equipos en el registro', 'Valor': Object.keys(devices).join(', ') },
      { 'Dato': 'Versión app', 'Valor': VERSION }
    ];
    XLSX.utils.book_append_sheet(wb, sheet(info, ['Dato', 'Valor']), 'Info');
    XLSX.writeFile(wb, 'Informe_inventario_' + stamp() + '.xlsx');
  }

  // ---------- Archivos de Bsale ----------
  function rebuildCatalog() {
    S.learned = {};
    // La toma de inventario sale de la lista completa (activos con control de stock) o de la plantilla, lo que se haya cargado último.
    var useList = S.products && (!S.template || S.products.loadedAt >= S.template.loadedAt);
    S.base = useList ? { tipo: 'lista', rows: C.templateFromProducts(S.products.items) } : S.template ? { tipo: 'plantilla', rows: S.template.rows } : null;
    if (!S.base && !S.stock) { S.catalog = null; S.bySku = {}; S.index = C.buildIndex([]); totalsCache = null; return; }
    var m = C.mergeCatalog(S.base, S.stock, S.products);
    S.catalog = { items: m.items, warnings: (S.stock ? S.stock.warnings : []).concat(S.base && S.base.tipo === 'plantilla' ? S.template.warnings : [], S.products ? S.products.warnings : [], m.warnings), meta: S.stock ? S.stock.meta : {} };
    S.bySku = {}; S.catalog.items.forEach(function (it) { S.bySku[it.sku] = it; });
    S.index = C.buildIndex(S.catalog.items); totalsCache = null;
    learnCodes();
  }
  // Códigos leídos que no estaban en Bsale y que se asociaron a un producto buscándolo por nombre:
  // la próxima lectura del mismo código (en cualquier equipo que importe el conteo) lo reconoce directo.
  var LEARN = 'búsqueda por nombre (código no calzó)';
  function learnCodes() {
    if (!S.catalog) return;
    var bySku = S.bySku, v = voidedSet();
    C.applyChanges(S.events, S.ajustes).forEach(function (e) {
      var linked = e.match === LEARN || (e.corregido && e.corregido.sku && !e.original.sku), code = e.original ? e.original.codigo : e.codigo;
      if (e.type === 'conteo' && linked && code && e.sku && !v[e.id] && !e.excluido && bySku[e.sku] && !S.index.exact[code]) {
        S.index.exact[code] = [bySku[e.sku]]; S.learned[C.norm(code)] = true; totalsCache = null;
      }
    });
  }
  function readSheetRows(file) {
    return new Promise(function (res, rej) {
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var wb = XLSX.read(new Uint8Array(reader.result), { type: 'array' });
          res(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null, blankrows: false }));
        } catch (e) { rej(e); }
      };
      reader.onerror = function () { rej(reader.error); };
      reader.readAsArrayBuffer(file);
    });
  }
  // Reconoce solo si el archivo es la plantilla de toma de inventario o la planilla de stock.
  function loadBsaleFiles(files) {
    var list = Array.prototype.slice.call(files), msgs = [], changed = false;
    function next() {
      if (!list.length) {
        $('fileTemplate').value = ''; $('fileStock').value = ''; $('fileProducts').value = '';
        if (!changed) { if (msgs.length) alertBox('Archivos', msgs.join('<br>')); return; }
        Promise.all([kvSet('template', S.template || null), kvSet('stock', S.stock || null), kvSet('products', S.products || null)]).then(function () {
          rebuildCatalog(); renderCatalogInfo(); renderAll();
          var rec = C.activeEvents(V()).filter(function (e) { return e.sugerido; }).length;
          if (rec) msgs.push('<b>' + fmt(rec) + ' registros no encontrados</b> calzan por código con un producto. No se cambió nada: revísalos y confírmalos en Resumen → Por resolver.');
          alertBox('Archivos cargados', msgs.join('<br><br>'));
        }).catch(function (err) { alertBox('Error', 'No se pudo guardar: ' + esc(err.message)); });
        return;
      }
      var f = list.shift();
      readSheetRows(f).then(function (rows) {
        var head = rows.slice(0, 40).map(function (r) { return (r || []).map(function (c) { return C.cellText(c).toLowerCase(); }).join('|'); }).join('\n');
        var now = localStamp(new Date());
        if (C.isProductReport(rows)) {
          var pr = C.parseProductRows(rows);
          S.products = { items: pr.items, warnings: pr.warnings, fileName: f.name, loadedAt: now }; changed = true;
          msgs.push('<b>Lista completa de productos</b> (' + esc(f.name) + '): ' + fmt(pr.items.length) + ' SKU, ' + fmt(pr.items.filter(function (x) { return !x.activo; }).length) + ' inactivos. La toma de inventario queda con ' + fmt(C.templateFromProducts(pr.items).length) + ' productos activos con control de stock.');
        } else if (head.indexOf('código de barras') >= 0 || head.indexOf('codigo de barras') >= 0) {
          var p = C.parseBsaleRows(rows);
          S.stock = { meta: p.meta, items: p.items, warnings: p.warnings, fileName: f.name, loadedAt: now }; changed = true;
          var filt = (p.meta.Filtros || '').toLowerCase();
          msgs.push('<b>Planilla de stock</b> (' + esc(f.name) + '): ' + fmt(p.items.length) + ' SKU con código de barras y stock.' +
            (filt.indexOf('con stock') >= 0 ? '<br><b class="bad-t">Ojo:</b> se exportó con el filtro "Con stock". Los productos con stock 0 no traerán su código de barras (solo se encontrarán por SKU o por nombre). Mejor exportarla sin ese filtro.' : ''));
        } else {
          var t = C.parseTemplateRows(rows);
          S.template = { rows: t.rows, warnings: t.warnings, fileName: f.name, loadedAt: now }; changed = true;
          msgs.push('<b>Plantilla de toma de inventario</b> (' + esc(f.name) + '): ' + fmt(t.rows.length) + ' SKU.');
        }
        next();
      }).catch(function (err) { msgs.push(esc(f.name) + ': <span class="bad-t">' + esc(err.message) + '</span>'); next(); });
    }
    next();
  }
  function renderDevices() {
    var by = {}, v = voidedSet();
    V().forEach(function (e) {
      if (e.type !== 'conteo') return;
      var k = e.deviceId || '?';
      var d = by[k] = by[k] || { equipo: e.equipo || '(sin nombre)', n: 0, u: 0, first: e.local, last: e.local };
      if (!v[e.id] && !e.excluido) { d.n++; d.u += e.cantidad; }
      if (e.equipo) d.equipo = e.equipo;
      d.last = e.local;
    });
    var keys = Object.keys(by);
    $('deviceTable').innerHTML = keys.length ? '<div class="table-wrap"><table><thead><tr><th>Equipo</th><th>Registros</th><th>Unidades</th><th>Desde</th><th>Hasta</th></tr></thead><tbody>' +
      keys.map(function (k) { var d = by[k]; return '<tr><td>' + esc(d.equipo) + (k === S.deviceId ? ' <b>(este)</b>' : '') + '</td><td>' + fmt(d.n) + '</td><td>' + fmt(d.u) + '</td><td>' + esc(d.first) + '</td><td>' + esc(d.last) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' : '';
  }
  function renderCatalogInfo() {
    var parts = [];
    parts.push(S.products ? '✔ Lista completa de productos: <b>' + esc(S.products.fileName) + '</b> · ' + fmt(S.products.items.length) + ' SKU · cargada ' + esc(S.products.loadedAt)
      : '<span class="bad-t">✘ Falta la lista completa de productos</span>'); $('btnProductsClear').classList.toggle('hidden', !S.products);
    if (S.template) parts.push('Plantilla de toma de inventario: ' + esc(S.template.fileName) + ' · ' + fmt(S.template.rows.length) + ' SKU · cargada ' + esc(S.template.loadedAt) + (S.base.tipo === 'lista' ? ' (no se usa: la lista es más nueva)' : ''));
    if (S.base) parts.push('Archivo final: <b>' + fmt(S.base.rows.length) + ' productos</b>, según la ' + (S.base.tipo === 'lista' ? 'lista completa (activos con control de stock)' : 'plantilla de toma de inventario'));
    parts.push(S.stock ? '✔ Planilla de stock: <b>' + esc(S.stock.fileName) + '</b> · ' + fmt(S.stock.items.length) + ' SKU · ' + fmt(S.stock.items.reduce(function (a, it) { return a + it.stock; }, 0)) + ' unidades' +
      (S.stock.meta.Sucursal ? ' · ' + esc(S.stock.meta.Sucursal) : '') + (S.stock.meta.Filtros ? ' · Filtro: ' + esc(S.stock.meta.Filtros) : '') + ' · cargada ' + esc(S.stock.loadedAt)
      : 'Planilla de stock: no cargada (opcional).'); $('btnStockClear').classList.toggle('hidden', !S.stock);
    if (S.catalog) parts.push('Total para buscar: <b>' + fmt(S.catalog.items.length) + ' SKU</b>');
    $('catalogInfo').innerHTML = parts.join('<br>');
    var w = S.catalog ? S.catalog.warnings : [];
    if (w.length) {
      $('catalogWarnBox').classList.remove('hidden');
      $('catalogWarnSum').textContent = w.length + ' observaciones de los archivos';
      $('catalogWarn').innerHTML = w.slice(0, 300).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    } else $('catalogWarnBox').classList.add('hidden');
  }


  // ---------- Exportar / importar sectores ----------
  function exportPlaces() {
    if (!S.places.length) { alertBox('Sin sectores', 'Agrega sectores antes de exportarlos.'); return; }
    download('Sectores_inventario.json', JSON.stringify({ app: 'gd-inventario-sectores', version: VERSION, sectores: S.places }, null, 1));
  }
  function importPlaces(file) {
    var r = new FileReader();
    r.onload = function () {
      try {
        var d = JSON.parse(r.result);
        var list = d.app === 'gd-inventario-sectores' ? d.sectores : (d.app === 'gd-inventario' ? d.places : null);
        if (!Array.isArray(list)) throw new Error('El archivo no es una lista de sectores de esta app.');
        var added = [];
        list.forEach(function (p) {
          p = String(p || '').trim();
          if (p && !S.places.some(function (x) { return x.toLowerCase() === p.toLowerCase(); })) { S.places.push(p); added.push(p); }
        });
        if (!S.place && S.places.length) S.place = S.places[0];
        savePlaces().then(function () {
          renderPlaces();
          alertBox('Sectores importados', added.length ? 'Se agregaron: ' + added.map(esc).join(', ') + '.' : 'Todos los sectores ya estaban en la lista.');
        });
      } catch (e) { alertBox('No se pudo importar', esc(e.message)); }
    };
    r.readAsText(file);
  }

  // ---------- Respaldo / unir equipos ----------
  function download(name, text, type) {
    var blob = new Blob([text], { type: type || 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function backup() {
    var now = new Date();
    var data = { app: 'gd-inventario', version: VERSION, exportedAt: now.toISOString(), deviceId: S.deviceId, equipo: S.settings.device, places: S.places, cajas: S.boxes, ajustes: S.ajustes, resueltos: S.resueltos, events: S.events };
    var name = (S.settings.device || 'equipo').replace(/[^\w-]+/g, '_');
    download('Conteo_' + name + '_' + localStamp(now).replace(/[-: ]/g, '').slice(0, 12) + '.json', JSON.stringify(data));
    kvSet('lastBackup', now.toISOString());
  }
  function mergeFiles(files) {
    var list = Array.prototype.slice.call(files), added = 0, msgs = [];
    var next = function () {
      if (!list.length) {
        $('mergeInfo').innerHTML = msgs.join('<br>'); renderDevices();
        rebuildCatalog(); renderAll();
        alertBox('Conteos importados', msgs.join('<br>') + '<br><br>Registros nuevos en total: <b>' + added + '</b>.');
        $('fileMerge').value = '';
        return;
      }
      var f = list.shift(), r = new FileReader();
      r.onload = function () {
        try {
          var d = JSON.parse(r.result);
          if (d.app !== 'gd-inventario' || !Array.isArray(d.events)) throw new Error('no es un respaldo de esta app');
          var before = S.events.length, have = {};
          S.events.forEach(function (e) { have[e.id] = true; });
          var valid = d.events.filter(function (e) { return e && e.id && e.ts && (e.type === 'conteo' || e.type === 'anulacion' || e.type === 'traslado'); });
          var merged = C.mergeEvents(S.events, valid);
          var fresh = merged.filter(function (e) { return !have[e.id]; });
          putEvents(fresh).then(function () {
            S.events = merged; totalsCache = null; added += S.events.length - before; learnCodes();
            (d.places || []).forEach(function (p) { if (S.places.indexOf(p) < 0) S.places.push(p); });
            return savePlaces();
          }).then(function () { return d.cajas ? mergeInBoxes(d.cajas) : null; }).then(function () {
            if (!d.ajustes && !d.resueltos) return null;
            var a = C.mergeLatest(S.ajustes, d.ajustes), b = C.mergeLatest(S.resueltos, d.resueltos);
            return Promise.all([kvSet('ajustes', a), kvSet('resueltos', b)]).then(function () { S.ajustes = a; S.resueltos = b; totalsCache = null; });
          }).then(allEvents).then(function (saved) {
            // Comprobación: cada registro del archivo tiene que haber quedado guardado, sin cambios de cantidad ni SKU.
            var byId = {}; saved.forEach(function (e) { byId[e.id] = e; });
            var wrong = valid.filter(function (e) { var x = byId[e.id]; return !x || x.cantidad !== e.cantidad || x.sku !== e.sku || x.codigo !== e.codigo; }).length;
            var omitted = d.events.length - valid.length;
            msgs.push('<b>' + esc(d.equipo || f.name) + '</b>: ' + d.events.length + ' registros en el archivo, ' + fresh.length + ' nuevos, ' + (valid.length - fresh.length) + ' ya estaban.' +
              (wrong || omitted ? ' <b class="bad-t">Atención: ' + (wrong + omitted) + ' no se importaron bien. No sigas y guarda el archivo original.</b>' : ' Verificados.'));
            next();
          })
            .catch(function (err) { msgs.push(esc(f.name) + ': error ' + esc(err.message)); next(); });
        } catch (err) { msgs.push(esc(f.name) + ': ' + esc(err.message) + '.'); next(); }
      };
      r.readAsText(f);
    };
    next();
  }

  // ---------- Cámara ----------
  var camRunning = false, camStream, camTimer, lastCam = '', lastCamCount = 0, camHold = '', camHoldAt = 0;
  // Lector por cámara: usa el detector del navegador (Chrome Android) o ZXing (iPhone y otros).
  function makeDetector() {
    if ('BarcodeDetector' in window) {
      var d;
      try { d = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'qr_code'] }); }
      catch (e) { d = new window.BarcodeDetector(); }
      return function (v) { return d.detect(v).then(function (c) { return c && c.length ? c[0].rawValue : null; }); };
    }
    if (window.ZXing) {
      var Z = window.ZXing, hints = new Map();
      hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E,
        Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.CODE_93, Z.BarcodeFormat.ITF, Z.BarcodeFormat.QR_CODE]);
      hints.set(Z.DecodeHintType.TRY_HARDER, true);
      var reader = new Z.MultiFormatReader(); reader.setHints(hints);
      var canvas = document.createElement('canvas'), ctx2 = canvas.getContext('2d', { willReadFrequently: true });
      return function (v) {
        return new Promise(function (res) {
          var w = v.videoWidth, h = v.videoHeight; if (!w || !h) return res(null);
          var sc = Math.min(1, 960 / w); canvas.width = Math.round(w * sc); canvas.height = Math.round(h * sc);
          ctx2.drawImage(v, 0, 0, canvas.width, canvas.height);
          try {
            var src = new Z.HTMLCanvasElementLuminanceSource(canvas);
            var r = reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(src)));
            res(r ? r.getText() : null);
          } catch (e) { res(null); }
        });
      };
    }
    return null;
  }
  function startCamera() {
    var detect = makeDetector();
    if (!detect || !navigator.mediaDevices) {
      alertBox('Cámara no disponible', 'Este navegador no permite leer códigos con la cámara. Usa el lector de códigos o escribe el código.');
      return;
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }).then(function (stream) {
      camStream = stream; camRunning = true; lastCam = ''; lastCamCount = 0; camHold = '';
      var v = $('camVideo'); v.srcObject = stream; v.setAttribute('playsinline', ''); v.play();
      $('camBox').classList.remove('hidden');
      $('camMsg').textContent = 'Apunta al código de barras';
      var tick = function () {
        if (!camRunning) return;
        if (modalOpen) camHoldAt = Date.now();
        if (modalOpen || v.readyState < 2) { camTimer = setTimeout(tick, 250); return; }
        detect(v).then(function (val) {
          // El mismo código no se cuenta de nuevo mientras siga frente a la cámara.
          if (val && val === camHold && Date.now() - camHoldAt < 1200) {
            camHoldAt = Date.now(); $('camMsg').textContent = 'Ya leído. Aleja la cámara para leerlo otra vez';
          } else if (val) {
            if (val === lastCam) lastCamCount++; else { lastCam = val; lastCamCount = 1; }
            $('camMsg').textContent = 'Leyendo ' + val + '…';
            if (lastCamCount >= 2) { // dos lecturas iguales seguidas para evitar errores
              lastCam = ''; lastCamCount = 0;
              camHold = val; camHoldAt = Date.now();
              handleCode(val, 'camara');
              camTimer = setTimeout(tick, 400); return;
            }
          }
          camTimer = setTimeout(tick, 150);
        }).catch(function () { camTimer = setTimeout(tick, 300); });
      };
      tick();
    }).catch(function (err) { alertBox('No se pudo abrir la cámara', esc(err.message)); });
  }
  function stopCamera() {
    camRunning = false; clearTimeout(camTimer);
    if (camStream) camStream.getTracks().forEach(function (t) { t.stop(); });
    camStream = null; $('camBox').classList.add('hidden'); focusScan();
  }

  // ---------- Pestañas ----------
  var currentTab = 'scan';
  function renderTab(t) {
    if (t === 'log') renderLog();
    else if (t === 'summary') renderSummary();
    else if (t === 'setup') { renderCatalogInfo(); renderPlaces(); renderBoxes(); renderDevices(); }
    else renderRecent();
  }
  function showTab(t) {
    currentTab = t;
    document.querySelectorAll('.tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === t); });
    document.querySelectorAll('.tab').forEach(function (s) { s.classList.toggle('active', s.id === 'tab-' + t); });
    if (t !== 'scan' && camRunning) stopCamera();
    renderTab(t); focusScan();
  }
  function renderAll() { renderPlaces(); renderRecent(); renderCatalogInfo(); updateStatus(); renderTab(currentTab); }

  // ---------- Eventos de la interfaz ----------
  function bind() {
    document.querySelectorAll('.tabs button').forEach(function (b) { b.onclick = function () { showTab(b.dataset.tab); }; });
    $('scanForm').onsubmit = function (e) { e.preventDefault(); var v = $('scanInput').value; $('scanInput').value = ''; hideLive(); handleCode(v, 'teclado'); };
    $('scanInput').oninput = function () { clearTimeout(liveTimer); var v = this.value; liveTimer = setTimeout(function () { renderLive(v); }, 180); };
    $('liveResults').onclick = function (e) {
      var b = e.target.closest('.opt'); if (!b) return;
      var it = liveItems[+b.dataset.i]; var q = $('scanInput').value;
      $('scanInput').value = ''; hideLive();
      if (!S.place) { beep('error'); alertBox('Falta el sector', 'Elige arriba en qué sector estás.'); return; }
      askQty(it, it.codigo || '', 'búsqueda: ' + q.trim());
    };
    $('btnCamera').onclick = function () { camRunning ? stopCamera() : startCamera(); };
    $('btnCamClose').onclick = stopCamera;
    $('placeSel').onchange = function () { S.place = this.value; kvSet('place', S.place); updateStatus(); renderRecent(); flash(S.place ? 'Sector: ' + S.place : 'Sin sector', !!S.place); focusScan(); };
    $('placeForm').onsubmit = function (e) {
      e.preventDefault();
      var n = $('placeNew').value.trim();
      if (!n) return;
      if (S.places.some(function (p) { return p.toLowerCase() === n.toLowerCase(); })) { alertBox('Ya existe', 'Ese sector ya está en la lista.'); return; }
      S.places.push(n); if (!S.place) S.place = n;
      $('placeNew').value = '';
      savePlaces().then(renderPlaces);
    };
    $('placeList').onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.del != null) {
        var p = S.places[+b.dataset.del];
        var n = C.activeEvents(V()).filter(function (x) { return x.lugar === p; }).length;
        openModal('<h2>¿Quitar "' + esc(p) + '"?</h2><p>' + (n ? 'Tiene ' + n + ' registros, que se conservan con ese nombre de lugar. Solo deja de aparecer en la lista.' : 'No tiene registros.') + '</p>' +
          '<div class="actions"><button class="ghost" id="dNo">Cancelar</button><button class="danger" id="dYes">Quitar</button></div>', function () {
            $('dNo').onclick = closeModal;
            $('dYes').onclick = function () { S.places.splice(+b.dataset.del, 1); if (S.place === p) S.place = ''; savePlaces().then(function () { closeModal(); renderPlaces(); }); };
          });
      } else if (b.dataset.ren != null) {
        var i = +b.dataset.ren, old = S.places[i];
        var used = S.events.some(function (x) { return x.lugar === old; });
        openModal('<h2>Renombrar sector</h2>' + (used ? '<p class="muted">Los registros ya hechos mantienen el nombre anterior ("' + esc(old) + '"), para no alterar el historial.</p>' : '') +
          '<input id="rnIn" value="' + esc(old) + '"><div class="actions"><button class="ghost" id="rnNo">Cancelar</button><button class="primary" id="rnYes">Guardar</button></div>', function () {
            $('rnIn').focus();
            $('rnNo').onclick = closeModal;
            $('rnYes').onclick = function () {
              var nn = $('rnIn').value.trim(); if (!nn) return;
              S.places[i] = nn; if (S.place === old) S.place = nn;
              savePlaces().then(function () { closeModal(); renderPlaces(); });
            };
          });
      }
    };
    document.body.addEventListener('click', function (e) {
      var c = e.target.closest('[data-confirm]'); if (c) { askAssign(c.dataset.confirm, S.bySku[c.dataset.sku], '¿Confirmar?'); return; }
      var rv = e.target.closest('[data-review]'); if (rv) { openReview(sumRows[+rv.dataset.review]); return; }
      var cd = e.target.closest('[data-code]'); if (cd) { openCode(sumRows[+cd.dataset.code]); return; }
      var ud = e.target.closest('[data-undo]'); if (ud) { undoDone(sumRows[+ud.dataset.undo]); return; }
      var fx = e.target.closest('[data-fix]'); if (fx) { openFix(fx.dataset.fix); return; }
      var a = e.target.closest('[data-assign]'); if (a) { assignNotFound(a.dataset.assign); return; }
      var m = e.target.closest('[data-move]'); if (m) { moveEvent(V().filter(function (x) { return x.id === m.dataset.move; })[0]); return; }
      var b = e.target.closest('[data-void]'); if (!b) return;
      var ev = V().filter(function (x) { return x.id === b.dataset.void; })[0];
      voidEvent(ev);
    });
    $('logPlace').onchange = renderLog; $('logFilter').oninput = renderLog;
    $('codeAll').onchange = renderSummary; $('btnCodes').onclick = exportCodes;
    $('sumMode').onchange = renderSummary; $('sumFilter').oninput = renderSummary;
    $('btnExport').onclick = exportFinal;
    $('fileTemplate').onchange = function () { if (this.files.length) loadBsaleFiles(this.files); };
    $('fileStock').onchange = function () { if (this.files.length) loadBsaleFiles(this.files); };
    $('fileProducts').onchange = function () { if (this.files.length) { flash('Leyendo la lista de productos…', true); loadBsaleFiles(this.files); } };
    $('btnProductsClear').onclick = function () { S.products = null; kvSet('products', null).then(function () { rebuildCatalog(); renderAll(); }); };
    $('btnPending').onclick = exportPending; $('btnConfirmAll').onclick = confirmAll; $('btnAlerts').onclick = exportAlerts; $('btnReview').onclick = exportReview; $('btnConfirmAll2').onclick = confirmAll; $('btnReset').onclick = resetReview;
    $('btnStockClear').onclick = function () { S.stock = null; kvSet('stock', null).then(function () { rebuildCatalog(); renderCatalogInfo(); updateStatus(); }); };
    $('btnPlacesExport').onclick = exportPlaces;
    $('filePlaces').onchange = function () { if (this.files[0]) importPlaces(this.files[0]); this.value = ''; };
    $('btnBoxesExport').onclick = exportBoxes;
    $('fileBoxes').onchange = function () { if (this.files[0]) importBoxes(this.files[0]); this.value = ''; };
    $('boxList').onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var k = b.dataset.boxedit || b.dataset.boxdel, box = S.boxes[k];
      if (b.dataset.boxedit) { askPerBox(k, box, function () { flash('Caja actualizada', true); }); return; }
      openModal('<h2>¿Quitar esta caja?</h2><p>' + esc(box.producto) + ', caja ' + esc(k) + '.</p><p class="muted">Los registros ya hechos no cambian.</p><div class="actions"><button class="ghost" id="bdNo">Cancelar</button><button class="danger" id="bdYes">Quitar</button></div>', function () {
        $('bdNo').onclick = closeModal;
        $('bdYes').onclick = function () {
          saveBox(k, { sku: box.sku, producto: box.producto, variante: box.variante, porCaja: box.porCaja, borrada: true }).then(closeModal)
            .catch(function (err) { alertBox('No se pudo quitar', esc(err.message)); });
        };
      });
    };
    $('btnTomaXlsx').onclick = exportTomaXlsx; $('btnTomaXls').onclick = exportTomaHtml;
    $('btnBackup').onclick = backup;
    $('fileMerge').onchange = function () { if (this.files.length) mergeFiles(this.files); };
    $('btnWipe').onclick = function () {
      openModal('<h2 class="bad-t">Borrar todo el registro</h2><p>Se borrarán los ' + S.events.length + ' registros de este equipo. Antes se descargará un respaldo automáticamente.</p><p>Escribe <b>BORRAR</b> para confirmar.</p>' +
        '<input id="wIn" autocomplete="off"><div class="actions"><button class="ghost" id="wNo">Cancelar</button><button class="danger" id="wYes">Borrar</button></div>', function () {
          $('wIn').focus(); $('wNo').onclick = closeModal;
          $('wYes').onclick = function () {
            if ($('wIn').value.trim().toUpperCase() !== 'BORRAR') return;
            backup();
            Promise.all([clearEvents(), kvSet('ajustes', {}), kvSet('resueltos', {})]).then(function () { S.events = []; S.ajustes = {}; S.resueltos = {}; totalsCache = null; closeModal(); renderAll(); flash('Registro borrado', false); });
          };
        });
    };
    ['cfgDevice', 'cfgSound', 'cfgFast', 'cfgBigQty', 'cfgShowBsale'].forEach(function (id) {
      $(id).onchange = function () {
        S.settings.device = $('cfgDevice').value.trim();
        S.settings.sound = $('cfgSound').checked; S.settings.fast = $('cfgFast').checked; S.settings.showBsale = $('cfgShowBsale').checked;
        S.settings.bigQty = Math.max(1, parseInt($('cfgBigQty').value, 10) || 30);
        kvSet('settings', S.settings); updateStatus(); focusScan();
      };
    });
    // Con lector físico: si no hay nada enfocado, las teclas van al campo de escaneo.
    document.addEventListener('keydown', function (e) {
      if (modalOpen || currentTab !== 'scan') return;
      var a = document.activeElement;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA')) return;
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) $('scanInput').focus();
    });
    window.addEventListener('beforeunload', function () { if (camRunning) stopCamera(); });
  }

  // ---------- Inicio ----------
  function init() {
    $('versionInfo').textContent = 'Versión ' + VERSION + ' · Los datos se guardan solo en este equipo.';
    openDB().then(function (d) {
      db = d;
      return Promise.all([kvGet('template'), kvGet('places'), kvGet('place'), kvGet('settings'), kvGet('deviceId'), allEvents(), kvGet('stock'), kvGet('boxes'), kvGet('products'), kvGet('ajustes'), kvGet('resueltos')]);
    }).then(function (r) {
      S.template = r[0] || null; S.stock = r[6] || null; S.boxes = r[7] || {}; S.products = r[8] || null; S.ajustes = r[9] || {}; S.resueltos = r[10] || {}; rebuildCatalog();
      S.places = r[1] || []; S.place = r[2] || '';
      if (S.place && S.places.indexOf(S.place) < 0) S.place = '';
      if (r[3]) Object.keys(r[3]).forEach(function (k) { S.settings[k] = r[3][k]; });
      S.deviceId = r[4] || uid(); if (!r[4]) kvSet('deviceId', S.deviceId);
      S.events = r[5]; sortEvents(); learnCodes();
      $('cfgDevice').value = S.settings.device;
      $('cfgSound').checked = S.settings.sound; $('cfgFast').checked = S.settings.fast; $('cfgShowBsale').checked = !!S.settings.showBsale; $('cfgBigQty').value = S.settings.bigQty;
      bind(); renderAll(); focusScan();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    }).catch(function (err) {
      document.body.innerHTML = '<p style="padding:20px">No se pudo abrir el almacenamiento del navegador: ' + esc(err.message) + '. No uses modo incógnito.</p>';
    });
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      var hadVersion = !!navigator.serviceWorker.controller; // en la primera visita no hay nada que avisar
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (hadVersion) $('versionInfo').textContent = 'Hay una versión nueva lista. Cierra la app y ábrela otra vez para usarla (los registros se conservan).';
        hadVersion = true;
      });
      navigator.serviceWorker.register('sw.js').then(function (r) { return r.update(); }).catch(function () {});
    }
  }
  init();
})();
