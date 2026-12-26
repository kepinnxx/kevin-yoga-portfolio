/* Meja color grading: pengunjung mencoba menyamai hasil grading asli.
   Versi "flat" dihitung dari klip jadi dengan membalik rumus grading, jadi kalau
   semua pengaturan tepat, hasilnya persis sama dengan klip aslinya. */
window.gradingDesk = (root, {videos, who, still}) => {
  // e exposure, k contrast, s saturation, x dan y keseimbangan warna
  const TARGETS = [
    {e:-.1, k:1.75, s:2.1, x:.42, y:-.22},
    {e:.11, k:1.6, s:1.8, x:-.36, y:.3},
    {e:-.12, k:1.9, s:1.7, x:.2, y:.44},
    {e:.1, k:1.5, s:2.3, x:-.46, y:-.16},
  ];
  const START = {e:0, k:1, s:1, x:0, y:0}, AMP = .09;
  const $ = s => root.querySelector(s);
  const video = $("video"), canvas = $(".view"), scope = $(".scope").getContext("2d"), stage = $(".stage"), wheel = $(".wheel"), dot = $(".wheel i");
  const out = $("output"), msg = $(".msg"), split = $(".split input"), inputs = [...root.querySelectorAll("[data-g]")];
  const gl = canvas.getContext("webgl", {alpha:false, antialias:false});
  if (!gl) { root.remove(); return; }

  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, "attribute vec2 p;varying vec2 u;void main(){u=vec2(p.x+1.,1.-p.y)/2.;gl_Position=vec4(p,0,1);}"));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    varying vec2 u; uniform sampler2D t; uniform vec3 T, G, To, Go; uniform float cut;
    const vec3 L = vec3(.2126,.7152,.0722);
    void main(){
      vec3 c = texture2D(t,u).rgb;
      if (u.x < cut) {
        float l = dot(c,L); c = l + (c-l)/T.z; c = (c-.5-T.x)/T.y + .5 - To;
        c = (c+Go-.5)*G.y + .5 + G.x; l = dot(c,L); c = l + (c-l)*G.z;
      }
      gl_FragColor = vec4(clamp(c,0.,1.),1);
    }`));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { root.remove(); return; }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, "p");
  const loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  [[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR]].forEach(([a,b]) => gl.texParameteri(gl.TEXTURE_2D, a, b));
  const U = Object.fromEntries(["T","G","To","Go","cut"].map(n => [n, gl.getUniformLocation(prog, n)]));

  // Arah merah, hijau dan biru di roda warna, selalu berjumlah nol supaya terang gambarnya tetap
  const tint = g => [0, 120, 240].map(a => (g.x * Math.cos(a*Math.PI/180) + g.y * Math.sin(a*Math.PI/180)) * AMP);
  let i = 0, G = {...START}, T = TARGETS[0], auto = 0, helped = false, cut = .5, near = false;

  // Sebelum videonya siap, thumbnail yang dipakai, supaya versi flat langsung terlihat
  const poster = new Image();
  const frame = () => video.readyState >= 2 ? [video, video.videoWidth, video.videoHeight] : poster.complete && poster.naturalWidth ? [poster, poster.naturalWidth, poster.naturalHeight] : null;
  // Skor: tiap pengaturan menyumbang sesuai seberapa dekat dengan hasil asli, jadi setiap langkah yang benar terasa
  const PARTS = [[["e"],.15], [["k"],.25], [["s"],.25], [["x","y"],.35]];
  const score = () => {
    const gap = (g, ks) => Math.hypot(...ks.map(k => g[k] - T[k]));
    return Math.round(100 * PARTS.reduce((sum, [ks, w]) => sum + w * Math.min(1, Math.max(0, 1.08 * (1 - gap(G, ks) / gap(START, ks)))), 0));
  };
  // Scope: sebaran merah, hijau dan biru. Abu-abu = hasil asli, berwarna = pengaturan pengunjung
  const small = document.createElement("canvas"); small.width = 96; small.height = 54;
  const ctx = small.getContext("2d", {willReadFrequently:true}), plot = scope.createImageData(300, 100);
  const scopes = () => {
    const f = frame(); if (!f) return;
    ctx.drawImage(f[0], 0, 0, 96, 54);
    const d = ctx.getImageData(0, 0, 96, 54).data, o = plot.data, to = tint(T), go = tint(G);
    const lum = c => .2126*c[0] + .7152*c[1] + .0722*c[2];
    o.fill(0); for (let p = 3; p < o.length; p += 4) o[p] = 255;
    const mark = (px, n, v, a) => {
      const q = (Math.round((1 - Math.min(1, Math.max(0, v))) * 97 + 1) * 300 + n*102 + px) * 4;
      for (let c = 0; c < 3; c++) o[q+c] = Math.min(255, o[q+c] + a[c]);
    };
    const HUE = [[120,30,26],[24,110,40],[40,60,150]], GRAY = [34,34,34];
    for (let p = 0; p < d.length; p += 4) {
      const px = p/4 % 96, c = [d[p]/255, d[p+1]/255, d[p+2]/255]; let l = lum(c);
      let g = c.map((v,n) => (((l + (v-l)/T.s) - .5 - T.e)/T.k - to[n] + go[n])*G.k + .5 + G.e);
      l = lum(g); g = g.map(v => l + (v-l)*G.s);
      for (let n = 0; n < 3; n++) { mark(px, n, c[n], GRAY); mark(px, n, g[n], HUE[n]); }
    }
    scope.putImageData(plot, 0, 0);
  };
  const touched = () => Object.keys(START).some(k => G[k] !== START[k]);
  const tell = () => {
    const n = score(); out.textContent = n + "%";
    msg.textContent = helped && n >= 95 ? `That's ${who}'s grade.` : n >= 95 ? "Matched. You have the eye." : n >= 80 ? "Very close. Fine-tune it." : touched() ? "Keep going." : "Move the controls to start.";
    root.classList.toggle("won", n >= 95);
  };
  const draw = () => {
    const f = frame(); if (!f) return;
    if (canvas.width !== f[1] || canvas.height !== f[2]) { canvas.width = f[1]; canvas.height = f[2]; gl.viewport(0, 0, canvas.width, canvas.height); }
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, f[0]); } catch { return; }
    gl.uniform3f(U.T, T.e, T.k, T.s); gl.uniform3f(U.G, G.e, G.k, G.s);
    gl.uniform3fv(U.To, tint(T)); gl.uniform3fv(U.Go, tint(G)); 
    // Bagian kiri dan kanan video bisa terpotong, jadi posisi garis dihitung dari yang terlihat
    const seen = Math.min(1, stage.clientWidth / stage.clientHeight * canvas.height / canvas.width);
    gl.uniform1f(U.cut, .5 + (cut-.5)*seen);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    stage.classList.add("ready");
  };
  const sync = () => {
    inputs.forEach(n => {
      const g = n.dataset.g, v = Math.round((g === "e" ? G.e : G[g] - 1) * 100), dial = n.parentElement;
      n.value = G[g]; dial.style.setProperty("--p", (n.value - n.min) / (n.max - n.min) * 100);
      dial.querySelector("b").textContent = v > 0 ? "+" + v : String(v).replace("-", "\u2212");
    });
    dot.style.left = 50 + G.x*50 + "%"; dot.style.top = 50 - G.y*50 + "%";
    draw(); tell(); scopes();
  };
  const stop = () => { cancelAnimationFrame(auto); auto = 0; };

  inputs.forEach(n => n.addEventListener("input", () => { stop(); helped = false; G[n.dataset.g] = +n.value; sync(); }));
  // Kenop: seret ke kanan (atau ke atas pakai mouse) untuk menambah. Di layar sentuh, geser tegak tetap untuk scroll. Lalu klik dua kali untuk kembali ke nol
  inputs.forEach(n => {
    const dial = n.parentElement, g = n.dataset.g; let last = null;
    dial.addEventListener("pointerdown", e => { e.preventDefault(); dial.setPointerCapture(e.pointerId); n.focus({preventScroll:true}); last = [e.clientX, e.clientY]; });
    dial.addEventListener("pointermove", e => {
      if (!last || !dial.hasPointerCapture(e.pointerId)) return;
      const step = (e.clientX - last[0] - (e.pointerType === "touch" ? 0 : e.clientY - last[1])) / (e.pointerType === "touch" ? 170 : 220) * (n.max - n.min);
      last = [e.clientX, e.clientY]; stop(); helped = false;
      G[g] = Math.min(+n.max, Math.max(+n.min, G[g] + step)); sync();
    });
    dial.addEventListener("dblclick", () => { stop(); helped = false; G[g] = START[g]; sync(); });
  });
  const aim = (x, y) => { const r = Math.hypot(x, y); if (r > 1) { x /= r; y /= r; } stop(); helped = false; G.x = x; G.y = y; sync(); };
  const atWheel = e => { const b = wheel.getBoundingClientRect(); aim((e.clientX-b.left)/b.width*2-1, 1-(e.clientY-b.top)/b.height*2); };
  wheel.addEventListener("pointerdown", e => { wheel.setPointerCapture(e.pointerId); atWheel(e); });
  wheel.addEventListener("pointermove", e => { if (wheel.hasPointerCapture(e.pointerId)) atWheel(e); });
  wheel.addEventListener("keydown", e => {
    const d = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,1], ArrowDown:[0,-1]}[e.key];
    if (d) { e.preventDefault(); aim(G.x + d[0]*.04, G.y + d[1]*.04); }
  });

  const setCut = v => { cut = Math.min(1, Math.max(0, v)); split.value = cut*100; stage.style.setProperty("--cut", cut*100 + "%"); draw(); };
  split.addEventListener("input", () => setCut(split.value/100));
  const atStage = e => { const b = stage.getBoundingClientRect(); setCut((e.clientX-b.left)/b.width); };
  stage.addEventListener("pointerdown", e => { if (e.pointerType === "mouse") e.preventDefault(); stage.setPointerCapture(e.pointerId); atStage(e); });
  stage.addEventListener("pointermove", e => { if (stage.hasPointerCapture(e.pointerId)) atStage(e); });

  $("[data-do=reset]").onclick = () => { stop(); helped = false; G = {...START}; sync(); };
  $("[data-do=show]").onclick = () => {
    stop(); helped = true;
    const from = {...G}, t0 = performance.now();
    const run = now => {
      const p = still ? 1 : Math.min(1, (now-t0)/1600), q = 1-(1-p)**3;
      Object.keys(G).forEach(k => { G[k] = from[k] + (T[k]-from[k])*q; });
      sync(); auto = p < 1 ? requestAnimationFrame(run) : 0;
    };
    run(t0);
  };

  const load = n => {
    i = n; T = TARGETS[n % TARGETS.length]; stop(); helped = false; G = {...START};
    stage.classList.remove("ready"); out.textContent = "0%";
    root.querySelectorAll("[data-clip]").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.clip === n)));
    poster.src = `assets/thumbs/${videos[n]}.jpg`; video.src = `assets/videos/${videos[n]}.mp4`;
    if (!still) video.play().catch(() => {});
    sync();
  };
  $(".clips").innerHTML = videos.map((v,n) => `<button data-clip="${n}" aria-label="Clip ${n+1}"><img src="assets/thumbs/${v}.jpg" alt="" loading="lazy"></button>`).join("");
  $(".clips").onclick = e => { const b = e.target.closest("[data-clip]"); if (b && +b.dataset.clip !== i) load(+b.dataset.clip); };

  // Kalau pengunjung sudah menekan sesuatu sebelum klip dimuat, muat dulu supaya pengaturannya tidak ter-reset
  ["pointerdown","keydown","click"].forEach(t => root.addEventListener(t, () => { if (!video.src) load(0); }, true));
  video.addEventListener("loadeddata", sync);
  poster.onload = sync;
  let tick = 0; const loop = () => { if (!near) return; if (!video.paused) { draw(); if (!(++tick % 5)) scopes(); } requestAnimationFrame(loop); };
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting === near) return;
    near = e.isIntersecting;
    if (!near) { video.pause(); return; }
    if (!video.src) load(0); else if (!still) video.play().catch(() => {});
    if (!still) requestAnimationFrame(loop);
  }, {rootMargin:"300px"}).observe(root);
  addEventListener("resize", draw);
  setCut(.5);
};
