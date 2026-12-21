# Tally

Habits, goals, to-dos, stats and your Google Calendar agenda on one page.
A plain web app (no build step) that installs on a phone like an app and syncs between devices.

Without any setup it already works, but saves in one browser only.
The steps below put it online and turn on sync and the calendar. Everything used is free.

## 1. Put it online (GitHub Pages)

1. Create a new repository on GitHub (private repos need a paid plan for Pages; public is fine, the code holds no secrets).
2. Push these files to it.
3. Repository **Settings → Pages → Deploy from a branch → `main` / root**.
4. After a minute the app is at `https://<your-username>.github.io/<repo>/`. This is **your app URL**.

## 2. Create the database (Supabase)

1. Make a project at <https://supabase.com>.
2. **SQL Editor** → paste the contents of `schema.sql` → Run.
3. **Project Settings → API**: copy the *Project URL* and the *anon public* key into `config.js`.
4. **Authentication → URL Configuration**: set *Site URL* to your app URL and add it to *Redirect URLs*.

## 3. Google sign-in and calendar

1. In <https://console.cloud.google.com> create a project and enable the **Google Calendar API**.
2. **OAuth consent screen**: External, add the scope `.../auth/calendar.readonly`, and add your own Google address under *Test users*.
3. **Credentials → Create OAuth client ID → Web application**. As *Authorized redirect URI* use the callback URL shown in Supabase under **Authentication → Providers → Google**.
4. Paste the client ID and client secret into that same Supabase Google provider screen and enable it.

Commit the changed `config.js`, wait for Pages to update, open the app and press **Sign in to sync**.

## 4. Install on your phone

Open your app URL on the phone, then:

- **Android (Chrome):** menu → *Add to Home screen* / *Install app*.
- **iPhone (Safari):** Share → *Add to Home Screen*.

## Good to know

- Google access for the agenda lasts about an hour at a time. When it runs out the last loaded agenda stays visible and a *Reconnect Google Calendar* button appears.
- The agenda is read-only and shows the next 7 days of the calendars you have ticked in Google Calendar.
- Changes made offline are kept on the device and sent when you are online again. If the same item was edited on two devices, the latest edit wins.
- To try it locally: `python3 -m http.server 8765` in this folder, then open <http://localhost:8765>.
