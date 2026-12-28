/* Lógica pura de la app de conteo (sin DOM). Se usa en el navegador y en las pruebas con Node. */
(function (root) {
  'use strict';

  // Normaliza un código leído o escrito: sin espacios, mayúsculas.
  function norm(code) {
    return String(code == null ? '' : code).replace(/\s+/g, '').toUpperCase();
  }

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
    var out = index.items.filter(function (it) {
      var hay = fold(it.producto + ' ' + it.variante + ' ' + (it.nombreBsale || '') + ' ' + it.sku + ' ' + it.barcode + ' ' + (it.marca || ''));
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    });
    return out.slice(0, limit || 60);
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
      var sku = norm(unquote(x[map.sku]));
      if (!sku) continue;
      if (seen[sku]) { warnings.push('SKU repetido en la plantilla: ' + sku); continue; }
      seen[sku] = true;
      out.push({ sku: sku, nombre: map.nombre >= 0 ? cellText(x[map.nombre]) : '' });
    }
    if (!out.length) throw new Error('La plantilla no tiene productos.');
    return { rows: out, warnings: warnings };
  }

  /* Une la plantilla (lista completa de SKU) con la planilla de stock (códigos de barras y stock).
     Si no hay plantilla, usa solo la planilla de stock. */
  function mergeCatalog(template, stock) {
    var bySku = {}, items = [], warnings = [];
    (stock ? stock.items : []).forEach(function (it) { bySku[it.sku] = it; });
    if (template) {
      template.rows.forEach(function (t, i) {
        var st = bySku[t.sku];
        items.push({
          sku: t.sku, barcode: st ? st.barcode : t.sku,
          producto: st ? st.producto : t.nombre, variante: st ? st.variante : '',
          nombreBsale: t.nombre, marca: st ? st.marca : '', tipo: st ? st.tipo : '',
          stock: st ? st.stock : (stock ? 0 : null), porDespachar: st ? st.porDespachar : (stock ? 0 : null), enStock: !!st, orden: i
        });
        if (st) st._used = true;
      });
      (stock ? stock.items : []).forEach(function (st) {
        if (!st._used) {
          warnings.push('El SKU ' + st.sku + ' (' + st.producto + ') está en la planilla de stock pero NO en la plantilla de toma de inventario.');
          items.push(Object.assign({}, st, { nombreBsale: st.producto + (st.variante ? ' ' + st.variante : ''), enStock: true, orden: 1e9, fueraPlantilla: true }));
        }
        delete st._used;
      });
    } else if (stock) {
      stock.items.forEach(function (st, i) { items.push(Object.assign({}, st, { nombreBsale: st.producto + (st.variante ? ' ' + st.variante : ''), enStock: true, orden: i })); });
    }
    return { items: items, warnings: warnings };
  }

  /* Filas para el archivo de carga de Toma de inventario de Bsale, en el orden de la plantilla. */
  function buildToma(items, events, opts) {
    var t = totals(events), out = [];
    items.slice().sort(function (a, b) { return a.orden - b.orden; }).forEach(function (it) {
      var c = t.bySku[it.sku];
      if (!c && opts && opts.soloContados) return;
      out.push({ sku: it.sku, nombre: it.nombreBsale || (it.producto + (it.variante ? ' ' + it.variante : '')), cantidad: c ? c.total : 0, contado: !!c });
    });
    // Productos registrados como "no encontrados": van al final, marcados, para revisarlos a mano.
    Object.keys(t.notFound).forEach(function (k) {
      var n = t.notFound[k];
      out.push({ sku: k.indexOf('(sin código)') === 0 ? '' : k, nombre: 'NO ENCONTRADO EN BSALE' + (n.notas.length ? ': ' + n.notas.join(' | ') : ''), cantidad: n.total, contado: true, noEncontrado: true });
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

  /* Eventos vigentes: los registros de conteo que no fueron anulados, con su sector actual. */
  function activeEvents(events) {
    var voided = {}, moved = movedPlaces(events);
    events.forEach(function (e) { if (e.type === 'anulacion' && e.anula) voided[e.anula] = true; });
    return events.filter(function (e) { return e.type === 'conteo' && !voided[e.id]; }).map(function (e) {
      return moved[e.id] && moved[e.id] !== e.lugar ? Object.assign({}, e, { lugar: moved[e.id] }) : e;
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
          tipo: code === bc ? 'barras' : code === base(e.sku) ? 'variante' : 'distinto', unidades: 0, registros: 0, sectores: [], equipos: [], avisos: [] };
        (skusOf[code] = skusOf[code] || []).push(e.sku); (codesOf[e.sku] = codesOf[e.sku] || []).push(code);
      }
      r.unidades += e.cantidad; r.registros++;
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
      return r;
    }).sort(function (a, b) { return order[a.tipo] - order[b.tipo] || (a.producto < b.producto ? -1 : a.producto > b.producto ? 1 : 0); }).map(function (r) {
      return { 'SKU en Bsale': r.sku, 'Código leído': r.codigo, 'Producto': r.producto, 'Variante': r.variante, 'Unidades': r.unidades, 'Registros': r.registros,
        'Diferencia de código': DIF[r.tipo], 'Revisar': r.avisos.join('. '), 'Sectores': r.sectores.join(', '), 'Equipos': r.equipos.join(', '), _tipo: r.tipo };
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
      var contado = c ? c.total : 0;
      var row = {
        'SKU': it.sku, 'Código de barras': it.barcode, 'Producto': it.producto, 'Variante': it.variante,
        'Stock Bsale': it.stock == null ? '' : it.stock, 'Por despachar': it.porDespachar == null ? '' : it.porDespachar, 'Contado': contado,
        'Diferencia': it.stock == null ? '' : contado - it.stock, 'Estado': c ? 'Contado' : 'NO CONTADO'
      };
      placeNames.forEach(function (p) { row[p] = c && c.porLugar[p] ? c.porLugar[p] : 0; });
      resumen.push(row);
      if (c) subir.push({ 'SKU': it.sku, 'Cantidad': contado });
      else {
        noContados.push({ 'SKU': it.sku, 'Código de barras': it.barcode, 'Producto': it.producto, 'Variante': it.variante, 'Stock Bsale': it.stock == null ? '' : it.stock, 'Por despachar': it.porDespachar == null ? '' : it.porDespachar });
        if (opts.noContadosEnCero) subir.push({ 'SKU': it.sku, 'Cantidad': 0 });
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
        'N°': i + 1, 'Fecha y hora': e.local || e.ts, 'Sector': moved[e.id] || e.lugar || '', 'Sector original': e.type === 'traslado' ? e.desde || '' : moved[e.id] && moved[e.id] !== e.lugar ? e.lugar : '',
        'Tipo': e.type === 'anulacion' ? 'ANULACIÓN' : e.type === 'traslado' ? 'TRASLADO' : 'Conteo',
        'Código leído': e.codigo || '', 'SKU': e.sku || e.codigo || '', 'Producto': e.producto || (e.sku || e.type !== 'conteo' ? '' : 'NO ENCONTRADO: ' + (e.nota || '')), 'Variante': e.variante || '',
        'Cantidad': e.type === 'conteo' ? e.cantidad : '', 'Cajas': e.cajas || '', 'Sobres por caja': e.sobresPorCaja || '', 'Operación': e.operacion || '', 'Coincidencia': e.match || '', 'Anula registro': e.anulaN || '', 'Mueve registro': e.mueveN || '',
        'Equipo': e.equipo || '', 'Nota': e.nota || '', 'ID': e.id
      };
    });
    return { resumen: resumen.concat(fueraCatalogo), subir: subir, noContados: noContados, noEncontrados: noEncontrados, registro: registro, lugares: placeNames };
  }

  var api = { movedPlaces: movedPlaces, codeDiffs: codeDiffs, knownNotFound: knownNotFound, parseQty: parseQty, mergeBoxes: mergeBoxes, nfKey: nfKey, unquote: unquote, parseTemplateRows: parseTemplateRows, mergeCatalog: mergeCatalog, buildToma: buildToma, norm: norm, base: base, cellText: cellText, parseBsaleRows: parseBsaleRows, buildIndex: buildIndex,
    lookup: lookup, searchText: searchText, activeEvents: activeEvents, totals: totals, mergeEvents: mergeEvents, buildReport: buildReport, fold: fold };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(this);
