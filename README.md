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
5. Cada registro guarda fecha y hora, sector, código leído, SKU, cantidad y equipo. Para corregir se **anula** (queda en el historial).
6. **Juntar equipos:** cada equipo usa "Exportar mi conteo" y el equipo que arma la planilla final usa "Importar conteos de otros equipos". No se duplican registros.
7. **Resumen:** "Descargar para Bsale" genera el archivo con las columnas de la plantilla (SKU, Variante, Cantidad, Serie), una línea por SKU con el total de todos los sectores y equipos. También hay una versión con el formato idéntico al .xls de Bsale y un informe completo.

## Archivos
- `index.html`, `styles.css`, `app.js` (interfaz), `core.js` (búsqueda, totales y planillas)
- `sw.js`, `manifest.webmanifest`, `icons/` (instalación y uso sin conexión)
- `vendor/xlsx.full.min.js` (SheetJS 0.18.5, Apache-2.0) y `vendor/zxing.min.js` (ZXing 0.23.0, Apache-2.0, lectura con cámara en iPhone)

## Al actualizar el código
Cambia `CACHE` en `sw.js` (por ejemplo `gd-inventario-v1.0.1`) para que los equipos descarguen la versión nueva la próxima vez que abran la app con internet.
