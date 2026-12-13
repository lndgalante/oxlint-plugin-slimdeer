# Revisá las imágenes de un pull request

Slimdeer te muestra cuánto podrías ahorrar en cada PNG o JPEG. Podés comparar el original con la vista previa antes de decidir qué conservar. El chequeo se ejecuta en tu equipo o en el runner de GitHub. No sube las imágenes a un servicio de compresión.

[Ver el video en español · 24 s](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/v0.7.0/docs/images/slimdeer-0.7.0-es.mp4) · [Probar la comparación en el navegador](https://lndgalante.github.io/oxlint-plugin-slimdeer/) · [Guía en inglés](../check-screenshots-in-pull-requests.md)

## Probá con una imagen

Desde tu proyecto, cambiá la ruta por la de una imagen tuya. Necesitás Node.js 20.19+ o 22.12+. Ejecutá los comandos por separado. La primera vez, `npx` puede pedirte permiso para descargar el paquete.

```sh
npx oxlint-plugin-slimdeer --check docs/captura.png --target 90
npx oxlint-plugin-slimdeer --review docs/captura.png --target 90 --open
```

El primer comando termina con código **1** si encuentra ahorros, **0** si no hay sugerencias y **2** si no puede completar el análisis. Si hay algo para comparar, el segundo abre una página local. Arrastrá el divisor al 100 % de zoom y mantené apretada la barra espaciadora para ver el original. Ambos comandos dejan tus imágenes intactas.

## Sumalo a GitHub

1. Ejecutá `npx oxlint-plugin-slimdeer --init --ci` para ver el workflow.
2. Si te sirve, ejecutá `npx oxlint-plugin-slimdeer --init --ci --write`. Crea `.github/workflows/images.yml` si todavía no existe. Revisá el archivo e incluí el cambio en un commit.
3. Abrí un PR que cambie una imagen. En **Actions → Image review → Summary**, fijate cuánto ahorrarías. La columna **Where** te lleva a la línea de Markdown, MDX o CSS que usa la imagen cuando Slimdeer encuentra una referencia explícita.
4. Copiá el comando de revisión completo y ejecutalo en la rama del PR. Si dudás de la legibilidad, conservá el original. Antes de aplicar cambios, guardá los originales en Git o hacé una copia de respaldo.

El workflow usa permisos de lectura y un objetivo de calidad de 90 sobre 100. Los ahorros se informan sin bloquear el PR. Si el análisis queda incompleto, el chequeo falla.

## Qué muestra el video

El [diagrama](../../example/src/assets/diagram.png) pasó de 248 kB a 71 kB en la vista previa. Obtuvo 91 puntos. En el ejemplo, el enlace `guide.mdx:3` lleva a la línea que muestra la flor. Para la [otra imagen](../../example/public/hero.png), de 509 kB, el mejor resultado al comprimirla fue 88. Como no llegó a 90, Slimdeer la dejó fuera de las sugerencias.

Los tamaños son los de los archivos locales. Tu sitio puede volver a procesarlos. La demo del navegador usa calidad automática y por eso muestra otros resultados.

[Notas de la versión 0.7.0](../releases/0.7.0.md) · [Configuración para sitios con MDX](../check-screenshots-in-pull-requests.md#link-from-a-finding-to-the-page) · [Fuentes de las imágenes](../../example/SOURCES.md)
