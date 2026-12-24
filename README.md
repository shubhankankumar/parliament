# Inside Sansad

A 3D walk through India's two houses of Parliament, the Lok Sabha and the Rajya Sabha, with every sitting member in a seat.

Live at https://parliament.pages.dev

## What you can do on the site

- Switch between the Lok Sabha (543 seats) and the Rajya Sabha (245 seats).
- Type a member's name and the camera flies to them. Type a state and every member from that state gets marked.
- Click anyone in the chamber to see their party, state, constituency and official photo.
- Jump between camera views with the number keys, or press T for a tour where the camera moves on its own. Press S for sound and Esc to close a member card.
- Share a link to one member. The address carries it, for example `?house=rs&member=rs1929`.

## How it works

There is no server and no build step. The site is a folder of plain files: one HTML page, one JavaScript file, some CSS, two 3D body models and a `data` folder.

When you open the page, the browser:

1. loads three.js (a 3D drawing library) from a CDN,
2. reads the member list for the chosen house from `data/ls.json` or `data/rs.json`,
3. draws the chamber in code: the curved benches, desks, the presiding officer's chair, and one figure per member.

Every figure starts from the same two base bodies, one man and one woman. Each one is tinted with skin, hair and clothing colours that were measured from that member's official photo ahead of time, so the page never has to process photos while you wait. A small framed photo sits on each desk, and the member card shows a larger one.

## Where things live

| Path | What it is |
| --- | --- |
| `index.html` | The page. Loads three.js through an import map and then `app.js`. |
| `app.js` | Everything that moves: building the chamber, seating members, camera, search, member card, sound. |
| `style.css`, `base.css`, `tokens.css` | Layout and colours. `tokens.css` holds the shared colour and spacing values. |
| `data/ls.json`, `data/rs.json` | One record per member: name, party, state, constituency, terms, and the colours used to tint their figure. |
| `data/*-people.webp` | One image per house with every member's face packed into a grid. The desk photos read from it. |
| `data/faces/` | One small portrait per member, used on the member card and the big screens. |
| `models/` | The two base bodies (`man.glb`, `woman.glb`). |
| `tools/` | Scripts run on a developer's machine, never on the site. |
| `_headers`, `_redirects` | Cloudflare Pages settings: security headers, and redirects that keep `tools/` off the public site. |
| `404.html` | The page shown for a wrong address. |

## Where the data comes from

The site does not call any API while you browse. sansad.in does not let other websites load its photos, and depending on a government server staying fast for every visitor is a bad idea anyway. So the data is pulled once, on a developer's machine, and committed here.

`tools/build_data.py` does that pull. It:

1. asks the public sansad.in API for the sitting members of both houses,
2. keeps only public fields (no phone numbers, emails or home addresses),
3. downloads each official photo, finds the face, and crops it,
4. measures skin, hair and clothing colour from the photo,
5. writes `data/*.json`, the face grids and `data/faces/`.

Run it again when membership changes, after a by-election or a Rajya Sabha retirement round:

```
pip install pillow opencv-python-headless numpy
python -I tools/build_data.py
```

Two things are typed by hand in `app.js` and need a person to update them: which parties sit with which alliance, and the name of the Rajya Sabha Chairman (who is not in the member feed). Both are marked with a `shortcut:` comment.

## Keeping it fast on a cheap laptop

Drawing about 800 people in a browser is heavy. The target was a normal laptop with integrated graphics, and these choices got the Lok Sabha from 3 to 6 frames a second up to about 50:

- Only the 40 members nearest the camera get full detail. Everyone else uses a lighter body and head, made once when the page loads.
- People use flat, matte materials and cast no shadows.
- The body models were slimmed with `tools/slim_glb.py`, which drops textures and an animation the site never uses. The first load is about 4 MB.

If you change the shaders, test on integrated AMD graphics in Chrome on Windows. A shader feature called `flat` runs about four times slower there, so the code avoids it.

## Run it on your own machine

Any static file server works. With Python:

```
python -m http.server 8000
```

Then open http://localhost:8000. If an edit to `app.js` does not show up, do a hard reload (Ctrl+Shift+R), because the browser caches it.

## How it goes live

The site is hosted on Cloudflare Pages, connected to this repository. Every push to `main` publishes a new version in about a minute. There is no build command; Cloudflare serves the repository folder as it is.

## Security

The site has no logins, no cookies and no forms that send data anywhere. It does count visitors, on the server: each visit to the page records a country and a scrambled ID made from the IP address and browser name. The raw IP address is never stored, nothing is added to the page, and Cloudflare deletes the records after three months. That removes most of what an attacker would go after. For what is left:

- **Only known scripts can run.** The `Content-Security-Policy` header in `_headers` allows scripts from this site, from one pinned three.js version on the CDN, and the single inline import map, matched by its hash. Injected scripts, inline event handlers and `eval` are all blocked by the browser.
- **The CDN cannot swap the code.** Every three.js file has an integrity hash in the import map. If the CDN ever served a changed file, the browser would refuse to run it.
- **Data is shown as text, never as HTML.** Names, parties and states go into the page with `textContent`, so a strange value in the data cannot turn into code.
- **The address bar can only pick, not inject.** `?house=` accepts `ls` or `rs`, and `?member=` is only compared against the IDs already in the data.
- **The page cannot be framed** by another site, which stops clickjacking.
- **The build script only downloads photos from hosts on a fixed list**, over HTTPS, and checks the shape of every member ID before writing files.

Two traps for anyone editing:

- If you change the import map in `index.html`, run `python -I tools/csp_hash.py` and put the new hash into `_headers`. Otherwise the browser blocks the import map and the page stays blank.
- If you move to a newer three.js, recompute the integrity hash of every file in the import map and update the version in the `script-src` rule.

Found a security problem? Please open a private report from the Security tab of this repository instead of a public issue.

## Known limits

- The seating is a simulation, grouped by alliance with the ruling side on the presiding officer's right. It is not the official seat chart.
- No turbans, caps, beards or moustaches yet. A few hair colours read from photos are wrong.
- Alliance membership is maintained by hand and can fall behind the news.
- It needs WebGL. Very old phones will struggle.

## Credits

- Member names, details and photos: Parliament of India, [sansad.in](https://sansad.in).
- 3D drawing: [three.js](https://threejs.org) (MIT licence). The two body models come from the three.js examples.
- Fonts: Boska from Fontshare, Geist from Google Fonts.
