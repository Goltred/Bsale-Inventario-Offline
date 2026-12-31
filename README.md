# Conteo de inventario

App web instalable (PWA) para hacer toma de inventario física sin internet, en Android, iPhone o computador.

**Este repositorio es público: contiene solo el código. Nunca subas aquí planillas de Bsale, conteos exportados (.json) ni otros datos de la tienda** (el `.gitignore` bloquea .xls, .xlsx, .csv y .json).
Los datos se cargan en cada equipo y se guardan solo en el navegador de ese equipo.

## Publicar en GitHub Pages
1. Sube estos archivos a la raíz del repositorio (rama `main`).
2. En GitHub: Settings → Pages → Source: "Deploy from a branch" → `main` / `(root)` → Save.
3. Espera 1–2 minutos y abre `https://<usuario>.github.io/<repositorio>/`.

## Instalar en cada equipo (con internet, una sola vez)
- **Android (Chrome):** abre la URL → menú ⋮ → "Agregar a la pantalla principal" / "Instalar app".
- **iPhone (Safari):** abre la URL → botón Compartir → "Agregar a inicio". En iPhone úsala siempre desde el ícono (así los datos no se borran).
- **Computador (Chrome/Edge):** abre la URL → ícono de instalar en la barra de direcciones (opcional).
Después de abrirla una vez, funciona sin conexión.

## Uso
1. **Ajustes → Plantilla de Bsale:** carga la plantilla de *Toma de inventario* (Inventario.xls). Es lo único obligatorio: trae todos los SKU y nombres.
   - Opcional: la planilla *Stock actual* (sin el filtro "Con stock") para reconocer códigos de barras distintos al SKU y comparar contra el stock de Bsale.
2. Escribe el identificador del equipo (ej. "Celular 1").
3. **Sectores:** créalos en un equipo, usa "Exportar sectores" y cárgalos en los demás con "Importar sectores".
4. **Escanear:** elige arriba el sector. Un solo buscador sirve para todo:
   - Lector Bluetooth (modo teclado) o cámara: busca el código exacto al presionar Enter.
   - Escribiendo: muestra resultados en vivo por código, SKU o nombre; toca uno para registrarlo.
   - Código de caja con varias versiones (ej. 5907699491810 → -1 … -7) → eliges la versión.
   - Código que no está en Bsale → lo buscas por nombre; la app aprende ese código y la próxima vez lo reconoce directo.
   - Código que no está en Bsale ni se encuentra por nombre → se registra como no encontrado. Al leerlo otra vez, la app usa el mismo nombre.
   - **Cantidad:** acepta operaciones, como `288x5`, `24x6+10` o `100-3`. Se registra el resultado y la operación queda anotada.
   - **Modo rápido:** interruptor bajo el buscador. Cada lectura suma 1 sin preguntar.
   - **Cajas selladas:** al leer la caja, elige "Es una caja sellada", busca el sobre y escribe cuántos trae. Desde ahí la app pregunta cuántas cajas son y registra los sobres. La caja no se inventaría. La lista está en Ajustes → Cajas selladas.
   - **Vibración:** una corta es un registro guardado; una larga es que no se guardó o falta algo.
   - **Mover:** cambia el sector de un registro, o de todo ese producto en el sector, desde Escanear o Registro. Las cantidades no cambian y el traslado queda en el historial.
5. Cada registro guarda fecha y hora, sector, código leído, SKU, cantidad y equipo. Para corregir se **anula** (queda en el historial).
6. **Juntar equipos:** cada equipo usa "Exportar mi conteo" y el equipo que arma la planilla final usa "Importar conteos de otros equipos". No se duplican registros.
7. **Resumen:** "Descargar para Bsale" genera el archivo con las columnas de la plantilla (SKU, Variante, Cantidad, Serie), una línea por SKU con el total de todos los sectores y equipos. También hay una versión con el formato idéntico al .xls de Bsale y un informe completo.
8. **Resumen → "Código leído distinto al de Bsale":** productos contados cuyo código no es el SKU que está en Bsale, para corregirlos allá. Se descarga en Excel. Carga primero el conteo en Bsale y cambia los SKU después.
9. **Lista completa de productos:** en Ajustes, carga el informe de productos de Bsale (activos e inactivos). La plantilla de inventario solo trae los activos con control de stock.
   - Al escanear un producto inactivo, la app lo reconoce y lo marca.
   - Los registros "no encontrados" cuyo código calza con un producto se marcan, y una persona los confirma. La app no corrige nada sola.
   - **Resumen → "Posibles problemas de conteo"** avisa lecturas muy seguidas, cantidades repetidas, cantidades muy altas y sectores contados por dos equipos con el mismo total.
   - **Resumen → "Por activar o crear en Bsale"** es la lista de trabajo. Después de activar o crear los productos, descarga otra vez la plantilla, cárgala y genera el archivo final.

## Archivos
- `index.html`, `styles.css`, `app.js` (interfaz), `core.js` (búsqueda, totales y planillas)
- `sw.js`, `manifest.webmanifest`, `icons/` (instalación y uso sin conexión)
- `vendor/xlsx.full.min.js` (SheetJS 0.18.5, Apache-2.0) y `vendor/zxing.min.js` (ZXing 0.23.0, Apache-2.0, lectura con cámara en iPhone)

## Al actualizar el código
Antes, cada equipo usa "Exportar mi conteo" y guarda ese archivo. Los registros no se borran al actualizar.

Cambia `VERSION` en `app.js` y `CACHE` en `sw.js` (por ejemplo `gd-inventario-v1.3.1`) para que los equipos descarguen la versión nueva la próxima vez que abran la app con internet.
