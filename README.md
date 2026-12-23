# Lists

A tiny, minimal list app for getting thoughts down fast. Install it to your home screen and it runs like a native app, even offline.

**Live:** https://danyols.github.io/lists/ · App: https://danyols.github.io/lists/app/

Deployed with GitHub Pages from the `main` branch. Every push to `main` goes live in a minute or two.

- **Add** – tap anywhere on the list and start typing. Press return for the next item; return on an empty line closes the keyboard.
- **Sub-items** – tap the faint circle on the new-item line (or press Tab, or start with "- ") to add an item under the one above. Checking off an item checks off its sub-items. Return on an empty sub-item line goes back out a level.
- **Move** – press and hold an item, then drag it up or down (with a mouse, just drag). Its sub-items come along. Drag right to make it a sub-item, left to move it back out. Dropping an item between sub-items makes it one of them.
- **Insert, edit, delete** – press and hold an item and let go to open its menu (on a computer, right-click or use the ••• that appears on hover): Add item below, Add sub-item, Edit, Delete, and arrows that move it without dragging.
- **Voice** – tap the mic on the new-item line and speak. "Eggs, milk and bread" or "add sunscreen then towels" adds each one as its own item, with Undo. It uses the browser's built-in speech recognition, so it splits on commas, "and" and "then"; an item like "mac and cheese" gets split in two.
- **Offline** – the app and your lists are stored on the device, so it opens and works with no connection. With sync on, changes upload when you're back online.
- **Strike through** – tap an item. Tap the × on a struck item to remove it.
- **Switch lists** – swipe left or right. Swipe past the last list to start a new one. If you leave a new list without writing anything, it's removed automatically. On a computer, use the arrows at the screen edges, the ← → keys, or the dots.
- **All lists** – tap the square button with the count, or pinch in. Tap a card to open it. Swipe a card sideways (or tap ×) to delete it, with Undo. Pinch out to go back.
- **Account** – **Sign in** is at the top of every list. Once you're signed in it becomes a cloud icon, which shows sync status and **Sign out**.
- **Appearance** – the button at the top right cycles Auto / Light / Dark.
- **List options (•••)** – Show on lock screen, Clear completed, Delete list, Export all lists, Import lists.
- **Export and import** – Export saves every list to one file (on a phone, through the share sheet). Import adds the lists from that file. It never changes or replaces lists you already have, skips exact copies, and can be undone. Without sync, your lists exist only in this browser, so export now and then.
- **Accessibility** – works with a keyboard and is labelled for screen readers. Pinch out to zoom. On a keyboard: Tab to an item, Space checks it off, Alt+↑/↓ moves it, Ctrl/Cmd+Z undoes a delete.

Your lists are saved on the device. If sync is set up (below), people can sign in with their email to see their lists on every device.

## Install on iPhone
1. Open https://danyols.github.io/lists/app/ in Safari.
2. Tap Share → **Add to Home Screen**.

## Open from the lock screen
iOS doesn't let web apps add their own widgets, but Shortcuts can:
1. In **Shortcuts**, create a shortcut with the action **Open URLs** and paste the app URL (`https://danyols.github.io/lists/app/`). Add `#add` at the end to open straight to typing.
2. Long-press the lock screen → **Customize** → Lock Screen → tap the widget area → **Shortcuts** → pick that shortcut.

URL shortcuts: `#add` opens ready to type, `#all` opens the list overview.

## Lock screen and home screen widget (iPhone)

iPhone only allows widgets from installed apps, so this uses the free [Scriptable](https://scriptable.app) app.

1. Turn on sync in Lists (the widget reads from your account).
2. In a list, open **•••** → **Show on lock screen** → **Copy script**.
3. In Scriptable, tap **+**, paste, and name it **Lists**.
4. Press and hold the lock screen → **Customize** → **Lock Screen** → tap the widget area → **Scriptable**. Tap the widget and set **Script** to **Lists**. It works on the home screen too.

It shows the items you haven't checked off. To show a different list, type its name in the widget's **Parameter**. It refreshes about every 15 minutes (iOS decides exactly when), and shows the last copy when there's no connection. Tapping it opens Lists in Safari.

The script holds a long random secret that can only *read* your lists (`widget_tokens` table and `widget_lists` function in `supabase/widget.sql`). **Turn off lock screen widgets** in the cloud menu deletes every secret, which stops all of them.

## Speed
- About 26 KB to open (compressed). The sync library (57 KB more) loads only for people who are signed in or open the sign-in screen.
- After the first visit the app opens from a copy saved on the device, then checks for a newer version in the background.

When releasing a change to anything in `app/`, raise the number in `app/sw.js`.

## Run locally
```
python3 -m http.server
```
Then open http://localhost:8000 (landing page) or http://localhost:8000/app/ (the app).

## Tests
```
npm install
npx playwright install chromium
npm test
```
They run the real app in a browser: touch, mouse and keyboard, sync between two devices (with a stand-in for Supabase), offline, export and import, the widget script, accessibility checks ([axe](https://github.com/dequelabs/axe-core)), and limits on download size and speed. GitHub runs them on every push. The app itself needs none of this; it has no build step.

## Sync across devices (optional)

Sync uses [Supabase](https://supabase.com) for the database and email sign-in. Until it's set up, the app works without accounts and the sign-in button is hidden.

**How it works**
- People tap **Sign in** at the top of any list: they enter their email and get an email. There are no passwords.
  They can type the 6-digit code from it, or paste the sign-in link from it into the app. Clicking the link also works on a computer.
  On iPhone, tapping the link would open Safari, which keeps its storage separate from the home-screen app, so copy the link and paste it into the app instead.
- Each device (and each browser) signs in separately, once. The emailed link signs in whichever browser it's opened in.
- Each device keeps a full copy, so the app stays instant and works offline. Changes upload in the background, and other devices get them live (or the next time the app is opened).
- Each list is one row in the `lists` table. If the same list is edited on two devices while both are offline, the newer edit wins.
- On sign-in, if the device has lists from while it was signed out, the app asks before adding them to the account ("Don't add" removes them from the device, with Undo). Nothing uploads until they choose. Signing out removes lists from the device; they stay in the account.

**Where data is stored**
- Email addresses: Supabase Auth, in your Supabase project.
- Lists: the `lists` table in your project's Postgres database (`supabase/schema.sql`).
- Row-level security means a signed-in person can only read and write their own rows.
  It is **not** end-to-end encrypted: whoever owns the Supabase project can see the data in the dashboard.

**Setup**
1. Create a free project at supabase.com and pick a region near your users.
2. **SQL Editor** → paste `supabase/schema.sql` → **Run**.
3. **Authentication → URL Configuration**: set **Site URL** to `https://danyols.github.io/lists/app/`, and add the same address under **Redirect URLs**. This is where the emailed sign-in link sends people.
4. Optional, for 6-digit codes. Supabase only lets you edit templates after step 5. **Authentication → Emails → Templates**: in both **Magic link** and **Confirm signup**, make the email show the code, for example:
   `<h2>Your Lists code</h2><p>{{ .Token }}</p>`
5. **Authentication → Emails → SMTP settings**: connect an email service (for example Resend or Postmark). Supabase's built-in sender only delivers to your own team's addresses and is heavily rate-limited, so other people won't get codes without this.
6. **Project Settings → API**: copy the **Project URL** and the **anon / publishable key** into `app/config.js`. That key is safe to publish; never put the `service_role` / secret key in the app.

Free tier notes: projects pause after a week with no activity (unpause in the dashboard), and the database holds 500 MB, which is a very large number of lists.

## Roadmap
- Reminders (push notifications for home-screen web apps, iOS 16.4+, needs a small server to schedule them)
