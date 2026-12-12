# Screen preview

Renders a shared screen in a browser without the backend, so a design change can
be looked at (and screenshotted) on its own.

```
node preview/build.mjs
python3 -m http.server 8787 --bind 127.0.0.1
google-chrome --headless=new --window-size=1366,768 \
  --screenshot=out.png http://127.0.0.1:8787/preview/index.html
```

`bundle.js` is generated and ignored. The session-permissions hook is stubbed
because permissions come from the API; everything else is the real component,
the real store slices and the real stylesheets, in Arabic and RTL.
