# Bench Studies

Working machines rebuilt in code and put on a test bench that runs in the browser.
Live at <https://papayiw-git.github.io/>.

| URL | Page |
|---|---|
| `/` | All sheets |
| `/iron-buffalo/` | Sheet 01: the single-cylinder, hopper-cooled diesel of the Thai walking tractor |

Each sheet lives in its own folder named after the machine, with no build step: plain
HTML, CSS and ES modules, with Three.js loaded from jsDelivr. Shared paper, ink and type
are in `assets/base.css`.

Run locally with any static server from this folder, for example:

```bash
python -m http.server 8765 --bind 127.0.0.1
```

Dimensions marked as typical of a type are just that; every other figure on a sheet comes
from a simple model running in the browser. Independent studies, not tied to any
manufacturer.
