/* Lógica pura de la app de conteo (sin DOM). Se usa en el navegador y en las pruebas con Node. */
(function (root) {
  'use strict';

  // Normaliza un código leído o escrito: sin espacios, mayúsculas.
  function norm(code) {
    return String(code == null ? '' : code).replace(/\s+/g, '').toUpperCase();
  }

  // SKU tal como está escrito en Bsale. Algunos tienen un espacio al medio o minúsculas: se busca y se cuenta con
  // el código normalizado, pero todo archivo que vuelve a Bsale debe llevar el original.
  function skuOut(it) { return it.skuBsale || it.sku; }

  // Código base: quita un sufijo "-algo" final (p.ej. 5907699491810-7 -> 5907699491810).
  function base(code) {
    var c = norm(code);
    var i = c.indexOf('-');
    return i > 0 ? c.slice(0, i) : c;
  }

  // Convierte el valor de una celda en texto sin decimales ni notación científica.
  function cellText(v) {
    if (v == null) return '';
    if (typeof v === 'number') {
      if (Number.isInteger(v)) return v.toLocaleString('fullwide', { useGrouping: false });
      return String(v);
    }
    return String(v).trim();
  }

  function num(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return v;
    var n = Number(String(v).replace(/\./g, '').replace(',', '.'));
    return isNaN(n) ? 0 : n;
  }

  var COLS = {
    tipo: ['tipo de producto'],
    producto: ['producto'],
    variante: ['variante'],
    barcode: ['código de barras', 'codigo de barras'],
    sku: ['sku'],
    stock: ['stock'],
    porDespachar: ['cantidad por despachar'],
    disponible: ['cantidad disponible'],
    marca: ['marca']
  };

  /* Lee las filas (arreglo de arreglos) de la planilla "Stock actual" de Bsale.
     Devuelve { meta, items, warnings }. Lanza error si no encuentra la cabecera. */
  function parseBsaleRows(rows) {
    var meta = {}, headerIdx = -1, map = {};
    for (var r = 0; r < rows.length && r < 40; r++) {
      var row = rows[r] || [];
      var cells = row.map(function (c) { return cellText(c).toLowerCase(); });
      if (cells.indexOf('sku') >= 0 && (cells.indexOf('código de barras') >= 0 || cells.indexOf('codigo de barras') >= 0)) {
        headerIdx = r;
        Object.keys(COLS).forEach(function (k) {
          for (var j = 0; j < cells.length; j++) {
            if (COLS[k].indexOf(cells[j]) >= 0) { map[k] = j; break; }
          }
        });
        break;
      }
      if (cells[0] && cells[1]) meta[cellText(row[0])] = cellText(row[1]);
    }
    if (headerIdx < 0) throw new Error('No encontré la fila de títulos (debe tener las columnas "SKU" y "Código de barras").');
    if (map.producto == null || map.stock == null) throw new Error('Faltan las columnas "Producto" o "Stock" en la planilla.');

    var items = [], warnings = [], seenSku = {}, byBarcode = {};
    for (var i = headerIdx + 1; i < rows.length; i++) {
      var x = rows[i] || [];
      var sku = norm(cellText(x[map.sku]));
      var bc = map.barcode != null ? norm(cellText(x[map.barcode])) : '';
      var prod = cellText(x[map.producto]);
      if (!sku && !bc && !prod) continue;
      if (!sku) { warnings.push('Fila ' + (i + 1) + ': producto sin SKU ("' + prod + '"), se omitió.'); continue; }
      if (seenSku[sku]) { warnings.push('SKU repetido ' + sku + ' (fila ' + (i + 1) + '), se usa la primera aparición.'); continue; }
      seenSku[sku] = true;
      var it = {
        sku: sku,
        barcode: bc,
        producto: prod,
        variante: map.variante != null ? cellText(x[map.variante]) : '',
        tipo: map.tipo != null ? cellText(x[map.tipo]) : '',
        marca: map.marca != null ? cellText(x[map.marca]) : '',
        stock: num(x[map.stock]),
        porDespachar: map.porDespachar != null ? num(x[map.porDespachar]) : 0
      };
      if (bc && bc !== sku && base(bc) === base(sku) && bc !== base(bc)) {
        warnings.push('Código de barras y SKU distintos en "' + it.producto + ' ' + it.variante + '": código ' + bc + ', SKU ' + sku + '.');
      }
      if (bc) {
        if (byBarcode[bc]) warnings.push('Código de barras ' + bc + ' repetido en SKU ' + byBarcode[bc] + ' y ' + sku + '.');
        else byBarcode[bc] = sku;
      }
      items.push(it);
    }
    return { meta: meta, items: items, warnings: warnings };
  }

  /* Lee el informe completo de productos de Bsale (activos e inactivos). Hay títulos repetidos: se usa el
     primero, salvo "Marca", donde la primera columna es un atributo de las cartas y la última es la marca. */
  function isProductReport(rows) {
    var h = (rows[0] || []).map(function (c) { return cellText(c).toLowerCase(); });
    return h.indexOf('nombre del producto') >= 0 && h.indexOf('estado variante') >= 0 && h.indexOf('sku') >= 0;
  }
  function parseProductRows(rows) {
    if (!isProductReport(rows)) throw new Error('No encontré las columnas "Nombre del Producto", "SKU" y "Estado Variante". ¿Es el informe de productos de Bsale?');
    var h = rows[0].map(function (c) { return cellText(c).toLowerCase(); });
    var col = { producto: h.indexOf('nombre del producto'), variante: h.indexOf('variante'), clase: h.indexOf('clasificación'), tipo: h.indexOf('tipo de producto'), marca: h.lastIndexOf('marca'),
      control: h.indexOf('¿controlarás el stock del producto?'), estado: h.indexOf('estado'), estadoVar: h.indexOf('estado variante'), barcode: h.indexOf('código de barras'), sku: h.indexOf('sku') };
    function get(x, k) { return col[k] < 0 ? '' : cellText(x[col[k]]); }
    var bySku = {}, items = [], warnings = [];
    for (var i = 1; i < rows.length; i++) {
      var x = rows[i] || [], raw = unquote(get(x, 'sku')).trim(), sku = norm(raw);
      if (!sku) { if (get(x, 'producto')) warnings.push('Producto sin SKU en la lista de productos: "' + get(x, 'producto') + '".'); continue; }
      var it = { sku: sku, skuBsale: raw, barcode: norm(unquote(get(x, 'barcode'))) || sku, producto: get(x, 'producto'), variante: get(x, 'variante'), tipo: get(x, 'tipo'), marca: get(x, 'marca'),
        activo: get(x, 'estado').toLowerCase() !== 'inactivo' && get(x, 'estadoVar').toLowerCase() !== 'inactivo',
        control: get(x, 'control').toLowerCase() !== 'no', pack: /^pack/i.test(get(x, 'clase')) };
      var prev = bySku[sku];
      if (prev) {
        warnings.push('SKU repetido en la lista de productos: ' + sku + ' ("' + prev.producto + '" y "' + it.producto + '").');
        if (it.activo && !prev.activo) { items[items.indexOf(prev)] = it; bySku[sku] = it; } // manda el activo
        continue;
      }
      bySku[sku] = it; items.push(it);
    }
    if (!items.length) throw new Error('La lista no tiene productos.');
    return { items: items, warnings: warnings };
  }

  /* Índice de búsqueda sobre el catálogo. */
  function buildIndex(items) {
    var exact = {}, byBase = {};
    function add(map, k, it) { if (!k) return; (map[k] = map[k] || []); if (map[k].indexOf(it) < 0) map[k].push(it); }
    items.forEach(function (it) {
      add(exact, it.sku, it); add(exact, it.barcode, it);
      add(byBase, base(it.sku), it); add(byBase, base(it.barcode), it);
    });
    return { items: items, exact: exact, byBase: byBase };
  }

  function uniq(list) { var out = []; list.forEach(function (x) { if (out.indexOf(x) < 0) out.push(x); }); return out; }

  /* Producto único que corresponde a un código exacto, o null si no hay o si puede ser más de una versión. */
  function exactItem(index, s) {
    var exact = index.exact[s] || [];
    if (exact.length !== 1) return null;
    if (base(s) !== s) return exact[0];
    return (index.byBase[s] || []).every(function (it) { return it === exact[0]; }) ? exact[0] : null;
  }

  /* Vista de los registros con sugerencias. A los que quedaron sin producto (o cuyo SKU ya no existe en Bsale)
     les agrega "sugerido" si su código leído calza exacto con un solo producto. No cambia SKU, nombre ni cantidad:
     la app solo lo marca, y una persona lo confirma o lo asigna a otro producto. */
  function resolveEvents(events, index, learned) {
    var has = {};
    index.items.forEach(function (it) { has[it.sku] = true; });
    return events.map(function (e) {
      if (e.type !== 'conteo' || !e.codigo || (e.sku && has[e.sku]) || /^caja sellada/.test(e.match || '')) return e;
      var code = norm(e.codigo), it = learned && learned[code] ? null : exactItem(index, code);
      if (!it) return e;
      return Object.assign({}, e, { sugerido: it });
    });
  }

  /* Busca un código leído.
     kind: 'exact'    -> un solo producto, preguntar cantidad
           'choose'   -> varias opciones (variantes del mismo código o coincidencias parciales)
           'notfound' -> nada */
  function lookup(index, scanned) {
    var s = norm(scanned);
    if (!s) return { kind: 'notfound', code: s, options: [] };
    var exact = index.exact[s] || [];
    var fam = uniq([].concat(index.byBase[s] || [], index.byBase[base(s)] || []));
    if (exact.length === 1) {
      // Si el código exacto también es la base de otras variantes, se ofrecen todas.
      var others = fam.filter(function (it) { return it !== exact[0]; });
      if (others.length === 0 || base(s) !== s) return { kind: 'exact', code: s, item: exact[0], options: [exact[0]] };
      return { kind: 'choose', reason: 'variantes', code: s, options: uniq([exact[0]].concat(others)) };
    }
    if (exact.length > 1) return { kind: 'choose', reason: 'repetido', code: s, options: exact };
    if (fam.length) return { kind: fam.length === 1 ? 'choose' : 'choose', reason: 'variantes', code: s, options: fam };
    // Coincidencia parcial: el SKU/código contiene lo leído o lo leído contiene el SKU/código.
    if (s.length >= 4) {
      var part = index.items.filter(function (it) {
        return (it.sku.indexOf(s) >= 0) || (it.barcode && it.barcode.indexOf(s) >= 0) ||
          (it.sku.length >= 6 && s.indexOf(it.sku) >= 0) || (it.barcode.length >= 6 && s.indexOf(it.barcode) >= 0);
      });
      if (part.length) return { kind: 'choose', reason: 'parcial', code: s, options: part.slice(0, 50) };
    }
    return { kind: 'notfound', code: s, options: [] };
  }

  function fold(t) {
    return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  /* Búsqueda por nombre: todas las palabras deben aparecer en producto + variante + sku. */
  function searchText(index, q, limit) {
    var words = fold(q).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    // El texto de cada producto se prepara una sola vez por catálogo.
    var hays = index.hays || (index.hays = index.items.map(function (it) {
      return fold(it.producto + ' ' + it.variante + ' ' + (it.nombreBsale || '') + ' ' + it.sku + ' ' + it.barcode + ' ' + (it.marca || ''));
    }));
    var out = index.items.filter(function (it, i) {
      var hay = hays[i];
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    });
    return out.slice(0, limit || 60);
  }


  /* Productos con un nombre parecido a lo que se anotó al contar, aunque el código no calce. Compara palabra por palabra
     (sin tildes, plurales ni orden, y con una letra de diferencia); las palabras poco comunes pesan más.
     Es solo una sugerencia: devuelve [{ it, puntaje }] del más parecido al menos parecido, con puntaje de 0 a 1. */
  var SKIP = {}, SAME = { chica: 'pequena', chico: 'pequena', pequeno: 'pequena', booster: 'sobre', lata: 'tin', caja: 'box', display: 'box', scatter: 'dispersion', dado: '', dados: '', bolsas: 'bolsa', deck: 'mazo', baraja: 'mazo' };
  'de del la las el los y e o a en con para por the of and to for pack unidades unidad caras cara juego codigo distinto'.split(' ').forEach(function (w) { SKIP[w] = true; });
  function nameWords(t) {
    var out = [];
    fold(t).replace(/[^a-z0-9%]+/g, ' ').split(' ').forEach(function (w) {
      if (!w || SKIP[w]) return;
      if (SAME[w] != null) w = SAME[w]; else if (w.length > 4 && /s$/.test(w)) w = w.slice(0, -1);
      if (SAME[w] != null) w = SAME[w];
      if (w && out.indexOf(w) < 0) out.push(w);
    });
    return out;
  }
  function near(a, b) { // iguales salvo una letra cambiada, de más o de menos
    if (Math.abs(a.length - b.length) > 1) return false;
    var i = 0, x = a.length, y = b.length;
    while (i < x && i < y && a[i] === b[i]) i++;
    while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
    return x - i <= 1 && y - i <= 1;
  }
  function similarItems(index, text, limit) {
    var N = index.names;
    if (!N) { // se prepara una sola vez por catálogo
      N = index.names = { at: {}, words: [], size: [], cache: {} };
      index.items.forEach(function (it, i) {
        var ws = nameWords(it.producto + ' ' + it.variante);
        ws.forEach(function (w) { if (!Object.prototype.hasOwnProperty.call(N.at, w)) { N.at[w] = []; N.words.push(w); } N.at[w].push(i); });
        N.size[i] = ws;
        nameWords((it.tipo || '') + ' ' + (it.marca || '')).forEach(function (w) { if (ws.indexOf(w) < 0) { if (!Object.prototype.hasOwnProperty.call(N.at, w)) { N.at[w] = []; N.words.push(w); } N.at[w].push(i); } });
      });
    }
    function weight(w) { return Math.log(1 + index.items.length / (Object.prototype.hasOwnProperty.call(N.at, w) ? N.at[w].length : 1)); }
    if (!Object.prototype.hasOwnProperty.call(N.cache, text)) {
      var q = nameWords(text), total = 0, score = {};
      for (var j = 0; j + 1 < q.length; j++) if (Object.prototype.hasOwnProperty.call(N.at, q[j] + q[j + 1])) q.splice(j, 2, q[j] + q[j + 1]); // "ultra prisma" = "ultraprisma"
      q.forEach(function (w) {
        var hits = {}, wt = weight(w);
        if (Object.prototype.hasOwnProperty.call(N.at, w)) N.at[w].forEach(function (i) { hits[i] = 1; });
        if (w.length >= 5 && !/\d/.test(w)) { if (!Object.keys(hits).length) wt = 0; N.words.forEach(function (x) { if (x.length >= 4 && !/\d/.test(x) && x !== w && near(w, x)) { if (!N.at[w]) wt = Math.max(wt, weight(x)); N.at[x].forEach(function (i) { hits[i] = hits[i] || 0.9; }); } }); wt = wt || weight(w) / 2; }
        else if (!Object.keys(hits).length) wt = wt / 2; // palabra que no está en ningún producto: pesa menos
        total += wt;
        Object.keys(hits).forEach(function (i) { score[i] = (score[i] || 0) + wt * hits[i]; });
      });
      N.cache[text] = Object.keys(score).filter(function (i) { return score[i] / total >= 0.5; }).map(function (i) {
        var size = N.size[i].reduce(function (n, w) { return n + weight(w); }, 0);
        return { it: index.items[i], puntaje: 0.7 * score[i] / total + 0.3 * Math.min(1, score[i] / size) };
      }).sort(function (a, b) { return b.puntaje - a.puntaje || (a.it.soloLista ? 1 : 0) - (b.it.soloLista ? 1 : 0); }).slice(0, 12);
    }
    return N.cache[text].slice(0, limit || 5);
  }


  // Quita el formato ="..." que usa Bsale para que Excel no cambie los códigos.
  function unquote(v) {
    var t = cellText(v);
    var m = /^="(.*)"$/.exec(t);
    return m ? m[1] : t;
  }

  /* Lee la plantilla de "Toma de inventario" de Bsale (columnas SKU, Variante, Cantidad, Serie). */
  function parseTemplateRows(rows) {
    var h = -1, map = {};
    for (var r = 0; r < rows.length && r < 20; r++) {
      var cells = (rows[r] || []).map(function (c) { return cellText(c).toLowerCase(); });
      if (cells.indexOf('sku') >= 0 && cells.indexOf('cantidad') >= 0) {
        h = r; map.sku = cells.indexOf('sku'); map.nombre = cells.indexOf('variante'); map.cantidad = cells.indexOf('cantidad'); map.serie = cells.indexOf('serie');
        break;
      }
    }
    if (h < 0) throw new Error('No encontré las columnas "SKU" y "Cantidad". ¿Es la plantilla de Toma de inventario de Bsale?');
    var out = [], seen = {}, warnings = [];
    for (var i = h + 1; i < rows.length; i++) {
      var x = rows[i] || [];
      var raw = unquote(x[map.sku]).trim(), sku = norm(raw);
      if (!sku) continue;
      if (seen[sku]) { warnings.push('SKU repetido en la plantilla: ' + sku); continue; }
      seen[sku] = true;
      out.push({ sku: sku, skuBsale: raw, nombre: map.nombre >= 0 ? cellText(x[map.nombre]) : '' });
    }
    if (!out.length) throw new Error('La plantilla no tiene productos.');
    return { rows: out, warnings: warnings };
  }

  /* Une la plantilla (lista completa de SKU) con la planilla de stock (códigos de barras y stock).
     Si no hay plantilla, usa solo la planilla de stock. La lista completa de productos agrega códigos de barras
     y, al final, los productos que no están en la plantilla (marcados soloLista). */
  function mergeCatalog(template, stock, products) {
    var bySku = {}, items = [], warnings = [], inList = {};
    (products ? products.items : []).forEach(function (p) { inList[p.sku] = p; });
    (stock ? stock.items : []).forEach(function (it) { bySku[it.sku] = it; });
    if (template) {
      template.rows.forEach(function (t, i) {
        var st = bySku[t.sku], li = inList[t.sku], d = st || li;
        items.push({
          sku: t.sku, skuBsale: t.skuBsale || (li ? li.skuBsale : t.sku), barcode: d ? d.barcode : t.sku,
          producto: d ? d.producto : t.nombre, variante: d ? d.variante : '',
          nombreBsale: t.nombre, marca: d ? d.marca : '', tipo: d ? d.tipo : '',
          stock: st ? st.stock : (stock ? 0 : null), porDespachar: st ? st.porDespachar : (stock ? 0 : null), enStock: !!st, orden: i
        });
        if (st) st._used = true;
      });
      (stock ? stock.items : []).forEach(function (st) {
        if (!st._used && !inList[st.sku]) {
          warnings.push('El SKU ' + st.sku + ' (' + st.producto + ') está en la planilla de stock pero no en los productos de la toma de inventario.');
          items.push(Object.assign({}, st, { nombreBsale: st.producto + (st.variante ? ' ' + st.variante : ''), enStock: true, orden: 1e9, fueraPlantilla: true, soloLista: true, activo: true, control: true }));
        }
        delete st._used;
      });
    } else if (stock) {
      stock.items.forEach(function (st, i) { items.push(Object.assign({}, st, { nombreBsale: st.producto + (st.variante ? ' ' + st.variante : ''), enStock: true, orden: i })); });
    }
    if (products) {
      var have = {}; items.forEach(function (it) { have[it.sku] = true; });
      products.items.forEach(function (p) {
        if (!have[p.sku]) items.push(Object.assign({}, p, { nombreBsale: p.producto + (p.variante ? ' ' + p.variante : ''), stock: null, porDespachar: null, orden: 2e9, fueraPlantilla: true, soloLista: true }));
      });
    }
    return { items: items, warnings: warnings };
  }

  /* Productos que Bsale incluye en la toma de inventario, sacados de la lista completa: activos y con control de stock.
     Tiene la misma forma que parseTemplateRows. */
  function templateFromProducts(items) {
    return items.filter(function (p) { return p.activo && p.control && !p.pack; }).map(function (p) {
      return { sku: p.sku, skuBsale: p.skuBsale, nombre: p.producto + (p.variante ? ' ' + p.variante : '') };
    });
  }

  // Situación en Bsale de un producto que está en la lista completa pero no en la plantilla.
  function listState(it) {
    if (it.pack || !it.control) return it.pack ? 'Pack o promoción, sin stock propio' : 'Sin control de stock';
    return it.activo ? 'Activo' : 'Inactivo';
  }

  /* Productos contados que no están en la plantilla cargada: qué hay que activar, crear o revisar en Bsale
     antes de descargar una plantilla nueva. "events" es la vista de resolveEvents. */
  function pendingInBsale(index, events, hasList) {
    var bySku = {}, groups = {}, order = ['CONFIRMAR', 'ELEGIR VERSIÓN', 'REVISAR', 'ACTIVAR', 'PODRÍA EXISTIR', 'BUSCAR O CREAR', 'LISTA NUEVA'];
    index.items.forEach(function (it) { bySku[it.sku] = it; });
    activeEvents(events).forEach(function (e) {
      var it = e.sku ? bySku[e.sku] : null;
      if (it && !it.soloLista) return;
      var k = e.sku ? 'sku:' + e.sku : 'nf:' + nfKey(e);
      var g = groups[k] = groups[k] || { it: it, e: e, unidades: 0, codigos: [], notas: [], sectores: [], equipos: [], ids: [] };
      function add(list, v) { if (v && list.indexOf(v) < 0) list.push(v); }
      g.unidades += e.cantidad; g.ids.push(e.id); add(g.codigos, e.codigo); add(g.sectores, e.lugar); add(g.equipos, e.equipo);
      if (!e.sku) add(g.notas, e.nota);
      if (!g.sug && e.sugerido) g.sug = e.sugerido;
    });
    function names(list) {
      return list.slice(0, 3).map(function (x) { return x.producto + (x.variante ? ' ' + x.variante : '') + ' (SKU ' + skuOut(x) + (x.soloLista ? ', ' + listState(x).toLowerCase() : '') + ')'; }).join(' | ') + (list.length > 3 ? ' | y otros' : '');
    }
    function byName(texts) { // junta los parecidos de todo lo que se anotó, del mejor al peor
      var best = {}, list = [];
      texts.forEach(function (t) { similarItems(index, t, 6).forEach(function (x) { if (!best[x.it.sku]) { best[x.it.sku] = x; list.push(x); } else if (x.puntaje > best[x.it.sku].puntaje) list[list.indexOf(best[x.it.sku])] = best[x.it.sku] = x; }); });
      list.sort(function (a, b) { return b.puntaje - a.puntaje; });
      var out = list.slice(0, 5).map(function (x) { return x.it; }); out.top = list.length ? list[0].puntaje : 0;
      return out;
    }
    return Object.keys(groups).map(function (k) {
      var g = groups[k], it = g.it, que, estado, sug = '', cand = [];
      if (!it && !g.sug && !g.e.sku && g.e.codigo) { var known = lookup(index, g.e.codigo); if (known.kind === 'exact') g.sug = known.item; }
      if (!it && g.sug) { // calza por código, falta que alguien lo confirme
        it = g.sug; estado = listState(it);
        que = !it.soloLista ? 'CONFIRMAR' : estado === 'Inactivo' ? 'ACTIVAR' : estado === 'Activo' ? 'LISTA NUEVA' : 'REVISAR';
        if (!it.soloLista) estado = 'Activo';
        sug = 'El código calza con este producto. Falta confirmarlo' + (g.e.sku ? ' (se registró con el SKU ' + g.e.sku + ', que ya no existe)' : '');
      } else
      if (it) {
        estado = listState(it);
        que = estado === 'Inactivo' ? 'ACTIVAR' : estado === 'Activo' ? 'LISTA NUEVA' : 'REVISAR';
        if (que === 'REVISAR') sug = 'La toma de inventario no incluye productos sin control de stock';
        if (que === 'LISTA NUEVA') sug = 'Ya está activo: carga una lista de productos nueva';
      } else if (g.e.sku) {
        que = 'REVISAR'; estado = hasList ? 'El SKU ya no existe' : 'No está en el archivo de Bsale';
        cand = byName([g.e.producto + ' ' + (g.e.variante || '')]);
        if (cand.length) sug = 'Podría ser: ' + names(cand);
      } else {
        var r = g.e.codigo ? lookup(index, g.e.codigo) : { kind: 'notfound', options: [] };
        var multi = r.kind === 'choose' && r.reason !== 'parcial' && r.options.length > 1;
        var alike = byName(g.notas);
        que = multi ? 'ELEGIR VERSIÓN' : alike.length && alike.top >= 0.6 ? 'PODRÍA EXISTIR' : 'BUSCAR O CREAR'; estado = multi ? 'El código tiene varias versiones' : 'El código no está en Bsale';
        // Primero los que se parecen por nombre; después los que comparten código.
        cand = multi ? alike.filter(function (x) { return r.options.indexOf(x) >= 0; }) : alike;
        cand = uniq(cand.concat(r.options)).slice(0, 8);
        if (cand.length) sug = (multi ? '' : 'Antes de crear, revisa si es: ') + names(cand);
      }
      return { 'Qué hacer': que, 'SKU en Bsale': it ? skuOut(it) : g.e.sku || '', 'Código leído': g.codigos.join(', '), 'Producto': it ? it.producto : g.e.sku ? g.e.producto : g.notas.join(' | '),
        'Variante': it ? it.variante : g.e.variante || '', 'Nota del conteo': it ? g.notas.join(' | ') : '', 'Unidades': g.unidades, 'Estado en Bsale': estado, 'Sugerencia': sug, 'Sectores': g.sectores.join(', '), 'Equipos': g.equipos.join(', '), _key: k, _ids: g.ids, _sug: g.sug ? g.sug.sku : '', _cand: cand.map(function (x) { return x.sku; }) };
    }).sort(function (a, b) { return order.indexOf(a['Qué hacer']) - order.indexOf(b['Qué hacer']) || (a.Producto < b.Producto ? -1 : a.Producto > b.Producto ? 1 : 0); });
  }

  // Un aviso está solucionado si alguien marcó uno del mismo tipo que incluía todos sus registros.
  // Si después aparece un registro nuevo en el grupo, el aviso se abre otra vez.
  function isSolved(row, solved) {
    return Object.keys(solved || {}).some(function (k) {
      var x = solved[k];
      return !x.deshecho && x.que === row['Qué revisar'] && row._ids.every(function (id) { return x.ids.indexOf(id) >= 0; });
    });
  }

  /* Posibles problemas de conteo. Solo avisa: no cambia ni excluye ningún registro. */
  function countAlerts(events) {
    var act = activeEvents(events), out = [], last = {}, chains = [], cross = {};
    function id(e) { return e.sku || nfKey(e); }
    function row(que, list) {
      var e = list[0], eq = [];
      list.forEach(function (x) { if (eq.indexOf(x.equipo) < 0) eq.push(x.equipo); });
      out.push({ 'Qué revisar': que, 'Producto': e.producto || 'NO ENCONTRADO: ' + e.nota, 'Variante': e.variante || '', 'SKU': id(e), 'Sector': e.lugar, 'Cantidades': list.map(function (x) { return x.cantidad; }).join(' + '),
        'Unidades': list.reduce(function (n, x) { return n + x.cantidad; }, 0), 'Equipos': eq.join(', '), 'Desde': e.local, 'Hasta': list[list.length - 1].local, _ids: list.map(function (x) { return x.id; }) });
    }
    act.slice().sort(function (x, y) { return x.ts < y.ts ? -1 : x.ts > y.ts ? 1 : 0; }).forEach(function (e) {
      if (e.cantidad >= 500) row('Cantidad muy alta', [e]);
      var p = last[e.deviceId], fast = /rápido/.test(e.match || ''), dt = p ? (Date.parse(e.ts) - Date.parse(p.e.ts)) / 1000 : 0;
      var rep = p && id(p.e) === id(e) && p.e.lugar === e.lugar && p.fast === fast && p.e.cantidad === e.cantidad && dt < (fast ? 2.2 : e.cantidad === 1 ? 5 : 60); // de a uno es normal repetir
      if (rep) { if (!p.chain) { p.chain = { fast: fast, list: [p.e] }; chains.push(p.chain); } p.chain.list.push(e); }
      last[e.deviceId] = { e: e, fast: fast, chain: rep ? p.chain : null };
      var k = id(e) + '|' + e.lugar, c = cross[k] = cross[k] || {};
      (c[e.deviceId] = c[e.deviceId] || []).push(e);
    });
    chains.forEach(function (c) { row(c.fast ? 'Lecturas rápidas muy seguidas' : 'Misma cantidad repetida en menos de 1 minuto', c.list); });
    Object.keys(cross).forEach(function (k) {
      var sums = Object.keys(cross[k]).map(function (d) { return cross[k][d].reduce(function (n, x) { return n + x.cantidad; }, 0); });
      if (sums.length > 1 && sums[0] > 1 && sums.every(function (n) { return n === sums[0]; })) row('Dos equipos contaron lo mismo en el mismo sector', [].concat.apply([], Object.keys(cross[k]).map(function (d) { return cross[k][d]; })));
    });
    return out;
  }

  /* Filas para el archivo de carga de Toma de inventario de Bsale. Solo lleva los productos de la toma (activos y con
     control de stock). Lo contado que queda fuera se informa aparte con pendingInBsale. */
  function buildToma(items, events, opts) {
    var t = totals(events), out = [];
    items.filter(function (it) { return !it.soloLista; }).sort(function (a, b) { return a.orden - b.orden; }).forEach(function (it) {
      var c = t.bySku[it.sku];
      if (!c && opts && opts.soloContados) return;
      out.push({ sku: skuOut(it), nombre: it.nombreBsale || (it.producto + (it.variante ? ' ' + it.variante : '')), cantidad: c ? c.total : 0, contado: !!c });
    });
    return out;
  }

  /* Sector actual de los registros movidos: { id del registro: sector }. Un traslado no toca el registro
     ni las cantidades; si hay varios para el mismo registro (también de otros equipos) manda el más reciente. */
  function movedPlaces(events) {
    var last = {}, out = {};
    events.forEach(function (e) {
      if (e.type !== 'traslado' || !e.mueve || !e.lugar) return;
      var p = last[e.mueve];
      if (!p || e.ts > p.ts || (e.ts === p.ts && e.id > p.id)) last[e.mueve] = e;
    });
    Object.keys(last).forEach(function (k) { out[k] = last[k].lugar; });
    return out;
  }

  /* Aplica las correcciones hechas al revisar, sin tocar los registros. "changes" es { id del registro: corrección };
     una corrección puede traer cantidad, sku (con su producto), lugar o excluir. Devuelve copias corregidas que
     conservan los valores contados en "original". Un traslado posterior a la corrección manda sobre su sector. */
  function applyChanges(events, changes) {
    if (!changes || !Object.keys(changes).length) return events;
    var lastMove = {};
    events.forEach(function (e) { if (e.type === 'traslado' && !(lastMove[e.mueve] > e.ts)) lastMove[e.mueve] = e.ts; });
    return events.map(function (e) {
      var c = e.type === 'conteo' ? changes[e.id] : null;
      if (!c || c.deshecho) return e;
      var o = Object.assign({}, e, { corregido: c, original: { cantidad: e.cantidad, sku: e.sku, codigo: e.codigo, producto: e.producto, variante: e.variante, nota: e.nota, lugar: e.lugar } });
      if (c.cantidad != null) { o.cantidad = c.cantidad; o.operacion = c.operacion || ''; delete o.cajas; delete o.sobresPorCaja; }
      if (c.codigo) o.codigo = c.codigo; // se usa el código de Bsale en vez del leído
      if (c.sku) { o.sku = c.sku; o.barcode = c.barcode; o.producto = c.producto; o.variante = c.variante; }
      if (c.lugar && !(lastMove[e.id] > c.ts)) { o.lugar = c.lugar; o.lugarFijo = true; }
      if (c.excluir) o.excluido = true;
      return o;
    });
  }

  /* Une correcciones o avisos solucionados de dos equipos: para cada clave manda lo más reciente.
     Lo deshecho se guarda marcado, para que no reaparezca al importar un archivo antiguo. */
  function mergeLatest(a, b) {
    var out = Object.assign({}, a || {});
    Object.keys(b || {}).forEach(function (k) { if (b[k] && b[k].ts && (!out[k] || b[k].ts > out[k].ts)) out[k] = b[k]; });
    return out;
  }

  /* Eventos vigentes: los registros de conteo que no fueron anulados, con su sector actual. */
  function activeEvents(events) {
    var voided = {}, moved = movedPlaces(events);
    events.forEach(function (e) { if (e.type === 'anulacion' && e.anula) voided[e.anula] = true; });
    return events.filter(function (e) { return e.type === 'conteo' && !voided[e.id] && !e.excluido; }).map(function (e) {
      return moved[e.id] && !e.lugarFijo && moved[e.id] !== e.lugar ? Object.assign({}, e, { lugar: moved[e.id] }) : e;
    });
  }

  /* Productos contados cuyo código leído es distinto al SKU de Bsale. Una fila por SKU y código leído.
     No considera cajas selladas (ese código es de la caja) ni trozos de código escritos a mano. */
  var DIF = { distinto: 'Código distinto', variante: 'Mismo código, sin el sufijo de la variante', barras: 'Ya es el código de barras en Bsale' };
  function codeDiffs(items, events) {
    var bySku = {}, rows = {}, skusOf = {}, codesOf = {};
    items.forEach(function (it) { bySku[it.sku] = it; });
    activeEvents(events).forEach(function (e) {
      var code = norm(e.codigo);
      if (!e.sku || !code || code === e.sku || /^caja sellada/.test(e.match || '')) return;
      if (code.length < 8 && e.sku.indexOf(code) >= 0) return;
      var it = bySku[e.sku], bc = it ? it.barcode : e.barcode, k = e.sku + ' ' + code;
      var r = rows[k];
      if (!r) {
        r = rows[k] = { sku: e.sku, codigo: code, producto: it ? it.producto : e.producto, variante: (it ? it.variante : e.variante) || '',
          tipo: code === bc ? 'barras' : code === base(e.sku) ? 'variante' : 'distinto', unidades: 0, registros: 0, sectores: [], equipos: [], avisos: [], ids: [], asignado: true };
        (skusOf[code] = skusOf[code] || []).push(e.sku); (codesOf[e.sku] = codesOf[e.sku] || []).push(code);
      }
      r.unidades += e.cantidad; r.registros++; r.ids.push(e.id); if (!(e.corregido && e.corregido.sku)) r.asignado = false;
      if (r.sectores.indexOf(e.lugar) < 0) r.sectores.push(e.lugar);
      if (e.equipo && r.equipos.indexOf(e.equipo) < 0) r.equipos.push(e.equipo);
    });
    var order = { distinto: 0, variante: 1, barras: 2 };
    return Object.keys(rows).map(function (k) {
      var r = rows[k];
      if (r.tipo === 'distinto') {
        if (bySku[r.codigo]) r.avisos.push('Ese código ya es el SKU de otro producto');
        if (skusOf[r.codigo].length > 1) r.avisos.push('El mismo código se usó en ' + skusOf[r.codigo].length + ' SKU');
        if (codesOf[r.sku].length > 1) r.avisos.push('Este SKU se leyó con ' + codesOf[r.sku].length + ' códigos distintos');
      }
      r.riesgo = r.avisos.some(function (a) { return !/códigos distintos$/.test(a); });
      if (r.tipo === 'distinto' && !r.riesgo) {
        if (r.codigo.replace(/^0+/, '') === r.sku.replace(/^0+/, '')) r.avisos.push('Solo cambian los ceros al inicio');
        else if (r.sku.indexOf(r.codigo) >= 0) r.avisos.push('El SKU de Bsale une dos códigos y se leyó uno');
      }
      return r;
    }).sort(function (a, b) { return order[a.tipo] - order[b.tipo] || (a.producto < b.producto ? -1 : a.producto > b.producto ? 1 : 0); }).map(function (r) {
      return { 'SKU en Bsale': bySku[r.sku] ? skuOut(bySku[r.sku]) : r.sku, 'Código leído': r.codigo, 'Producto': r.producto, 'Variante': r.variante, 'Unidades': r.unidades, 'Registros': r.registros,
        'Diferencia de código': DIF[r.tipo], 'Revisar': r.avisos.join('. '), 'Sectores': r.sectores.join(', '), 'Equipos': r.equipos.join(', '), _tipo: r.tipo, _ids: r.ids, _asignado: r.asignado, _sku: r.sku, _code: r.codigo, _riesgo: r.riesgo, _otro: bySku[r.codigo] ? r.codigo : '', _toma: !!bySku[r.sku] && !bySku[r.sku].soloLista };
    });
  }

  function nfKey(e) { return e.codigo || ('(sin código) ' + (e.nota || '')); }

  /* Totales por SKU (y por lugar). Los no encontrados se agrupan por código leído. */
  function totals(events) {
    var bySku = {}, notFound = {};
    activeEvents(events).forEach(function (e) {
      if (e.sku) {
        var t = bySku[e.sku] = bySku[e.sku] || { total: 0, porLugar: {}, registros: 0 };
        t.total += e.cantidad; t.registros++;
        t.porLugar[e.lugar] = (t.porLugar[e.lugar] || 0) + e.cantidad;
      } else {
        var k = nfKey(e);
        var n = notFound[k] = notFound[k] || { total: 0, porLugar: {}, notas: [], registros: 0 };
        n.total += e.cantidad; n.registros++;
        n.porLugar[e.lugar] = (n.porLugar[e.lugar] || 0) + e.cantidad;
        if (e.nota && n.notas.indexOf(e.nota) < 0) n.notas.push(e.nota);
      }
    });
    return { bySku: bySku, notFound: notFound };
  }

  /* Productos "no encontrados" ya registrados y vigentes, por código leído. Se comportan como un producto
     provisorio: la siguiente lectura del mismo código reutiliza el nombre. Manda la nota más reciente. */
  function knownNotFound(events) {
    var out = {};
    activeEvents(events).forEach(function (e) {
      if (e.sku || !e.codigo) return;
      var prev = out[e.codigo];
      out[e.codigo] = { nf: true, codigo: e.codigo, sku: '', barcode: '', producto: e.nota || (prev ? prev.producto : ''), variante: '', stock: null };
    });
    return out;
  }

  /* Calcula una cantidad escrita como número u operación: 288x5, 24*6+10, (12+3)x2.
     Devuelve { value, expr } (expr vacío si es un número solo) o { error, barcode }. No usa eval. */
  function parseQty(text) {
    var t = String(text == null ? '' : text).replace(/\s+/g, '').replace(/[x×]/gi, '*').replace(/[−–]/g, '-');
    if (!t) return { error: 'Escribe una cantidad.' };
    if (/\d{6,}/.test(t)) return { error: 'Eso parece un código de barras, no una cantidad. Registra primero este producto.', barcode: true };
    if (!/^[\d+*()\-]+$/.test(t)) return { error: 'Usa solo números y las operaciones x, + y -.' };
    var i = 0, bad = false;
    function factor() {
      if (t[i] === '(') { i++; var v = sum(); if (t[i] !== ')') bad = true; i++; return v; }
      var m = /^\d+/.exec(t.slice(i));
      if (!m) { bad = true; i = t.length; return 0; }
      i += m[0].length; return parseInt(m[0], 10);
    }
    function product() { var v = factor(); while (!bad && t[i] === '*') { i++; v *= factor(); } return v; }
    function sum() { var v = product(); while (!bad && (t[i] === '+' || t[i] === '-')) { var op = t[i++]; var w = product(); v = op === '+' ? v + w : v - w; } return v; }
    var value = sum();
    if (bad || i !== t.length) return { error: 'La operación está incompleta.' };
    if (value < 1) return { error: 'La cantidad debe ser 1 o más. Para corregir, anula el registro.' };
    if (value > 99999) return { error: 'La cantidad es demasiado grande.' };
    return { value: value, expr: /^\d+$/.test(t) ? '' : t.replace(/\*/g, '×') };
  }

  /* Une las relaciones caja sellada -> sobre de dos equipos. Para cada código manda la más reciente
     (los borrados se guardan marcados, para que no reaparezcan al importar). */
  function mergeBoxes(a, b) {
    var out = {};
    [a || {}, b || {}].forEach(function (src) {
      Object.keys(src).forEach(function (k) {
        var x = src[k], code = norm(k);
        if (!x || !x.sku || !(x.porCaja >= 1)) return;
        if (!out[code] || String(x.ts || '') > String(out[code].ts || '')) out[code] = x;
      });
    });
    return out;
  }

  /* Une registros de varios equipos sin duplicar (por id). Devuelve ordenado por fecha. */
  function mergeEvents(a, b) {
    var seen = {}, out = [];
    a.concat(b).forEach(function (e) { if (e && e.id && !seen[e.id]) { seen[e.id] = true; out.push(e); } });
    out.sort(function (x, y) { return x.ts < y.ts ? -1 : x.ts > y.ts ? 1 : 0; });
    return out;
  }

  /* Construye las tablas del informe final. */
  function buildReport(items, events, places, opts) {
    opts = opts || {};
    var t = totals(events);
    var placeNames = places.slice();
    // Lugares que aparecen en registros pero ya no existen en la lista.
    activeEvents(events).forEach(function (e) { if (placeNames.indexOf(e.lugar) < 0) placeNames.push(e.lugar); });
    var bySkuItem = {}; items.forEach(function (it) { bySkuItem[it.sku] = it; });

    var resumen = [], subir = [], noContados = [], fueraCatalogo = [];
    items.forEach(function (it) {
      var c = t.bySku[it.sku];
      if (it.soloLista && !c) return; // la lista completa no agrega "no contados"
      var contado = c ? c.total : 0;
      var row = {
        'SKU': skuOut(it), 'Código de barras': it.barcode, 'Producto': it.producto, 'Variante': it.variante,
        'Stock Bsale': it.stock == null ? '' : it.stock, 'Por despachar': it.porDespachar == null ? '' : it.porDespachar, 'Contado': contado,
        'Diferencia': it.stock == null ? '' : contado - it.stock, 'Estado': !c ? 'NO CONTADO' : it.soloLista ? 'Contado, fuera de la plantilla (' + listState(it).toLowerCase() + ')' : 'Contado'
      };
      placeNames.forEach(function (p) { row[p] = c && c.porLugar[p] ? c.porLugar[p] : 0; });
      resumen.push(row);
      if (c) subir.push({ 'SKU': skuOut(it), 'Cantidad': contado });
      else {
        noContados.push({ 'SKU': skuOut(it), 'Código de barras': it.barcode, 'Producto': it.producto, 'Variante': it.variante, 'Stock Bsale': it.stock == null ? '' : it.stock, 'Por despachar': it.porDespachar == null ? '' : it.porDespachar });
        if (opts.noContadosEnCero) subir.push({ 'SKU': skuOut(it), 'Cantidad': 0 });
      }
    });
    // SKU contados que no están en el catálogo cargado (p.ej. catálogo cambiado después).
    Object.keys(t.bySku).forEach(function (sku) {
      if (!bySkuItem[sku]) {
        var c = t.bySku[sku];
        var ev = activeEvents(events).filter(function (e) { return e.sku === sku; })[0] || {};
        var row = { 'SKU': sku, 'Código de barras': ev.barcode || '', 'Producto': ev.producto || '', 'Variante': ev.variante || '',
          'Stock Bsale': '', 'Por despachar': '', 'Contado': c.total, 'Diferencia': '', 'Estado': 'Fuera del catálogo cargado' };
        placeNames.forEach(function (p) { row[p] = c.porLugar[p] || 0; });
        fueraCatalogo.push(row);
        subir.push({ 'SKU': sku, 'Cantidad': c.total });
      }
    });
    var noEncontrados = Object.keys(t.notFound).map(function (k) {
      var n = t.notFound[k];
      var row = { 'Código leído': k, 'Cantidad': n.total, 'Registros': n.registros, 'Notas': n.notas.join(' | '), _key: k };
      placeNames.forEach(function (p) { row[p] = n.porLugar[p] || 0; });
      return row;
    });
    var moved = movedPlaces(events);
    var registro = events.slice().sort(function (x, y) { return x.ts < y.ts ? -1 : x.ts > y.ts ? 1 : 0; }).map(function (e, i) {
      return {
        'N°': i + 1, 'Fecha y hora': e.local || e.ts, 'Sector': (!e.lugarFijo && moved[e.id]) || e.lugar || '', 'Sector original': e.type === 'traslado' ? e.desde || '' : e.original && e.original.lugar !== e.lugar ? e.original.lugar : !e.lugarFijo && moved[e.id] && moved[e.id] !== e.lugar ? e.lugar : '',
        'Tipo': e.type === 'anulacion' ? 'ANULACIÓN' : e.type === 'traslado' ? 'TRASLADO' : 'Conteo',
        'Código leído': e.codigo || '', 'SKU': e.sku || e.codigo || '', 'Producto': e.producto || (e.sku || e.type !== 'conteo' ? '' : 'NO ENCONTRADO: ' + (e.nota || '')), 'Variante': e.variante || '',
        'Cantidad': e.type === 'conteo' ? (e.excluido ? 0 : e.cantidad) : '', 'Cantidad contada': e.original ? e.original.cantidad : '', 'Corrección': e.excluido ? 'No se cuenta' : e.corregido ? 'Corregido' : '', 'Cajas': e.cajas || '', 'Sobres por caja': e.sobresPorCaja || '', 'Operación': e.operacion || '', 'Coincidencia': (e.match || '') + (e.sugerido ? ' · calza con el SKU ' + skuOut(e.sugerido) + ', sin confirmar' : ''), 'Anula registro': e.anulaN || '', 'Mueve registro': e.mueveN || '',
        'Equipo': e.equipo || '', 'Nota': e.nota || '', 'ID': e.id
      };
    });
    return { resumen: resumen.concat(fueraCatalogo), subir: subir, noContados: noContados, noEncontrados: noEncontrados, registro: registro, lugares: placeNames };
  }

  var api = { similarItems: similarItems, applyChanges: applyChanges, mergeLatest: mergeLatest, isSolved: isSolved, templateFromProducts: templateFromProducts, countAlerts: countAlerts, skuOut: skuOut, isProductReport: isProductReport, parseProductRows: parseProductRows, resolveEvents: resolveEvents, pendingInBsale: pendingInBsale, listState: listState, movedPlaces: movedPlaces, codeDiffs: codeDiffs, knownNotFound: knownNotFound, parseQty: parseQty, mergeBoxes: mergeBoxes, nfKey: nfKey, unquote: unquote, parseTemplateRows: parseTemplateRows, mergeCatalog: mergeCatalog, buildToma: buildToma, norm: norm, base: base, cellText: cellText, parseBsaleRows: parseBsaleRows, buildIndex: buildIndex,
    lookup: lookup, searchText: searchText, activeEvents: activeEvents, totals: totals, mergeEvents: mergeEvents, buildReport: buildReport, fold: fold };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(this);
