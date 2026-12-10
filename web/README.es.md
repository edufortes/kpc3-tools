# Configuración web del KPC-3 Plus

*[Read in English](README.md)*

Una página web que habla con un TNC **Kantronics KPC-3 Plus** por su puerto
serie, directo desde el navegador (Web Serial API). Lo configura como
digipeater APRS, digipeater de packet, buzón personal (PBBS) o módem KISS, lee
su configuración, hace respaldos y los restaura, pone el reloj, maneja el
control remoto, envía una baliza de prueba y muestra los paquetes que escucha.

**Abrirla en <https://edufortes.github.io/kpc3-tools/?lang=es>.** No hay nada
que instalar.

Esta es una guía breve. La guía completa, con todos los detalles de cada
paso, está en inglés: [README.md](README.md).

![El asistente de configuración, conectado a un TNC](docs/screenshots/es/setup-type.png)

## Idioma

La página está en **inglés y castellano**. Arranca en el idioma del navegador,
y el selector **EN / ES** de arriba lo cambia al instante sin perder lo que hay
en el formulario; la elección queda guardada para la próxima visita. El enlace
con `?lang=es` la abre siempre en castellano.

Los comandos, las respuestas del TNC y los textos de las balizas no se
traducen: van al TNC y salen al aire. Los comentarios de baliza que se
completan solos (`WIDE1-1 Fill-in Digi`, `Wide-area Digi`) y el saludo del
PBBS también quedan en inglés; se pueden cambiar libremente.

## Qué hace falta

- **Navegador**: Chrome, Edge u Opera en una computadora de escritorio
  (Windows, macOS, Linux, ChromeOS). Firefox y Safari no tienen Web Serial; la
  página lo avisa y el asistente igual muestra los comandos que enviaría.
- **Puerto serie**: el DB-25 o DB-9 del TNC, normalmente con un adaptador
  USB-serie. En Linux el usuario necesita acceso al puerto (grupo `uucp` o
  `dialout`).
- **Internet**, solo para el mapa. Sin conexión se escriben la latitud y la
  longitud a mano.

## Uso rápido

1. Abrir la página, elegir los baudios del TNC (9600 si no se sabe: la página
   prueba todos) y apretar **Conectar el TNC**.
2. Elegir el puerto serie. La página encuentra el TNC aunque esté en modo KISS,
   en otra velocidad o recién reseteado, y muestra el modelo, el firmware y el
   MYCALL.
3. Para partir de lo que el TNC ya tiene: **Leer la configuración del TNC**.
   No cambia nada en el TNC.
4. Recorrer los cuatro pasos del asistente y aplicar.

Antes de cualquier configuración completa conviene **descargar un respaldo**:
la página lo ofrece en el último paso.

## El asistente

### 1. Tipo

| Tipo | Para qué | SSID que propone |
|---|---|---|
| Relleno (WIDE1-1) | Digi en una casa o lugar bajo que cubre huecos | `-1` |
| Cobertura amplia | Cerro o torre, `WIDEn-N` con traza | `-2` |
| Digipeater de packet | AX.25 simple, sin APRS (p. ej. hacia Winlink) | `-3` |
| Buzón personal (PBBS) | Mensajes por radio | ninguno |
| TNC KISS | Módem para Dire Wolf, APRX, Xastir, Winlink | sin cambio |

Al elegir el tipo se completan el SSID, el símbolo y el comentario de la
baliza. Solo se reemplaza lo que todavía tiene el valor propuesto por el tipo
anterior: lo que se escribió a mano queda.

### 2. Estación

Indicativo, alias, rutas a cortar (`WIDE3-3`, `WIDE3-2`), `DWAIT`, `UIDUPE`,
detección de portadora, `TXDELAY`, los datos del PBBS y el control remoto
opcional (`MYREMOTE` y la contraseña `RTEXT`). La contraseña nunca se guarda
ni se muestra.

### 3. Balizas

![Las cuatro balizas en el mapa](docs/screenshots/es/setup-beacon.png)

El TNC tiene cuatro balizas (`LT 1` a `LT 4`), cada una con su ruta e
intervalo:

- **Baliza 1**: la posición de esta estación.
- **Balizas 2 a 4**: cada una puede ser un **objeto** (un lugar o una cosa con
  su propia posición), un **repetidor** (objeto de repetidora de voz con
  frecuencia, tono, desplazamiento y alcance en el formato de frecuencias APRS,
  p. ej. `146.940MHz T088 -060 R40k`) o un **texto de estado** (hasta 62
  caracteres, sin posición).

Un clic en el mapa ubica la baliza elegida en "Un clic en el mapa ubica". El
botón de símbolo abre el selector: símbolos comunes con nombre y las tablas
primaria y alternativa completas, con carácter superpuesto. Cada baliza muestra
cómo se transmite; el TNC acepta hasta 127 caracteres.

### 4. Revisar y aplicar

![Resumen antes de aplicar](docs/screenshots/es/setup-review.png)

- **Configuración completa**: vuelve el TNC a fábrica (`RESTORE DEFAULT`) y lo
  configura desde cero. Borra la configuración actual y los mensajes del PBBS.
- **Actualizar solo las balizas**: sin reinicio, envía las cuatro balizas (las
  que no se usan se borran) y deja todo lo demás como está.

A la derecha se ven siempre los comandos exactos que se van a enviar.

## Terminal y monitor

Una terminal para escribir comandos al TNC y, con `MONITOR ON`, la lista de
estaciones escuchadas. Una ruta con `*` pasó por un digipeater.

## Respaldo, reloj y baliza

![Herramientas](docs/screenshots/es/tools.png)

- **Transmitir baliza ahora**: envía una vez la baliza 1 a 4 guardada en el
  TNC, para comprobar que llega a la red (por ejemplo en aprs.fi).
- **Control remoto**: activar, cambiar o desactivar `MYREMOTE` y `RTEXT` sin
  volver a fábrica (el TNC se reinicia solo cuando cambia `MYREMOTE`).
- **Respaldo**: guarda toda la configuración en un archivo de texto, con el
  mismo formato que `kpc3-backup.py`. Incluye la contraseña remota si hay una:
  guardarlo en privado.
- **Restaurar un respaldo**: vuelve a fábrica y carga solo los parámetros que
  difieren de los de fábrica; después vuelve a leer el TNC y avisa si algo no
  quedó igual.
- **Reloj**: lee el reloj del TNC y lo pone con la hora de esta computadora
  (local o UTC).

## Contraseñas y privacidad

Nada sale de la computadora salvo los mosaicos del mapa. La contraseña del
control remoto nunca se guarda en el navegador ni aparece en pantalla o en el
registro. Como la radioafición no puede cifrar, cada ingreso remoto envía parte
de la contraseña sin cifrar: conviene una de 40 o más caracteres al azar.
