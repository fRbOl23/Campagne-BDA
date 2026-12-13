# Frontend

Plain `index.html` + `styles.css` + `script.js`. No build step, no npm
install, no server: open `index.html` from disk, or put this folder on any
static host. (`../backend` is an optional local file server for it.)

## Files

- `index.html` — all markup.
- `styles.css` — all styling, including the glass nav pill and scroll-reveal transitions.
- `script.js` — the scroll-scrubbed `<canvas>` background, the nav reveal,
  `IntersectionObserver`-based reveal-on-scroll, the team deck and the events
  timeline. The order form is an embedded Google Form.
- `data/team.js`, `data/events.js` — the team and the events (JSON inside a
  script, so the page works from disk too).
- `frames/curtains/` — the curtain animation's webp frame sequence (transparent
  except the curtains, which sit over the paper and the harlequin).
- `harlequin.js` — the self-drawing harlequin (see ../README.md).
- `harlequin.html` — the harlequin alone, for testing (click to replay).
- `images/` — the title, the logo, and the harlequin's assets (built by
  `../tools/harlequin_build.sh`).
- `scene/` — the paper tile and the bunting. `fonts/` — Dancing Script.

Only files the page loads belong here: the server publishes this whole
folder. Working files go in `../sources/`.

## Headless browser testing

`flake.nix` provisions Chromium (via nixpkgs' `playwright-driver`) in the dev
shell and points `PLAYWRIGHT_BROWSERS_PATH` at it, so the `playwright` npm
package can drive a real browser without downloading its own copy. This is
optional tooling for verifying changes — not something the site itself needs:

```sh
nix develop
npm init -y && npm install playwright@1.64.1  # once, in a scratch dir
node -e '
import("playwright").then(async ({ chromium }) => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("http://localhost:8080");
  await page.screenshot({ path: "/tmp/shot.png" });
  await browser.close();
});
'
```

Pin the `playwright` version to whatever `nix eval nixpkgs#playwright-driver.version`
reports, so the driver and browser revisions match. Outside the flake's shell
(or on a system `playwright-driver` doesn't support, e.g. x86_64-darwin), fall
back to `npx playwright install chromium` to fetch a browser the normal way.
