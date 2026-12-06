# Lists

A tiny, minimal list app for getting thoughts down fast. Install it to your home screen and it runs like a native app, even offline.

- **Add** – tap anywhere on the list and start typing. Press return for the next item; return on an empty line closes the keyboard.
- **Strike through** – tap an item. Tap the × on a struck item to remove it.
- **Switch lists** – swipe left or right. Swipe past the last list to start a new one.
- **All lists** – tap the square button with the count, or pinch in. Tap a card to open it. Swipe a card sideways (or tap ×) to delete it, with Undo. Pinch out to go back.
- **Appearance** – the button at the top right cycles Auto / Light / Dark.
- **List options (•••)** – Clear completed, Delete list.

Your lists are saved on the device (localStorage). Nothing is sent anywhere.

## Install on iPhone
1. Open the site in Safari.
2. Tap Share → **Add to Home Screen**.

## Open from the lock screen
iOS doesn't let web apps add their own widgets, but Shortcuts can:
1. In **Shortcuts**, create a shortcut with the action **Open URLs** and paste the app URL (`https://danyols.github.io/lists/app/`). Add `#add` at the end to open straight to typing.
2. Long-press the lock screen → **Customize** → Lock Screen → tap the widget area → **Shortcuts** → pick that shortcut.

URL shortcuts: `#add` opens ready to type, `#all` opens the list overview.

## Run locally
```
python3 -m http.server
```
Then open http://localhost:8000 (landing page) or http://localhost:8000/app/ (the app).

## Roadmap
- Reminders (push notifications for home-screen web apps, iOS 16.4+, needs a small server to schedule them)
- Sync between devices
