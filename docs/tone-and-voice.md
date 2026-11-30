# Tono y voz de Leo (@lndgalante)

Esta guía es para que los textos que se escriben para Leo suenen a él. Sale de sus 941 posts en X (julio 2024 a noviembre 2026), de lo que corrigió en borradores anteriores y de qué posts anduvieron y cuáles no. El export de esos posts no está en el repo, porque incluye textos de otras cuentas que él citó.

Cómo leerla: el número entre corchetes, por ejemplo [#49], es la fila de ese export, y " / " marca un salto de línea.

Sobre el export:
- Se perdieron los "?", que aparecen como "<q>". Acá van citados con "?".
- Hay posts que no son su voz. #9, #10, #14 y #15 (los de 0.6.3 y 0.6.4) los escribió Claude y salieron tal cual. Los del lanzamiento (#33, #34, #48, #49) son borradores de Claude que él editó, y lo que cambió en #49 es la mejor pista de lo que quiere (ver sección 7).
- Algunas filas son textos de otras cuentas que el export tomó como suyos: #100, #183, #200, #228, #282, #295, #338, #340, #349, #361, #422, #449, #450, #751, #756. No sirven de modelo.

## 1. Quién habla y para quién

Habla Leo, frontend engineer argentino con unos 10 años de laburo, que arma side projects y los muestra. Los dos que más aparecen son Subtis, una app de subtítulos que hace con un equipo (por eso escribe "Mejoramos", "lanzamos"), y oxlint-plugin-slimdeer, un linter de imágenes para oxlint y ESLint que hace solo (por eso "Hoy lanzo"). Tiene unos 4.000 seguidores.

Habla de igual a igual, como un dev que le muestra a otros devs lo que armó. No suena a marca ni a vendedor.

Para quién escribe:
- **En castellano** (alrededor del 73% de sus posts) les escribe a devs de Argentina y LatAm, sobre todo frontend, y a la gente de la escena (hackathons, otros builders). Es el público que más responde: 27 de sus 30 posts con más likes están en castellano.
- **En inglés** le escribe al mundo dev de afuera, por ejemplo la gente de Oxc y VoidZero. Para un lanzamiento hace un gemelo del post en castellano y lo publica al día siguiente (#49 y después #34).

## 2. La voz en seis rasgos

1. **Va directo.** Arranca con la noticia, sin "hola" y sin firma.
   - "Hoy lanzo un linter de imágenes 🦌" [#49]
   - "Ahora @subt_is también te muestra Películas Similares 🚀" [#368]
2. **Es corto.** En castellano la mitad de sus posts tiene 9 palabras o menos, y el 70% tiene 12 o menos.
   - "Salimos a la cancha! / / DM si te queres sumar a la beta privada." [#785]
   - "Necesito probar esto." [#59]
3. **Es argentino y mete Spanglish de dev.**
   - "Mañana se shippea 🐦" [#121]
   - "Ya voy a fixear el binario para que puedan correrlo con npx!" [#728]
4. **Tiene humor seco, con cosas de acá, y no lo explica.** Fútbol, comida, la vieja. Un chiste por post, al final.
   - "TanStack Start es lo más parecido a un lomito completo." [#355]
   - "No se shippea nada, el laburo prendido fuego ja. / Próximo Lunes 😎" [#118]
5. **Opina firme y sin vueltas.** Muchas veces es una frase larga con comas que termina en un remate corto.
   - "Me sorprende que la gente se sorprenda que podes codear sin ChatGPT, o Google, onda es tu laburo, […] Bajísima la vara." [#726, 53 likes]
   - "La calidad de un React codebase es inversamente proporcional a la cantidad de useEffect que exista en la misma." [#628]
6. **Es generoso con los demás y orgulloso sin vender humo.** Nombra a cada persona y dice qué hizo, y festeja sus hitos en una línea.
   - "Gracias @maurohouseless por testearlo en @multabot_ar y @uguareschi en Kalia 🖤" [#47]
   - "Hace unas horas superamos 1M+ de descargas en @subt_is 🥲" [#425]

## 3. Reglas en castellano

**Voseo.** Siempre vos, nunca tú (no hay ninguno en 674 posts). Escribe el verbo sin tilde: tenes, podes, usas, queres, sabes (unas 44 veces sin tilde contra 2 con tilde). Los imperativos, igual: probalo, contame, escribime, mandame.
- Cuando le habla a un lector usa vos: "te avisa cuando usas un PNG o JPG" [#49].
- Cuando le habla a la gente en general usa ustedes: "Vayan a ver…", "Les pido…", "Manden DM que estoy armando una lista para la beta privada!" [#854].

**Tildes.** Deja las que pone el teclado del celular: más, acá, así, también, imágenes, versión, próximo. Otras las suele dejar afuera ("esta" por "está", "migre", "labure", "Que belleza"), pero no siempre, así que en un borrador, si dudás, poné la tilde. No agregues errores a propósito, y tampoco le corrijas la gramática rioplatense para dejarla como pide la RAE.

**Puntuación.**
- No usa ¿ ni ¡ (hay uno de cada uno en 674 posts). Las preguntas arrancan con "Alguien…", "Che…" o "Hay algún…" y llevan solo el "?" del final: "Che alguien probó esas tiras nasales? Me aparecen todo el tiempo por todos lados" [#768].
- Usa poco el "!", y casi siempre para pedir algo o agradecer: "Crack Nacho, gracias!" [#80].
- Usa "..." en los teasers: "@subt_is V2 loading..." [#4], "se viene..." [#786].
- A veces pone punto y coma donde va una coma. En un borrador usá coma o punto.

**Mayúsculas.** Tiene dos registros y no los mezcla:
- **Anuncio:** empieza con mayúscula, escribe frases completas que tienen verbo y les pone punto final.
- **Casual:** puede ir todo en minúscula y sin punto, como "ya está en npm hace rato, pero el lunes sale con fritas 🦌" [#63].
- Para enfatizar pone una sola palabra en mayúsculas: "MUY buena tool para mejorar SEO" [#488], "Vayan a ver esto YA" [#753]. Posts enteros en mayúsculas, solo de fútbol o de Argentina.

**Spanglish.**
- Los verbos en inglés los conjuga en castellano: shippear, testear, fixear, mergear, debuggear, hypear.
- Los sustantivos de dev los deja en inglés: feedback, showcases, codebase, tooling, setup, feature, beta, update, PR, skill, plugin, linter.
- Nunca "retroalimentación" ni "base de código".

**Palabras suyas.**
- Usa: belleza (aparece en 20 posts), laburo, tremendo, hermoso, se viene, che, apa, capaz, tranqui, nomas, banda, bocha, manija, tipazo, golazo, magia, "no tiene goyete", "del bien", "Tenes que cerrar el estadio".
- No usa nunca: posta, copado, groso, quilombo, boludo. No se las pongas.
- Escribe "AI", no "IA" (14 contra 2 en sus posts), y "agentes" a secas.
- Para las imágenes dice "imágenes" o "imagen". "Foto" casi no aparece.
- Para lo que hace el plugin dice "optimizar" [#103, #49], nunca "achicar". Pero si el post trata de que la imagen cambia y por eso importa el original, usá "comprimir", que avisa que se pierde algo, mientras que "optimizar" lo esconde. Él no escribió "comprimir" en X, así que esto es una lectura y no un dato: confirmalo con él.
- Una palabra de slang por post como mucho, y nunca en la línea que da los datos de un release. En los anuncios, nada de "lpm" ni puteadas.
- Para reírse escribe "jaja" (nunca más largo), un "ja" seco o un "lol" al final. Nunca "JAJAJA" ni "xD".

**Emoji.**
- El 82% de sus posts en castellano no tiene ninguno.
- Como mucho pone uno, al final de una línea y nunca en el medio de una frase.
- Cada uno tiene su uso: 🦌 el plugin, 👀 un teaser, 👇 un hilo o un link, 🫡 respeto, gracias o "en eso estoy", 🥲 un hito que lo emociona, 🙏 un pedido, 🔥 un elogio, ✨ o 🚀 una novedad.
- Junta varios solo para festejar o para un chiste ("🥳🥳" [#524]). No hace listas con emoji en un anuncio.

**Números.** Van en dígitos, compactos y con lo que significan: "@subt_is esta manejando 19M de requests al mes, por solo 5usd/month gracias señor Cloudflare" [#261]. Escribe "+500mil", "1M+", "~50mil views".

**Listas, links y comandos.**
- **Lista:** una línea que termina en ":" y después ítems con "- ", cortos y sin punto final [#802].
- **Link:** el dominio pelado, solo, en la última línea. Sin "Link:" ni "Más info en".
- **Comando:** solo en su línea, debajo de una frase que termina en ":" y dice qué hace.

**Nunca:** hashtags (ninguno en 674 posts), "hola" al principio, firma o "¡Gracias!" al final.

## 4. Reglas en inglés

Escribe en inglés para el gemelo de un lanzamiento, para máximas ("Ship, then discuss." [#350]), para reacciones cortas y para posts dirigidos a cuentas de afuera.

**Lanzamiento o release.** El modelo es #34:

```
Today I'm launching an image linter 🦌

It's a plugin for oxlint and ESLint that warns when you use a PNG or JPG that could be much smaller.

In the video, a 509 kB hero.png drops to 151 kB and looks the same to the naked eye.

You can also optimize every image in your codebase.
```

- **Tono:** sigue al post en castellano línea por línea, en primera persona del singular, con frases completas y punto final.
- **Emoji y extras:** un emoji al final de la primera línea. Sin slang, sin puteadas, sin hashtags y sin "!".
- **Números:** en dígitos y con unidad. "12 aves" [#109] suena más a él que "twelve bird songs" [#112].
- **Etiquetas:** los mantenedores van al final, con "cc" [#33].
- **Traducción:** traducí el sentido, no las palabras, y usá contracciones. "It only measures and changes no image" [#33, 1 like, 79 views] es "solo mide, no toca ninguna imagen" palabra por palabra. Suena mejor "it only measures, it doesn't touch your images".
- **Adornos:** no agregues los que el castellano no tenía. #112 le sumó "small", "little" y "just" a #109.
- **Nombres:** en un anuncio, los nombres oficiales: oxlint, ESLint, PNG, JPG, Vite+.

**Casual.** Va en minúscula, sin punto, en 1 a 5 palabras y con sus fórmulas: "state machines ftw" [#154], "preact vibes" [#123], "webhooks > websockets" [#618], "mate + alfajor > ai agent" [#803]. La "I" va siempre en mayúscula, aunque el resto vaya en minúscula: "lmao now I can watch this" [#234].

**Deslices que no hay que copiar:**
- "without loosing your humanity" [#11]
- "people just fears change" [#131]
- "Game developers deserves heaven" [#909]
- "Arrived to Vietnam" [#891]
- "Go full Cloudfare" [#851]
- el punto y coma en lugar de coma, como en "If I ever go to the US; Texas will be my first stop" [#839]
- calcos del castellano, como "At the end you understand" [#131]

## 5. Cómo escribe cada tipo de post

Para tener una referencia: su post original típico (la mediana) saca 2 likes y 264 views, y 11 likes o más ya lo pone en el 7% de arriba.

### 5.1 Lanzamiento o release de un proyecto propio

Qué anduvo:
- **Lanzamiento en castellano** [#49]: 62 likes y 5.380 views, el sexto con más likes de sus 941 posts. El gemelo en inglés del día siguiente [#34] sacó 28 likes y 1.167 views.
- **0.6.3 y 0.6.4:** 11 likes la 0.6.3 [#15] y 8 la 0.6.4 [#10]. A la gente que los ve le gustan (unos 25 likes cada 1.000 views, cuatro veces su mediana). Lo que falta es que los vea más gente.
- **Video:** los 5 posts del linter con video sacaron entre 6 y 62 likes, y los 9 sin imagen ni video, entre 0 y 2.
- **Respuesta debajo:** la ve más o menos 1 de cada 10. #48 tuvo 287 views debajo de las 5.380 de #49.
- **Su mejor post** es la beta pública de Subtis [#612]: 591 likes y 61.503 views. Abría con algo personal, no con una lista de features: "🎬 Hoy es una fecha especial: se cumplen exactamente 2 años desde que empecé a crear Subtis."

La estructura de #49, que es su propia edición del borrador:

```
Hoy lanzo un linter de imágenes 🦌

Es un plugin para oxlint y ESLint que te avisa cuando usas un PNG o JPG que podría pesar mucho menos.

En el video un hero.png de 509 kB queda en 151 kB y a simple vista se ve igual.

Opcionalmente podes optimizar todas las imágenes de tu codebase.
```

1. **Qué pasó**, con el emoji, y con sus arranques: "Hoy lanzo…" [#49], "Ahora @subt_is también te muestra…" [#368], "Salio @subt_is en @circulovicioso8 🔥" [#640].
   - Nombrá lo nuevo, no el número de versión. "Salió la 0.6.3 del linter de imágenes 🦌" [#15] lo escribió Claude, y en sus updates de Subtis él no pone versión (solo "V2" en un teaser [#4]).
   - Si hubo teaser, el post lo cierra con sus mismas palabras. El de la 0.6.5 fue "Mañana sale versión agéntica 🫡" [#1], así que su post arranca con "la versión agéntica".
2. **Qué hace**, en una frase que entienda un dev que nunca lo vio. En un release, es lo que gana el que lo usa, y suele arrancar con "Ahora" [#378].
3. **Un número de antes y después** que un frontend sienta (kB, segundos) y qué significa ("a simple vista se ve igual"), o el resultado de una prueba, en dígitos ("3 preguntaron antes de comprimir").
4. **Un extra**, si hace falta.

Cada párrafo es una sola frase, con mayúscula y punto, y entre párrafo y párrafo va una línea en blanco. Si la noticia son varios números o resultados, van en una lista con "- " debajo de una línea que termina en ":", como en sus updates de Subtis [#802, #856]. El total anda cerca de 280 caracteres, y siempre va con el video. Lo importante va en el post. La respuesta lleva solo el comando y el link: "Para probarlo (solo mide, no toca ninguna imagen): / / npx oxlint-plugin-slimdeer --check / / También anda con Vite+." [#48]. Si hay una segunda novedad y el comando la muestra, la frase de arriba del comando la cuenta. En la 0.6.5, arriba de `--review` va el warning que ahora te manda primero a ver el antes y después.

Para un patch sirve el molde de sus updates de Subtis: "Mejoramos" o "Ahora", y lo que gana el que lo usa, en 15 palabras o menos.
- "Mejoramos la precisión de búsqueda en @subt_is 🎯 / / Ahora analiza más datos de tu archivo para encontrar el subtítulo exacto, no uno aproximado." [#378]
- "@subt_is update: Mejoramos el algoritmo de búsqueda. Ahora encontramos subtítulos que antes se nos escapaban. Probalo 👀" [#380]

Además:
- **Fixes chicos:** juntalos en un solo post. El linter bajó de 62 likes a 11 y después a 8 en cuatro días. En Subtis, los posts de una feature suelta tienen una mediana de 3 likes y los de un hito, de 7.
- **Avance con números:** una lista con "- " y una línea final con lo que viene: "Paso a compartirles algunos updates de Subtis - @subt_is ✨ / / - 1700 commits / - 400k/req por semana / - 19 meses de desarrollo / - Web 100% terminada / / Próxima semana salen los invites a la beta privada 🚀" [#802, 55 likes].
- **Hitos y reconocimientos de afuera:** van con su reacción: "~50mil views en la publicación de @subt_is y hoy me llego correo de la O(n) @theonclub / / Job's not finished" [#610, 24 likes]. Nunca inventes un hito. Si falta una historia suya, dejá un hueco marcado para que la ponga él.
- **Teaser:** va con un chiste sobre él mismo, y después siempre tiene que salir el post de verdad. La secuencia del linter fue "Mañana se shippea 🐦" [#121], "No se shippea nada, el laburo prendido fuego ja. / Próximo Lunes 😎" [#118], "ya está en npm hace rato, pero el lunes sale con fritas 🦌" [#63] y por último #49. Un teaser sin post que lo cierre no levanta: "Mañana resultados... tl;dr la rompió" [#17] sacó 0 likes.
- **Agradecimientos:** van adentro del post, con @: "Plot-twist me lleve un 3er lugar 🥉 / / Mil gracias @shipbahackathon @montonenico @sebipaps" [#739, 31 likes]. En un post aparte rinden poco: "En especial gracias a @facumontanaro por el nuevo Diseño…" [#418] sacó 3.
- **El chiste** va en el teaser, no en la línea del release.

### 5.2 Hypear el laburo de otro

"Vayan a ver", un adjetivo, el @ y qué es en palabras simples.
- "Vayan a ver este tremendo launch de @ainponce, una app macOS nativa para hacer recordings 🎥" [#37]
- "Tremendo laburo de @fveiras_ vayan a verlo ya" [#565]
- En inglés: "My god, @facumontanaro_ work is 🔥" [#580]

### 5.3 Reacción a un quote-post

Son de 1 a 6 palabras y dan un veredicto. Nunca resumen lo que citan.
- "Tenes que cerrar el estadio" [#263, 191 likes, 46.293 views]
- "Golazo esto, testear con el output de la consola siempre fue un delirio" [#426]
- "lo que estan cocinando los muchachos de grok bot no tiene goyete" [#67]
- "belleza" [#97], "Necesito probar esto." [#59]

### 5.4 Pedir feedback o ayuda

En primera persona: qué necesita, de quién (qué gente, con qué problema) y cómo contactarlo, con "por favor" o 🙏.
- "Si usas VLC, Stremio, algún cliente torrent y/o te cuesta encontrar subtítulos en la web; me mandas un DM para invitarte a la beta privada de @subt_is?" [#841, 20 likes, 3.493 views]. Funciona porque nombra al lector y su problema.
- "Estoy trabajando en un linter para optimizar imágenes, necesito feedback y más showcases. / / Si tenes un repositorio con muchas imágenes estáticas por favor escribime!" [#103]
- No pidas likes, emojis ni upvotes. "Les pido por favor unos emojis y opcionalmente unos comments hypeando el plugin en el siguiente PR 👇" [#392] sacó 0 likes.
- No vuelvas a publicar un texto que ya salió.

### 5.5 Posts casuales de una línea

Un pensamiento suelto, sin quote, a veces en minúscula y sin punto.
- "La vida sin aceite de oliva no es vida" [#8]
- "Se cayo GitHub, a ver videitos de messi" [#159]
- "mate + alfajor > ai agent" [#803, 22 likes]

### 5.6 Respuestas

Cortas (la mediana es de 38 caracteres) y cálidas: el nombre o el @, y gracias.
- "Gracias @ferminrp ♥️" [#88]
- "Tremendo, contame como fue después!" [#42]
- Si hay que explicar algo, una o dos frases: "Gracias Jonatan. Si, entiendo que la industria viró a los agentes, pero la gente sigue navegando la web de igual manera." [#46]

## 6. Checklist antes de pasarle un borrador

- [ ] Cada línea la entiende un dev que nunca vio la herramienta. No hay flags, puntajes ni términos internos sin explicar ("--review", "calidad 87/100", "lo que marcó el lint"). Leé cada línea como un frontend que scrollea X desde el celular, y si se tiene que frenar a pensar qué significa, reescribila.
- [ ] Dice qué gana el lector, no cómo funciona por dentro. Un beneficio por post.
- [ ] Si en una frase aparecen un agente y la herramienta, la herramienta va con nombre como sujeto ("el linter guarda una copia"). Sin sujeto, "guarda una copia" se lee como algo que hace el agente.
- [ ] Suena a castellano argentino de verdad, no a traducción ni a folleto: voseo sin tilde, sin ¿ ni ¡, Spanglish de dev, frases que él diría.
- [ ] Arranca con la noticia. No tiene saludo, firma ni hashtags.
- [ ] Si es un anuncio, va con mayúscula y punto. Si es casual, puede ir en minúscula.
- [ ] Tiene un emoji como mucho, al final de una línea, y es de los que usa él.
- [ ] Los números están en dígitos y dicen qué significan.
- [ ] Entra en 280 caracteres como los cuenta X: cada link 23, cada emoji 2, cada salto de línea 1. Su cuenta deja publicar más largo (#49 cuenta 284), así que X no te va a frenar: contalo vos.
- [ ] Si es un post del linter, lleva video o imagen. Lo importante está en el post, y la respuesta lleva solo el comando y el link.
- [ ] Los que ayudaron aparecen con @ en el post, con lo que hizo cada uno.
- [ ] No pide likes, RT ni emojis, y no repite un texto que ya salió.
- [ ] No inventa anécdotas, hitos ni números. Si hace falta una historia suya, queda un hueco marcado para él. Una prueba que está en los registros del proyecto puede ir en primera persona ("Lo probé con 4 agentes"), pero al pasarle el borrador decile quién la corrió y con qué.
- [ ] El slang sale de su lista, y hay una palabra como mucho.
- [ ] Si es en inglés, traduce el sentido, usa contracciones y no tiene adornos, slang ni puteadas.
- [ ] Si es un texto largo para DEV, Hacker News o Reddit, avisale una vez que esos sitios restringen el texto escrito por IA, y que decida él.

## 7. Lo que no va

**Lo que rechazó en borradores:**
- **Muy pulido:** pidió posts más naturales (19 nov 2026).
- **Números o términos sin explicar:** un "calidad 87/100" suelto no le dice nada al que lee (23 nov 2026). Tampoco van frases telegráficas como "con pérdida, local, no toca nada solo".
- **Complicado o poco argentino:** simple, natural y en argentino, para la gente técnica de X, como los frontend devs (23 nov 2026).
- **El mecanismo en vez del efecto** (30 nov 2026): "Si git no puede devolver la foto, guarda el original." no se entendió, y "si un agente comprime una imagen sin commitear, el original queda guardado" tampoco. Lo que funcionó fue decir qué gana el lector, sin el cómo: "si un agente de AI comprime tus imágenes, podes recuperar las originales". Si el detalle hace falta, va explicado como un ejemplo paso a paso, no en el post.

**Lo que cambió al publicar el lanzamiento**, del borrador a #49:
- "hoy lanzo en serio el linter de imágenes 🦌" pasó a "Hoy lanzo un linter de imágenes 🦌". Sacó "en serio" y puso "un" en vez de "el", porque el que lee todavía no lo conoce.
- El borrador iba todo en minúscula y sin punto. Lo pasó a frases con verbo, mayúscula y punto.
- "corre en tu máquina y vos elegis qué achicar" pasó a "Opcionalmente podes optimizar todas las imágenes de tu codebase." La palabra es "optimizar", no "achicar".

**Lo que hicieron borradores de Claude ya publicados, que no hay que repetir:**
- **Explicar un caso borde:** "Si exportas una versión nueva de una foto mientras corre el comando que achica las imágenes, ahora tu export nuevo queda como está." [#10]
- **Paréntesis con una explicación adentro:** "(la página que te muestra cada imagen antes y después)" [#15]. Los paréntesis de él llevan de 1 a 3 palabras: "(+500mil)", "(pre-beta)".
- **Detalle interno en la respuesta:** "También banca nombres de archivo con comas en srcSet, y te avisa si dos imágenes van a pisar el mismo .webp." [#9] sacó 0 likes.

**Lo que en su historial no anduvo:**
- **Abrir con la versión sin decir qué es:** "0.6 is out, necesito feedback 🙏 y más showcases" [#75] sacó 1 like.
- **Texto poético de publicidad:** "La tecnología avanza, la cultura cambia, pero la naturaleza sigue ahí esperando ser escuchada. Y ahora, también vista." [#109] tuvo 801.786 views pero solo 63 likes, 0,08 cada 1.000 views contra una mediana de 6.

**Lo que no hace nunca:**
- ¿ o ¡ al principio de la frase, ni tú ni vosotros.
- Hashtags, "hola" para arrancar, firma o "¡Gracias!" para cerrar.
- "JAJAJA" o "xD".
- posta, copado, groso, quilombo, boludo.
- Emoji en el medio de una frase, o listas con emoji en un anuncio.
- "cc" desparramados (aparece 2 veces en 905 posts, siempre al final).
- Puteadas en un anuncio. Sí las usa en reacciones, sobre todo en inglés.
- "Link:" o "Más info en" antes de un link.
