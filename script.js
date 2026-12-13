(() => {
  "use strict";

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );
  }

  // ---------- Scene: curtains → stage → fall into the painted world ----------

  // The scroll story, top to bottom:
  //   1. closed curtains + title card  (title fades as they start to part)
  //   2. curtains open onto a sheet of paper where the harlequin draws
  //      itself; the pitch appears on stage and the nav fades in (curtains sway)
  //   3. the fall: the camera zooms into the pitch, past the curtains, and a
  //      deck of cards comes out of it (click it to meet the team)
  //   4. the world: content scrolls over it while the camera pans across
  //      the paper, layers moving at different speeds for depth;
  //      foreground bits (bunting, confetti) pass *in front* of the content

  // Keep in sync with the files in frames/curtains (currently 0020.webp..0090.webp).
  // They're the curtains alone on a transparent background, rendered from
  // model/curtains.blend with the floor plane hidden from the camera.
  const FRAME_DIR = "frames/curtains";
  const FRAME_START = 20;
  const FRAME_COUNT = 71;
  // First frame where the curtains actually part. The frames before it are
  // nearly identical, so they're squeezed into the first CLOSED_SHARE of the
  // scroll instead of making the first quarter of it feel dead.
  const CURTAIN_OPEN_FRAME = 38;
  const CLOSED_SHARE = 0.12;

  // Source frame size, and the upper band of the opening in the last frame
  // (the opening runs x 71–1209, from y 165 down to the bottom): the camera
  // flies through its centre. Re-measure if you re-render the frames.
  const SRC_W = 1280;
  const SRC_H = 720;
  const STAGE_OPENING = { x: 100, y: 172, w: 1080, h: 216 };
  // Where the pitch card sits on stage: where the harlequin's finger points.
  // FINGER is the fingertip, KNEE_TOP the top of the raised knee, as
  // fractions of the drawing (images/harlequin/ink.png); the card goes right
  // of the fingertip, above the knee. If that leaves too little room (narrow
  // screens), it goes across the bottom of the screen instead, on a wash of
  // paper (.stage-content.is-narrow).
  const FINGER = { x: 0.576, y: 0.326 };
  const KNEE_TOP = 0.52;
  const PITCH_GAP = 0.02; // space between fingertip and card, in viewport widths
  const PITCH_MIN_W = 300; // px

  // The world behind the curtains: its size in "art" pixels (the layers are
  // laid out in % of it, see .harlequin-stage in styles.css). CAMERA_ZOOM > 1
  // crops in so there's room to pan even on wide screens.
  const ART_W = 2600;
  const ART_H = 1400;
  const CAMERA_ZOOM = 1.1;

  // The harlequin starts drawing itself once the curtains are this far open
  // (0–1 through the curtain animation).
  const HARLEQUIN_START = 0.3;

  // Fake 3D: the layers (paper, harlequin, curtains) shift with the mouse in
  // proportion to their depth, so the scene reads as stacked planes.
  const POINTER_SHIFT = 9; // px at depth 1
  const CURTAIN_DEPTH = 2; // the curtains are the nearest layer
  const PAPER_DEPTH = 0.4; // the paper (scene background) is the farthest
  const POINTER_EASE = 0.08; // how quickly the layers follow the mouse (0–1)
  const PAPER_TILE = 900; // px, the paper tile's width (as in .scene in styles.css)

  // Timeline. Progress ranges are 0–1 through the curtain animation; "vh"
  // ranges are in viewport heights scrolled past it (through .stage-slot).
  const NAV_REVEAL = [0.8, 0.98]; // progress
  const STAGE_IN = [0.8, 1]; // progress
  const FALL = [0.25, 1.0]; // vh
  const PITCH_ZOOM = 2.5; // how far the camera zooms into the pitch during the fall
  const PITCH_OUT = [0.15, 0.55]; // fall: the pitch fades as it grows
  const DECK_IN = [0.45, 1]; // fall: the deck comes out of it
  const FALL_CURTAIN_ZOOM = 6; // how much the curtains grow as we fly through
  const FALL_WORLD_FROM = 0.8; // world scale while still behind the curtains
  const EDGE_PADDING = 0.03; // extra scale on near layers so their edges never show

  // Breeze: once the curtains are fully open, they keep swaying on their own
  // (time-driven, not scroll-driven) by drifting back through the last few
  // frames and returning. Two overlapping rhythms so it feels like irregular
  // gusts rather than a metronome.
  const BREEZE_FRAMES = 6; // how many frames back from the last one a gust reaches
  const BREEZE_PERIODS = [5200, 2300]; // ms
  const BREEZE_WEIGHTS = [0.75, 0.25]; // must sum to 1
  const CONFETTI_COUNT = 36;
  const CONFETTI_COLORS = ["#e63946", "#f5c04a", "#4fb3a9", "#f497b6", "#7cc6e8", "#fff4e0"];
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const frameUrls = Array.from(
    { length: FRAME_COUNT },
    (_, i) => `${FRAME_DIR}/${String(FRAME_START + i).padStart(4, "0")}.webp`
  );

  const canvas = document.getElementById("sceneCanvas");
  const ctx = canvas.getContext("2d");
  const loadingEl = document.getElementById("sceneLoading");
  const loadPctEl = document.getElementById("loadPct");
  const navPill = document.getElementById("navPill");
  const introEl = document.getElementById("intro");
  const stageSlot = document.getElementById("top");
  const titleCard = document.getElementById("titleCard");
  const stageContent = document.getElementById("stageContent");
  const world = document.getElementById("world");
  const veil = document.getElementById("sceneVeil");
  const front = document.getElementById("sceneFront");
  const bunting = document.getElementById("bunting");
  const harlequin = document.getElementById("harlequin");
  const stageCard = stageContent.querySelector(".stage-card");
  const deckStage = document.getElementById("deckStage");
  const sceneEl = document.querySelector(".scene");
  const layers = Array.from(world.querySelectorAll(".layer"), (el) => ({
    el,
    depth: Number(el.dataset.depth) || 1,
  }));

  const images = new Array(frameUrls.length);
  let loadedCount = 0;
  let framePos = -1; // fractional frame index; in-between values crossfade
  let breezeStart = null;
  let worldW = 0;
  let worldH = 0;
  let opening = { left: 0, right: 0, top: 0, bottom: 0, cx: 0, cy: 0 }; // on screen
  let harlequinStarted = false;
  let pitchBox = { x: 0, y: 0, w: 0, h: 0 }; // where placePitch() last put it
  // The zoom into the pitch: where it was when the fall began (see zoomStart).
  let zoomFrom = null;
  const NO_ZOOM = { z: 1, x: 0, y: 0 };
  const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 }; // -1..1 from the centre

  // "cover" fit: scale so the frame fills the viewport, cropping the overflow.
  function coverFit(width, height) {
    const scale = Math.max(width / SRC_W, height / SRC_H);
    return { scale, offsetX: (width - SRC_W * scale) / 2, offsetY: (height - SRC_H * scale) / 2 };
  }

  // 0 → 1 as value goes from range[0] to range[1].
  function ramp(value, [from, to]) {
    return clamp((value - from) / (to - from), 0, 1);
  }

  function easeInOut(t) {
    return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
  }

  function isReady(img) {
    return img && img.complete && img.naturalWidth;
  }

  // --- curtains (canvas) ---

  function drawFrame(position) {
    const index = Math.floor(position);
    const blend = position - index;
    const img = images[index];
    const next = images[Math.min(index + 1, FRAME_COUNT - 1)];
    if (!isReady(img)) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }

    // The opening is transparent in the frames, so the world shows through.
    const { scale, offsetX, offsetY } = coverFit(width, height);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY);
    ctx.clearRect(0, 0, SRC_W, SRC_H);
    ctx.drawImage(img, 0, 0, SRC_W, SRC_H);
    if (blend > 0.01 && isReady(next)) {
      ctx.globalAlpha = blend;
      ctx.drawImage(next, 0, 0, SRC_W, SRC_H);
      ctx.globalAlpha = 1;
    }
  }

  function render(position) {
    if (Math.abs(position - framePos) < 0.01) return;
    framePos = position;
    drawFrame(framePos);
  }

  function breezeTick(now) {
    if (breezeStart === null) return;
    if (breezeStart === 0) breezeStart = now;
    const t = now - breezeStart;
    // Each term goes 0 → 1 → 0 and starts at 0, so the sway begins exactly
    // on the last frame (no jump when the scroll animation hands over).
    const gust = BREEZE_PERIODS.reduce(
      (sum, period, i) => sum + BREEZE_WEIGHTS[i] * (1 - Math.cos((2 * Math.PI * t) / period)) / 2,
      0
    );
    render(FRAME_COUNT - 1 - gust * BREEZE_FRAMES);
    requestAnimationFrame(breezeTick);
  }

  function setBreeze(on) {
    if (reduceMotion) return;
    if (on && breezeStart === null) {
      breezeStart = 0; // set to the first rAF timestamp
      requestAnimationFrame(breezeTick);
    } else if (!on) {
      breezeStart = null;
    }
  }

  function frameForProgress(progress) {
    const closedFrames = CURTAIN_OPEN_FRAME - FRAME_START;
    if (progress < CLOSED_SHARE) {
      return (progress / CLOSED_SHARE) * closedFrames;
    }
    const openProgress = (progress - CLOSED_SHARE) / (1 - CLOSED_SHARE);
    return closedFrames + openProgress * (FRAME_COUNT - 1 - closedFrames);
  }

  // --- layout (on load + resize) ---

  function layout() {
    const width = window.innerWidth;
    const height = window.innerHeight;

    const { scale, offsetX, offsetY } = coverFit(width, height);
    const left = Math.max(0, offsetX + STAGE_OPENING.x * scale);
    const right = Math.min(width, offsetX + (STAGE_OPENING.x + STAGE_OPENING.w) * scale);
    const top = offsetY + STAGE_OPENING.y * scale;
    const openingH = STAGE_OPENING.h * scale;

    // The fall zooms towards the centre of the opening.
    const centerX = (left + right) / 2;
    const centerY = top + openingH / 2;
    opening = { left, right, top, bottom: top + openingH, cx: centerX, cy: centerY };
    canvas.style.transformOrigin = `${centerX}px ${centerY}px`;
    zoomFrom = null; // measured again for the new size

    // The world: cover-fit the painting, zoomed in a bit, anchored bottom.
    const fit = Math.max(width / ART_W, height / ART_H) * CAMERA_ZOOM;
    worldW = ART_W * fit;
    worldH = ART_H * fit;
    world.style.width = `${worldW}px`;
    world.style.height = `${worldH}px`;
    world.style.transformOrigin = "0 0"; // see updateWorld
  }

  // --- the world (painting layers) ---

  // Smallest world scale that still fills the part of the screen the
  // curtains no longer cover (the opening, grown by the curtain zoom).
  function minWorldScale(curtainZoom) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const { cx, cy } = opening;
    const hole = {
      left: Math.max(0, cx - (cx - opening.left) * curtainZoom),
      right: Math.min(vw, cx + (opening.right - cx) * curtainZoom),
      top: Math.max(0, cy - (cy - opening.top) * curtainZoom),
      bottom: Math.min(vh, cy + (opening.bottom - cy) * curtainZoom),
    };
    const worldTop = vh - worldH; // world is anchored to the bottom-left
    return Math.max(
      (cx - hole.left) / cx,
      (hole.right - cx) / (worldW - cx),
      (cy - hole.top) / (cy - worldTop),
      (hole.bottom - cy) / (vh - cy)
    );
  }

  // The pitch card, where the finger points: right of the fingertip, between
  // the top of the curtain opening and the knee. Follows the drawing as the
  // layers move (mouse parallax, the start of the fall).
  function placePitch() {
    const margin = 16;
    const r = harlequin.getBoundingClientRect();
    const tipX = r.left + FINGER.x * r.width;
    const left = tipX + PITCH_GAP * window.innerWidth;
    const right = opening.right - margin;
    const top = opening.top + margin;
    const bottom = r.top + KNEE_TOP * r.height - margin;
    const narrow = !(r.width > 0 && right - left >= PITCH_MIN_W && bottom - top >= 160);
    const box = narrow
      ? { x: margin, y: opening.top + margin, w: window.innerWidth - 2 * margin, h: window.innerHeight - opening.top - 2 * margin }
      : { x: left, y: top, w: right - left, h: bottom - top };
    stageContent.style.setProperty("--stage-x", `${box.x.toFixed(1)}px`);
    stageContent.style.setProperty("--stage-y", `${box.y.toFixed(1)}px`);
    stageContent.style.setProperty("--stage-w", `${box.w.toFixed(1)}px`);
    stageContent.style.setProperty("--stage-h", `${box.h.toFixed(1)}px`);
    stageContent.classList.toggle("is-narrow", narrow);
    pitchBox = box;
  }

  // At the start of the fall: where the pitch is (the camera zooms into its
  // centre) and where the drawing is (the pitch, written on the paper, then
  // follows it). If the page opens already past that point, the stage is
  // laid out as it was then, just to measure it.
  function zoomStart() {
    updateWorld(0, 0, 1, NO_ZOOM);
    placePitch();
    stageContent.style.transform = "none";
    const c = stageCard.getBoundingClientRect();
    zoomFrom = {
      x: c.left + c.width / 2,
      y: c.top + c.height / 2,
      drawing: harlequin.getBoundingClientRect(),
      box: pitchBox,
    };
  }

  function updateWorld(pan, fallEase, curtainZoom, zoom) {
    const panRange = Math.max(0, worldW - window.innerWidth);

    // Flying in: the world grows from behind the curtains to full size about
    // the centre of the opening, never smaller than what's needed to fill
    // the widening opening; and the camera zooms by zoom.z into the point
    // (zoom.x, zoom.y) on screen. Both as one transform (origin 0 0).
    const scale = Math.min(1, Math.max(FALL_WORLD_FROM + (1 - FALL_WORLD_FROM) * fallEase, minWorldScale(curtainZoom)));
    const { z } = zoom;
    const top0 = window.innerHeight - worldH; // the world's top, untransformed
    const k = z * scale;
    const tx = zoom.x + z * (opening.cx - zoom.x) - k * opening.cx;
    const ty = zoom.y + z * (opening.cy - zoom.y) + k * (top0 - opening.cy) - top0;
    world.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${k.toFixed(4)})`;

    for (const { el, depth } of layers) {
      // Layers share one anchor at the middle of the pan; nearer ones
      // (depth > 1) move further, farther ones less.
      const x = -panRange * (0.5 + (pan - 0.5) * depth) - pointer.x * POINTER_SHIFT * depth;
      const y = -pointer.y * POINTER_SHIFT * depth;
      // Near layers overshoot the painting's edges at the ends of the pan:
      // scale them up just enough to cover.
      const cover = depth >= 1 ? 1 + (panRange / worldW) * (depth - 1) + EDGE_PADDING : 1;
      // Flying in, nearer layers grow faster than far ones (world scale
      // raised to the depth), which is what sells the depth.
      const zoom = scale ** (depth - 1);
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${(cover * zoom).toFixed(4)})`;
    }

    // The paper is the scene's own background (so it always fills the
    // screen): the farthest layer, it drifts least.
    // It zooms with the camera too, so its grain matches the drawing's.
    const px = -panRange * pan * PAPER_DEPTH - pointer.x * POINTER_SHIFT * PAPER_DEPTH;
    const py = -pointer.y * POINTER_SHIFT * PAPER_DEPTH;
    const bx = zoom.x + z * (px - zoom.x);
    const by = zoom.y + z * (py - zoom.y);
    sceneEl.style.backgroundPosition = `${bx.toFixed(1)}px ${by.toFixed(1)}px`;
    sceneEl.style.backgroundSize = `${(PAPER_TILE * z).toFixed(1)}px auto`;

    // Bunting is a repeating strip, so just slide it (wraps every tile).
    bunting.style.backgroundPositionX = `${(-pan * window.innerWidth * 1.4).toFixed(1)}px`;
  }

  function spawnConfetti() {
    if (reduceMotion) return;
    const container = document.getElementById("confetti");
    for (let i = 0; i < CONFETTI_COUNT; i++) {
      const piece = document.createElement("span");
      const duration = 7 + Math.random() * 8;
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      piece.style.animationDuration = `${duration}s`;
      piece.style.animationDelay = `${-Math.random() * duration}s`;
      piece.style.setProperty("--dx", `${(Math.random() - 0.5) * 30}vw`);
      piece.style.setProperty("--spin", `${(Math.random() - 0.5) * 1440}deg`);
      piece.style.scale = String(0.6 + Math.random() * 0.8);
      container.appendChild(piece);
    }
  }

  frameUrls.forEach((src, i) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = img.onerror = () => {
      loadedCount += 1;
      if (loadPctEl) loadPctEl.textContent = String(Math.round((loadedCount / frameUrls.length) * 100));
      if (loadedCount === frameUrls.length) {
        loadingEl?.classList.add("is-hidden");
        drawFrame(Math.max(framePos, 0));
      }
    };
    img.src = src;
    images[i] = img;
  });

  function updateOnScroll() {
    const vh = window.innerHeight;
    const distance = introEl.offsetHeight;
    const scrollY = window.scrollY;
    const progress = clamp(scrollY / distance, 0, 1);
    const pastIntro = (scrollY - distance) / vh;

    // 1. title card on the closed curtains
    const titleOpacity = 1 - ramp(progress, [0.03, CLOSED_SHARE + 0.08]);
    titleCard.style.opacity = String(titleOpacity);
    titleCard.style.transform = `translateY(${(-40 * (1 - titleOpacity)).toFixed(2)}px)`;

    // 2. curtains: scroll-scrubbed while opening, then the breeze takes over
    const fall = ramp(pastIntro, FALL);
    const fullyOpen = progress >= 1;
    setBreeze(fullyOpen && fall < 1);
    if (!fullyOpen || reduceMotion) render(frameForProgress(progress));

    // ... the pitch on stage (it fades as the camera zooms into it), and the nav
    const stageIn = ramp(progress, STAGE_IN);
    const stageOpacity = Math.min(stageIn, 1 - ramp(fall, PITCH_OUT));
    stageContent.style.opacity = String(stageOpacity);
    stageContent.classList.toggle("is-live", stageOpacity > 0.5);

    if (!harlequinStarted && progress >= HARLEQUIN_START && harlequin) {
      harlequinStarted = true;
      harlequin.dispatchEvent(new Event("harlequin-play"));
    }

    const navOpacity = ramp(progress, NAV_REVEAL);
    navPill.style.opacity = String(navOpacity);
    navPill.style.transform = `translateY(${(-16 * (1 - navOpacity)).toFixed(2)}px)`;
    navPill.classList.toggle("is-visible", navOpacity > 0);

    // 3. the fall: curtains rush past the camera and fade
    const fallEase = easeInOut(fall);
    const curtainZoom = 1 + (FALL_CURTAIN_ZOOM - 1) * fallEase;
    // (the 1.03 keeps the canvas edges off-screen when the mouse shifts it)
    const cx = -pointer.x * POINTER_SHIFT * CURTAIN_DEPTH;
    const cy = -pointer.y * POINTER_SHIFT * CURTAIN_DEPTH;
    canvas.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) scale(${(curtainZoom * 1.03).toFixed(3)})`;
    canvas.style.opacity = String(1 - ramp(fall, [0.6, 1]));
    canvas.style.visibility = fall >= 1 ? "hidden" : "visible";

    // ... into the pitch
    if (fall <= 0) zoomFrom = null;
    else if (!zoomFrom) zoomStart();
    const zoom = zoomFrom ? { z: 1 + (PITCH_ZOOM - 1) * fallEase, x: zoomFrom.x, y: zoomFrom.y } : NO_ZOOM;

    // 4. the world: pan across the painting from landing to the page end
    const panStart = distance + FALL[1] * vh;
    const panEnd = document.documentElement.scrollHeight - vh;
    const pan = ramp(scrollY, [panStart, Math.max(panEnd, panStart + 1)]);
    updateWorld(pan, fallEase, fall >= 1 ? Infinity : curtainZoom, zoom);

    if (!zoomFrom) {
      // On stage: the pitch where the finger points.
      if (stageOpacity > 0) placePitch();
      stageContent.style.transformOrigin = "";
      stageContent.style.transform = `scale(${(0.96 + 0.04 * stageIn).toFixed(3)})`;
    } else if (stageOpacity > 0) {
      // Zooming: the pitch is on the paper, so it follows the drawing.
      const from = zoomFrom.drawing;
      const now = harlequin.getBoundingClientRect();
      const r = now.width / from.width;
      const dx = now.left - r * from.left - (1 - r) * zoomFrom.box.x;
      const dy = now.top - r * from.top - (1 - r) * zoomFrom.box.y;
      stageContent.style.transformOrigin = "0 0";
      stageContent.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${r.toFixed(4)})`;
    }

    // ... and out of it, the deck
    const deckIn = ramp(fall, DECK_IN);
    const deckEase = easeInOut(deckIn);
    deckStage.style.opacity = String(deckIn);
    deckStage.style.transformOrigin = zoomFrom ? `${zoomFrom.x.toFixed(1)}px ${zoomFrom.y.toFixed(1)}px` : "";
    deckStage.style.transform = deckIn < 1 ? `scale(${(0.35 + 0.65 * deckEase).toFixed(3)})` : "";
    deckStage.classList.toggle("is-live", deckIn > 0.5);

    const landed = ramp(fall, [0.6, 1]);
    front.style.opacity = String(landed);
    veil.style.opacity = String(ramp(pastIntro, [FALL[1], FALL[1] + 0.5]));
  }

  let ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      updateOnScroll();
      ticking = false;
    });
  }

  window.addEventListener("scroll", onScroll, { passive: true });

  // Mouse parallax: ease the layers towards the pointer, then stop.
  let pointerRaf = 0;
  function pointerTick() {
    pointer.x += (pointer.targetX - pointer.x) * POINTER_EASE;
    pointer.y += (pointer.targetY - pointer.y) * POINTER_EASE;
    const settled = Math.abs(pointer.targetX - pointer.x) + Math.abs(pointer.targetY - pointer.y) < 0.002;
    if (settled) {
      pointer.x = pointer.targetX;
      pointer.y = pointer.targetY;
    }
    updateOnScroll();
    pointerRaf = settled ? 0 : requestAnimationFrame(pointerTick);
  }
  if (!reduceMotion) {
    window.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      pointer.targetX = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.targetY = (e.clientY / window.innerHeight) * 2 - 1;
      if (!pointerRaf) pointerRaf = requestAnimationFrame(pointerTick);
    });
  }
  window.addEventListener("resize", () => {
    layout();
    drawFrame(Math.max(framePos, 0));
    updateOnScroll();
  });
  layout();
  spawnConfetti();
  updateOnScroll();

  // "Home" = the open stage, not the closed curtains at scrollY 0.
  document.getElementById("logoBtn")?.addEventListener("click", () => {
    window.scrollTo({ top: stageSlot.offsetTop, behavior: "smooth" });
  });

  // ---------- Reveal-on-scroll ----------

  const revealObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          revealObserver.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.1, rootMargin: "0px 0px -80px 0px" }
  );
  document.querySelectorAll(".reveal").forEach((el) => revealObserver.observe(el));

  // ---------- Team / Events: from data/team.js and data/events.js ----------

  function renderTeam() {
    const members = window.CAMPAIGN_TEAM || [];
    if (members.length === 0) return;

    // A pile of cards, face down (the deck that comes out of the pitch).
    // Click it: the cards are dealt into a fan and turned over, one per
    // member; the chosen card comes out of the fan and its member is
    // described beside the deck.
    const wrap = document.getElementById("teamDeckWrap");
    const deck = document.getElementById("teamDeck");
    const panel = document.getElementById("memberPanel");
    // SeeOne's major arcana (images/tarot/NN.png). A member can pick one
    // with "arcana": 0–21 in team.json; the others are dealt in this order.
    const ARCANA = [
      "Le Fou", "Le Magicien", "La Grande Prêtresse", "L’Impératrice", "L’Empereur",
      "Le Hiérophante", "Les Amoureux", "Le Chariot", "La Force", "L’Ermite",
      "La Roue de Fortune", "La Justice", "Le Pendu", "La Mort", "La Tempérance",
      "Le Diable", "La Tour", "L’Étoile", "La Lune", "Le Soleil", "Le Jugement", "Le Monde",
    ];
    const DEAL_ORDER = [4, 3, 1, 8, 7, 0, 19, 17, 18, 21, 10, 6, 2, 11, 9, 14, 5, 20, 12, 16, 13, 15];
    const ROMAN = ["0", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII",
      "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI"];
    const chosen = new Set(members.map((m) => m.arcana).filter((a) => Number.isInteger(a) && a >= 0 && a <= 21));
    const free = DEAL_ORDER.filter((a) => !chosen.has(a));
    let nextFree = 0;
    const arcana = members.map((m) =>
      Number.isInteger(m.arcana) && m.arcana >= 0 && m.arcana <= 21 ? m.arcana : free[nextFree++ % free.length]
    );
    const n = members.length;
    let open = false;

    // The fan: up to 12° between cards and 84° in all, but no wider than the
    // deck (each card pivots 1.5 card-heights below its top, see .deck-card).
    function spreadCards() {
      const w = cards[0].offsetWidth;
      const h = cards[0].offsetHeight;
      const room = deck.clientWidth / 2;
      let half = Math.min(42, (12 * (n - 1)) / 2); // degrees, centre to the outer card
      const reach = (deg) => {
        const a = (deg * Math.PI) / 180;
        return 1.5 * h * Math.sin(a) + (w / 2) * Math.cos(a);
      };
      while (half > 4 && reach(half) > room) half -= 1;
      const step = n > 1 ? (2 * half) / (n - 1) : 0;
      cards.forEach((card, i) => card.style.setProperty("--angle", `${((i - (n - 1) / 2) * step).toFixed(2)}deg`));
    }

    const cards = members.map((member, i) => {
      const firstName = member.name.trim().split(/\s+/)[0] || member.name;
      const card = document.createElement("button");
      card.type = "button";
      card.className = "deck-card";
      card.style.setProperty("--i", String(i));
      card.style.setProperty("--chars", String(Math.max(6, firstName.length)));
      // In the pile: each card a little higher than the one below, a little askew.
      card.style.setProperty("--sx", `${(-1.5 * i).toFixed(1)}px`);
      card.style.setProperty("--sy", `${(-2 * i).toFixed(1)}px`);
      card.style.setProperty("--sr", `${(((i * 37) % 7) - 3) * 0.8}deg`);
      card.innerHTML = `
        <span class="deck-flip" aria-hidden="true">
          <span class="deck-front">
            <img src="images/tarot/${String(arcana[i]).padStart(2, "0")}.png" alt="" width="204" height="316" />
            ${member.photo ? `<img class="deck-photo" src="${escapeHtml(member.photo)}" alt="" width="172" height="220" />` : ""}
            <span class="deck-name">${escapeHtml(firstName)}</span>
          </span>
          <span class="deck-back"></span>
        </span>
      `;
      card.addEventListener("click", () => (open ? choose(i) : deal()));
      deck.appendChild(card);
      return card;
    });

    // Shut, the pile is one button (its top card); open, every card is.
    function label() {
      cards.forEach((card, i) => {
        const top = i === n - 1;
        card.tabIndex = open || top ? 0 : -1;
        if (open) {
          card.setAttribute("aria-label", `${members[i].name}, ${members[i].role} (${ARCANA[arcana[i]]})`);
        } else {
          card.setAttribute("aria-label", "Retourner les cartes : découvrir l’équipe");
          card.removeAttribute("aria-pressed");
        }
      });
    }

    function deal() {
      open = true;
      spreadCards();
      wrap.classList.add("is-open");
      label();
      choose(0);
    }

    function choose(index) {
      const member = members[index];
      const a = arcana[index];
      cards.forEach((card, i) => {
        card.classList.toggle("is-chosen", i === index);
        card.setAttribute("aria-pressed", String(i === index));
      });
      panel.classList.remove("is-shown");
      void panel.offsetWidth; // restart the fade
      panel.innerHTML = `
        <p class="member-arcana">${ROMAN[a]} · ${ARCANA[a]}</p>
        <h3>${escapeHtml(member.name)}</h3>
        <p class="muted small">${escapeHtml(member.role)}</p>
        <p class="member-bio">${escapeHtml(member.bio)}</p>
      `;
      panel.classList.add("is-shown");
    }

    label();
    window.addEventListener("resize", () => open && spreadCards());
  }

  // The events, by family: each family a band on its own wallpaper (out of
  // the paper), its events in date order; the families in the order of
  // their first event, events without a family last, on the paper.
  function renderEvents() {
    const list = document.getElementById("eventsList");
    const families = window.CAMPAIGN_EVENT_FAMILIES || {};

    // "DD/MM/YYYY" or a span, "DD-DD/MM/YYYY"; anything else: date to come.
    const parse = (text) => {
      const m = /^(\d{1,2})(?:-(\d{1,2}))?\/(\d{1,2})\/(\d{4})$/.exec(String(text).trim());
      if (!m) return null;
      const [, d1, d2, mo, y] = m.map(Number);
      return { start: new Date(y, mo - 1, d1), end: new Date(y, mo - 1, d2 || d1) };
    };
    const fr = (date, options) => date.toLocaleDateString("fr-FR", options);

    // French phone numbers, however typed: shown "07 50 05 96 80", called
    // as +33 7 50 05 96 80.
    const phone = (text) => {
      let digits = String(text).replace(/\D/g, "");
      if (digits.startsWith("33") && digits.length === 11) digits = "0" + digits.slice(2);
      if (digits.length !== 10) return { shown: String(text).trim(), call: String(text).replace(/[^\d+]/g, "") };
      return { shown: digits.replace(/(\d{2})(?=\d)/g, "$1 "), call: "+33" + digits.slice(1) };
    };
    // Hotlines: services, all reachable on each of the numbers.
    const hotlines = (h) => {
      const services = (h && h.services) || [];
      const phones = (h && h.phones) || [];
      if (!services.length && !phones.length) return "";
      const names = services.map((name) => `<li>${escapeHtml(name)}</li>`).join("");
      const calls = phones
        .map((number) => {
          const { shown, call } = phone(number);
          return `<a class="hotline-phone" href="tel:${escapeHtml(call)}" aria-label="Appeler le ${escapeHtml(shown)}">${escapeHtml(shown)}</a>`;
        })
        .join("");
      return `<div class="hotlines">${names ? `<ul class="hotline-services">${names}</ul>` : ""}${calls ? `<div class="hotline-phones">${calls}</div>` : ""}</div>`;
    };
    const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // In date order (a stable sort: same day, the order of events.js).
    const items = (window.CAMPAIGN_EVENTS || [])
      .map((item, i) => ({ item, i, when: parse(item.date) }))
      .sort((a, b) => (a.when ? a.when.start : Infinity) - (b.when ? b.when.start : Infinity) || a.i - b.i);

    // Grouped by family, in the order each family first comes up.
    const groups = new Map();
    for (const entry of items) {
      const key = families[entry.item.family] ? entry.item.family : "";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    const order = [...groups.keys()].filter(Boolean);
    if (groups.has("")) order.push(""); // no family: last

    for (const key of order) {
      const family = families[key];
      const section = document.createElement("section");
      section.className = `family${family ? " has-wallpaper" : ""}`;
      if (family) {
        section.style.setProperty("--wallpaper", `url("${encodeURI(family.wallpaper)}")`);
        section.style.setProperty("--focus", family.focus || "50% 50%");
      }

      const cards = groups
        .get(key)
        .map(({ item, when }, k) => {
          let mark = `<span class="event-day">?</span>`;
          let date = "Date à venir";
          let state = "";
          if (when) {
            mark = `<span class="event-day">${when.start.getDate()}</span><span class="event-month">${escapeHtml(fr(when.start, { month: "short" }))}</span>`;
            date = capital(fr(when.start, { weekday: "long", day: "numeric", month: "long" }));
            if (when.end > when.start) date += ` – ${fr(when.end, { weekday: "long", day: "numeric" })}`;
            if (when.start <= today && today <= when.end) state = " is-today";
            else if (when.end < today) state = " is-past";
          }
          const meta = [date, item.location].filter(Boolean).map(escapeHtml).join(" · ");
          return `
            <li class="event-card${state}" style="--k: ${k}">
              <div class="event-date" aria-hidden="true">${mark}</div>
              <div class="event-body">
                <p class="event-meta">${meta}${state === " is-today" ? ` <span class="event-badge">Aujourd’hui</span>` : ""}</p>
                <h4 class="event-title">${escapeHtml(item.title)}</h4>
                ${item.description ? `<p class="event-text">${escapeHtml(item.description.trim())}</p>` : ""}
                ${hotlines(item.hotlines)}
              </div>
            </li>`;
        })
        .join("");

      section.innerHTML = `
        <div class="family-inner">
          ${family ? `<h3 class="family-title">${escapeHtml(family.title)}</h3>` : `<h3 class="family-title">Et aussi</h3>`}
          <ol class="family-events">${cards}</ol>
        </div>
      `;
      list.appendChild(section);
      familyObserver.observe(section);
    }

    // The menu of the order section: the meals ("repas" events), in date order.
    const menu = document.getElementById("menuList");
    if (menu) {
      menu.innerHTML = (groups.get("repas") || [])
        .map(({ item, when }) => {
          const day = when ? capital(fr(when.start, { weekday: "long", day: "numeric", month: "long" })) : "Date à venir";
          return `
            <li class="menu-item">
              <p class="menu-line"><span class="menu-meal">${escapeHtml(item.title)}</span><span class="menu-dots" aria-hidden="true"></span><span class="menu-day">${escapeHtml(day)}</span></p>
              ${item.description ? `<p class="menu-dish">${escapeHtml(item.description.trim())}</p>` : ""}
            </li>`;
        })
        .join("");
      menu.hidden = !menu.children.length;
    }
  }

  // A band is "arrived at" (.is-active: its animation, see .family in
  // styles.css) while it fills most of the screen, or all of itself when
  // it's shorter than the screen; leaving it resets it.
  const familyObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const seen = entry.intersectionRect.height;
        const needed = 0.7 * Math.min(window.innerHeight, entry.boundingClientRect.height);
        entry.target.classList.toggle("is-active", entry.isIntersecting && seen >= needed);
      }
    },
    { threshold: Array.from({ length: 21 }, (_, i) => i / 20) }
  );

  // ---------- Gliding onto the bands ----------
  // When a scroll stops with a band's top a little way ahead, in the
  // direction of travel, the page glides onto it. Only ever forward (down
  // when scrolling down, up when scrolling up), so a slow mouse wheel is
  // never pulled back to the band it is leaving.
  const GLIDE = 0.35; // how near (in screen heights) a band's top must be
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let lastY = window.scrollY;
  let travel = 0; // +1 down, -1 up
  let gliding = false;
  let settleTimer = 0;
  const settle = () => {
    if (gliding) {
      gliding = false;
      return;
    }
    if (calm.matches || !travel) return;
    const reach = GLIDE * window.innerHeight;
    let target = null;
    for (const band of document.querySelectorAll(".family.has-wallpaper")) {
      const ahead = band.getBoundingClientRect().top * travel; // > 0: ahead of us
      if (ahead > 2 && ahead < reach && (target === null || ahead < target.ahead)) target = { band, ahead };
    }
    if (target) {
      gliding = true;
      window.scrollTo({ top: window.scrollY + target.ahead * travel, behavior: "smooth" });
    }
  };
  window.addEventListener(
    "scroll",
    () => {
      const y = window.scrollY;
      if (y !== lastY && !gliding) travel = Math.sign(y - lastY);
      lastY = y;
      // "scrollend" where supported; elsewhere, a short pause in scrolling.
      if (!("onscrollend" in window)) {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(settle, 160);
      }
    },
    { passive: true }
  );
  if ("onscrollend" in window) window.addEventListener("scrollend", settle);

  renderTeam();
  renderEvents();

  // ---------- Footer year ----------

  const yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());
})();
