# Guía Rápida: Publicar Control de Cuentas (PWA + Nube Gratis)

Esta carpeta contiene una **aplicación web progresiva (PWA)** lista para publicar gratis en internet y usarla tanto en tu **celular** (instalada como app) como en tu **PC**, con sincronización en tiempo real mediante **Supabase** (plan gratuito).

## Estructura del proyecto

- `index.html` — Interfaz principal móvil y escritorio
- `styles.css` — Diseño responsivo con modo claro y oscuro automático
- `app.js` — Lógica de clientes, WhatsApp, recordatorios (2 días antes), calendario `.ics`, modo offline y sincronización con Supabase
- `config.js` — Archivo opcional para pegar tu `SUPABASE_URL` y `SUPABASE_ANON_KEY` una sola vez
- `manifest.json` — Configuración de app instalable (nombre, colores e íconos)
- `sw.js` — Service Worker para funcionar sin internet y cargar al instante
- `icons/` — Íconos PNG (`192x192`, `512x512`, maskable y `apple-touch-icon`)
- `supabase/schema.sql` — Tablas, seguridad por usuario (RLS) y sincronización en tiempo real

---

## Paso 1: Crear tu base de datos gratis en Supabase (2 minutos)

1. Crea una cuenta gratuita en [supabase.com](https://supabase.com) y haz clic en **New Project**.
2. Elige un nombre (ej. `control-cuentas`), una contraseña para la base de datos y la región más cercana.
3. Cuando el proyecto esté listo, ve al menú lateral → **SQL Editor** → **New query**.
4. Copia y pega todo el contenido de **`supabase/schema.sql`** y pulsa **Run**.
   - Esto crea las tablas `accounts` y `user_settings`, activa seguridad privada para que solo tú veas tus clientes, y habilita sincronización en tiempo real.
5. Ve a **Project Settings** → **API** y copia:
   - **Project URL** (ej. `https://xxxxxx.supabase.co`)
   - **anon / public key** (o publishable key)

> **Nota de seguridad:** La clave `anon`/`public` está diseñada para ir en la app web; tus datos quedan protegidos por tu correo, contraseña y las políticas RLS de `schema.sql`.

---

## Paso 2: Conectar la app con Supabase

Tienes dos formas (elige la que prefieras):

- **Opción A (recomendada — se conecta sola en todos tus dispositivos):**
  Abre **`config.js`** y pega tus datos:
  ```js
  window.APP_CONFIG = {
    SUPABASE_URL: 'https://tu-proyecto.supabase.co',
    SUPABASE_ANON_KEY: 'tu-clave-anon-aqui'
  };
  ```
- **Opción B (sin editar archivos):**
  Publica la carpeta tal cual y pega la URL y la Key desde el botón **Opciones → Sincronización en la nube** dentro de la app.

---

## Paso 3: Publicarla gratis en internet (HTTPS)

> Las PWA requieren **HTTPS** para poder instalarse en el celular. Cualquiera de estas opciones es gratuita y te da HTTPS automático:

### Opción más fácil: Netlify Drop
1. Entra a [app.netlify.com/drop](https://app.netlify.com/drop) (crea cuenta gratis para conservar el enlace).
2. Arrastra la carpeta **`control-cuentas-pwa`** completa (o el archivo `control-cuentas-pwa.zip`).
3. ¡Listo! Te dará una dirección tipo `https://tu-app.netlify.app`.

### Alternativa: Vercel o GitHub Pages
- **Vercel:** sube el proyecto a un repositorio de GitHub e impórtalo en [vercel.com](https://vercel.com) (sin comando de build, directorio raíz `./`).
- **GitHub Pages:** sube los archivos a un repositorio, ve a **Settings → Pages → Deploy from branch (`main`, `/root`)**.

---

## Paso 4: Instalarla en tu celular y PC

- **Android (Chrome):** abre tu enlace HTTPS y toca el botón **Instalar** del banner superior (o menú `⋮` → **Instalar aplicación** / **Agregar a la pantalla principal**).
- **iPhone (Safari):** abre tu enlace HTTPS, toca el ícono **Compartir** y elige **Agregar a inicio**.
- **PC (Chrome / Edge):** abre tu enlace y haz clic en el ícono de instalación en la barra de direcciones.

Una vez instalada, crea tu usuario con tu correo y contraseña (y si quieres que nadie más pueda crear cuentas en tu proyecto de Supabase, puedes desactivar *Allow new users to sign up* en **Supabase → Authentication → Providers → Email** después de crear tu usuario).

---

## Cómo funcionan los recordatorios (2 días antes)

1. **Dentro de la app:** cada cuenta calcula automáticamente el aviso `2 días antes` del vencimiento, aparece arriba en **Por avisar (≤ 2 días)** y el botón verde abre **WhatsApp** con el mensaje pre-llenado.
2. **Alarma real en el celular (incluso con la app cerrada):** pulsa el botón **Alerta / Calendario** en una cuenta (o el ícono de calendario arriba para todas) y abre el archivo `.ics` descargado. Se añadirá una alarma **2 días antes a las 9:00 AM** en Google Calendar, Apple Calendar u Outlook.
3. **Avisos del navegador:** en **Opciones → Activar avisos del navegador** recibirás una notificación diaria al abrir la app si tienes clientes pendientes.
