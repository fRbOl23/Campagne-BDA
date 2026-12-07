// Self-drawing harlequin: the ink outline draws itself, stroke by stroke,
// then watercolour washes it in: drops of pigment land in each area, spread
// over the wet paper with uneven, fingering fronts, stop at the ink lines,
// and dry with darker tide lines where washes meet.
//
// Usage: <div data-harlequin="images/harlequin/"></div>
// The animation starts the first time the element scrolls into view.
// Click it to replay. Add ?harlequin-now to the URL to start immediately.
// With data-harlequin-manual it waits instead for a "harlequin-play" event
// on the element (script.js sends it when the curtains open).
//
// The assets come from tools/harlequin_prep.py (see ../README.md):
//   ink.png    per pixel: the ink, and when the pen reaches it
//   wash.png   per pixel: when the wet pigment reaches it, and how much
//              pigment pools there as it dries
//   color.webp the colours
//   assets.js  the same three, inlined (tools/harlequin_inline.py): used
//              when the page is opened from disk (file://), where WebGL
//              may not read image files
(() => {
  "use strict";

  // Timing, in seconds.
  const DRAW = 5; // the pen drawing every stroke, one after the other
  const WASH_START = 0.3 * DRAW; // the first drops land while the pen is still going
  const WASH_SPAN = 5; // from the first drop landing to the last area filling
  const WET = 0.08; // how long the paint stays wet, as a fraction of WASH_SPAN

  // Look.
  const INK = [0.09, 0.06, 0.1]; // ink colour
  const POOLING = 0.3; // how dark the tide lines get once dry
  const FRONT = 0.2; // how dark pigment gathers at a spreading wet front
  const UNEVEN = 0.16; // how uneven the wash is (lighter / darker patches)
  const GRAIN = 0.07; // paper granulation

  const VERT = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
      gl_Position = vec4(aPos, 0.0, 1.0);
    }`;

  const f = (v) => v.toFixed(4);
  const FRAG = `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uInk;
    uniform sampler2D uWash;
    uniform sampler2D uColor;
    uniform float uAspect; // width / height
    uniform float uPen;    // 0..1: how far the pen has got
    uniform float uWashT;  // 0..1+WET: how far the wash has got

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
                 mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
    }
    float fbm(vec2 p) {
      float s = 0.0, a = 0.5;
      for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
      return s;
    }
    float decode(vec4 c) { return (c.r * 255.0 * 256.0 + c.g * 255.0) / 65535.0; }

    void main() {
      vec4 ink = texture2D(uInk, vUv);
      float inkA = ink.b * clamp((uPen - decode(ink)) / 0.003, 0.0, 1.0);

      vec2 q = vec2(vUv.x, vUv.y / uAspect);
      float patches = fbm(q * 6.0) - 0.5;
      float fringe = fbm(q * 70.0) - 0.5;
      float grain = fbm(q * 240.0) - 0.5;

      vec4 w = texture2D(uWash, vUv);
      float since = uWashT - decode(w) + fringe * 0.008; // ragged wet edge
      float cover = smoothstep(0.0, 0.005, since);
      float wetness = 1.0 - clamp(since / ${f(WET)}, 0.0, 1.0); // 1 = just wet, 0 = dry
      float front = cover * smoothstep(0.6, 1.0, wetness);
      float dry = cover * (1.0 - wetness);

      vec4 col = texture2D(uColor, vUv); // premultiplied by the browser
      vec3 rgb = col.a > 0.0 ? col.rgb / col.a : vec3(0.0);
      rgb *= 1.0 + patches * ${f(2 * UNEVEN)};
      rgb *= 1.0 - ${f(FRONT)} * front;
      rgb *= 1.0 - ${f(POOLING)} * w.b * dry;
      rgb *= 1.0 + grain * ${f(2 * GRAIN)};
      float a = col.a * cover * (0.85 + 0.15 * dry);

      // Ink over the wash (premultiplied output).
      vec3 outRgb = rgb * a * (1.0 - inkA) + vec3(${INK.map(f).join(",")}) * inkA;
      gl_FragColor = vec4(outRgb, a * (1.0 - inkA) + inkA);
    }`;

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`could not load ${src}`));
      img.src = src;
    });
  }

  // The three images as data: URLs, from assets.js (loaded on demand).
  function loadInline(base) {
    return new Promise((resolve) => {
      if (window.HARLEQUIN_ASSETS) return resolve(window.HARLEQUIN_ASSETS);
      const script = document.createElement("script");
      script.src = base + "assets.js";
      script.onload = () => resolve(window.HARLEQUIN_ASSETS || null);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  }

  function texture(gl, unit, img, { data }) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // Data textures store numbers, not colours: no colour management, no premultiply.
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, data ? gl.NONE : gl.BROWSER_DEFAULT_WEBGL);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !data);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  async function mount(el) {
    const base = el.dataset.harlequin || "images/harlequin/";
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Listen straight away: the event may come while the assets still load.
    let play = () => (playWanted = true);
    let playWanted = false;
    el.addEventListener("harlequin-play", () => play());
    const fallback = () => {
      el.innerHTML = "";
      const img = document.createElement("img");
      img.src = base + "final.webp"; // the finished picture
      img.alt = "";
      img.style.width = "100%";
      el.appendChild(img);
    };

    const canvas = document.createElement("canvas");
    canvas.style.display = "block";
    canvas.style.width = "100%";
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) return fallback();

    let ink, wash, color;
    try {
      const inline = location.protocol === "file:" ? await loadInline(base) : null;
      const src = (name) => (inline && inline[name]) || base + name;
      [ink, wash, color] = await Promise.all(["ink.png", "wash.png", "color.webp"].map((n) => loadImage(src(n))));
    } catch (err) {
      console.warn("harlequin:", err);
      return fallback();
    }
    const aspect = ink.naturalWidth / ink.naturalHeight;
    canvas.style.aspectRatio = `${ink.naturalWidth} / ${ink.naturalHeight}`;
    el.appendChild(canvas);

    let prog;
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    } catch (err) {
      console.warn("harlequin:", err);
      canvas.remove();
      return fallback();
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    try {
      texture(gl, 0, ink, { data: true });
      texture(gl, 1, wash, { data: true });
      texture(gl, 2, color, { data: false });
    } catch (err) {
      // e.g. images WebGL may not read (opened from disk without assets.js)
      console.warn("harlequin:", err);
      canvas.remove();
      return fallback();
    }
    const u = (name) => gl.getUniformLocation(prog, name);
    gl.uniform1i(u("uInk"), 0);
    gl.uniform1i(u("uWash"), 1);
    gl.uniform1i(u("uColor"), 2);
    gl.uniform1f(u("uAspect"), aspect);
    const uPen = u("uPen");
    const uWashT = u("uWashT");
    const END = Math.max(DRAW, WASH_START + WASH_SPAN * (1 + WET));

    let elapsed = reduceMotion ? END : 0; // where the animation is (s)
    let startedAt = null;
    let raf = 0;

    function resize() {
      const w = Math.min(ink.naturalWidth, Math.round(el.clientWidth * (window.devicePixelRatio || 1)));
      const h = Math.round(w / aspect);
      if (w > 0 && (canvas.width !== w || canvas.height !== h)) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    }

    function render() {
      const t = elapsed;
      gl.uniform1f(uPen, t >= DRAW ? 1.01 : t / DRAW);
      gl.uniform1f(uWashT, t >= END ? 1 + WET + 0.01 : (t - WASH_START) / WASH_SPAN);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function frame(now) {
      if (startedAt === null) startedAt = now;
      elapsed = (now - startedAt) / 1000;
      render();
      raf = elapsed < END ? requestAnimationFrame(frame) : 0;
    }

    play = () => {
      if (reduceMotion) return;
      cancelAnimationFrame(raf);
      startedAt = null;
      raf = requestAnimationFrame(frame);
    };

    resize();
    render();
    new ResizeObserver(() => {
      resize();
      if (!raf) render();
    }).observe(el);
    el.addEventListener("click", () => play());

    if (playWanted || new URLSearchParams(location.search).has("harlequin-now")) return play();
    if ("harlequinManual" in el.dataset) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          play();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(el);
  }

  document.querySelectorAll("[data-harlequin]").forEach((el) => {
    mount(el).catch((err) => console.warn("harlequin:", err));
  });
})();
