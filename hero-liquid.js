/* SITS · живой фон героя.
 * WebGL-шейдер с перетекающим полем (domain warping: fbm из 4 октав, двойное искажение)
 * в фирменной красной гамме. Курсор мягко прогибает поверхность — как рука по воде.
 *
 * Экономия: рендер в 0.5 разрешения (0.35 на телефонах и слабых устройствах), не чаще 30 кадров/с,
 * пауза вне экрана и на скрытой вкладке, при prefers-reduced-motion — один статичный кадр.
 * Без WebGL или при потере контекста остаётся CSS-градиент .hero-live. Холст появляется плавно.
 */
(() => {
  // Пока под меню тёмный герой — светлой теме нужна более плотная плашка меню (иначе ссылки теряются).
  const hero = document.querySelector('[data-liquid-hero]') || document.getElementById('hero');
  const nav = document.querySelector('.nav');
  if (hero && nav && 'IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => nav.classList.toggle('on-hero', e.isIntersecting), { rootMargin: '0px 0px -90% 0px' }).observe(hero);
  }

  const canvas = document.querySelector('.hero-canvas');
  if (!canvas) return; // одна сцена на страницу

  const VERTEX = 'attribute vec2 a_pos;void main(){gl_Position=vec4(a_pos,0.0,1.0);}';

  const FRAGMENT = `
precision mediump float;
uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;   // курсор, пиксели холста
uniform float u_touch;  // сила касания 0..1, затухает

float hash(vec2 p){
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p){
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 4; i++){
    v += a * noise(p);
    p = m * p;
    a *= 0.5;
  }
  return v;
}

void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  vec2 p = gl_FragCoord.xy / u_res.y * 0.9;
  float t = u_time * 0.055;

  // рука по воде: мягкий прогиб и тихие круги вокруг курсора
  vec2 d = (gl_FragCoord.xy - u_mouse) / u_res.y;
  float dist = length(d);
  float fall = exp(-dist * dist * 6.0) * u_touch;
  float ripple = sin(dist * 24.0 - u_time * 2.6) * exp(-dist * 3.2) * u_touch;
  p -= d * fall * 0.55;
  p += d * ripple * 0.06;

  // двойное искажение пространства
  vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3) - t));
  vec2 r = vec2(fbm(p + 3.2 * q + vec2(1.7, 9.2) + 0.6 * t),
                fbm(p + 3.2 * q + vec2(8.3, 2.8) - 0.5 * t));
  float f = fbm(p + 3.0 * r);

  // палитра SITS (5 цветов): графит → графит-бордо → бордо → фирменный красный #B31D28 → светлый блик
  vec3 night   = vec3(0.051, 0.039, 0.043); // #0d0a0b графит-ночь
  vec3 ash     = vec3(0.165, 0.067, 0.082); // #2a1115 графит с бордо
  vec3 wine    = vec3(0.361, 0.059, 0.094); // #5c0f18 бордо
  vec3 red     = vec3(0.702, 0.114, 0.157); // #b31d28 фирменный красный
  vec3 light   = vec3(0.953, 0.839, 0.824); // #f3d6d2 светлый блик

  vec3 col = mix(night, ash, smoothstep(0.10, 0.55, f));
  col = mix(col, wine, smoothstep(0.38, 0.82, f) * 0.9);
  col = mix(col, red, clamp(length(q) * 0.6 - 0.32, 0.0, 1.0) * 0.55);
  // блики на гребнях — шёлк / вода
  float ridge = pow(smoothstep(0.58, 0.96, f), 2.4);
  col = mix(col, red, ridge * 0.55);
  col += light * ridge * 0.16;
  float sheen = pow(clamp(r.x * r.y * 2.2, 0.0, 1.0), 3.0);
  col += red * sheen * 0.22;
  // мягкий свет сверху справа
  col += red * 0.20 * smoothstep(0.95, 0.0, length(uv - vec2(0.88, 1.0)));

  // слева темнее — под текстом; лёгкая виньетка
  col *= mix(0.42, 1.0, smoothstep(0.02, 0.78, uv.x));
  col *= 1.0 - 0.28 * pow(length(uv - vec2(0.62, 0.55)), 2.0);

  // отблеск воды под курсором
  col += light * (fall * 0.07 + ripple * 0.02);

  gl_FragColor = vec4(col, 1.0);
}`;

  const mq = (q) => window.matchMedia(q).matches;
  const lowPower = (navigator.hardwareConcurrency || 8) <= 4 || mq('(pointer: coarse)');
  const reduced = mq('(prefers-reduced-motion: reduce)');

  // Компиляция шейдера — когда браузер свободен, чтобы не мешать первой отрисовке.
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 250));
  const go = () => idle(() => start(), { timeout: 1500 });
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });

  function start() {
    const gl = canvas.getContext('webgl', {
      alpha: false, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power',
    });
    if (!gl || gl.isContextLost()) return;

    const shader = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const vs = shader(gl.VERTEX_SHADER, VERTEX);
    const fs = shader(gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    // С KHR_parallel_shader_compile шейдер собирается в фоне — ждём готовности по кадрам.
    const parallel = gl.getExtension('KHR_parallel_shader_compile');
    const ready = () => {
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.warn('[hero-liquid]', gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(program));
        return;
      }
      run();
    };
    if (parallel) {
      const check = () => (gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR) ? ready() : requestAnimationFrame(check));
      check();
    } else ready();

    function run() {
      gl.useProgram(program);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const pos = gl.getAttribLocation(program, 'a_pos');
      gl.enableVertexAttribArray(pos);
      gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
      const uRes = gl.getUniformLocation(program, 'u_res');
      const uTime = gl.getUniformLocation(program, 'u_time');
      const uMouse = gl.getUniformLocation(program, 'u_mouse');
      const uTouch = gl.getUniformLocation(program, 'u_touch');

      const scale = lowPower ? 0.35 : 0.5;
      const frameInterval = 1000 / 30;
      const pointer = { x: -9999, y: -9999, tx: -9999, ty: -9999, touch: 0 };
      const t0 = performance.now() - 40000; // сразу «развитая» картина, без пустого старта
      let raf = 0, last = 0, running = false, visible = true;

      const resize = () => {
        const w = Math.max(1, Math.round(canvas.clientWidth * scale));
        const h = Math.max(1, Math.round(canvas.clientHeight * scale));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
          gl.viewport(0, 0, w, h);
        }
        gl.uniform2f(uRes, w, h);
      };

      const draw = (now, dt) => {
        resize();
        // плавное следование и медленное затухание (не зависит от частоты кадров)
        const k = 1 - Math.pow(1 - 0.07, dt / 16.7);
        pointer.x += (pointer.tx - pointer.x) * k;
        pointer.y += (pointer.ty - pointer.y) * k;
        pointer.touch *= Math.pow(0.982, dt / 16.7);
        gl.uniform2f(uMouse, pointer.x, pointer.y);
        gl.uniform1f(uTouch, pointer.touch);
        gl.uniform1f(uTime, (now - t0) / 1000);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (!canvas.dataset.ready) canvas.dataset.ready = '1';
      };

      const loop = (now) => {
        raf = requestAnimationFrame(loop);
        const dt = now - last;
        if (dt < frameInterval - 1) return;
        last = now;
        draw(now, Math.min(dt, 100));
      };
      const play = () => {
        if (running || reduced || !visible || document.hidden) return;
        running = true;
        last = performance.now();
        raf = requestAnimationFrame(loop);
      };
      const pause = () => {
        running = false;
        cancelAnimationFrame(raf);
      };

      draw(performance.now(), 16.7); // первый (а при reduced-motion — единственный) кадр

      new IntersectionObserver(([e]) => {
        visible = e.isIntersecting;
        visible ? play() : pause();
      }).observe(canvas);
      document.addEventListener('visibilitychange', () => (document.hidden ? pause() : play()));

      if (!reduced) {
        window.addEventListener('pointermove', (e) => {
          if (!running) return;
          const rect = canvas.getBoundingClientRect();
          if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;
          const x = (e.clientX - rect.left) * (canvas.width / rect.width);
          const y = (rect.bottom - e.clientY) * (canvas.height / rect.height); // WebGL: Y снизу
          if (pointer.x < -1000) { pointer.x = x; pointer.y = y; }
          const moved = Math.hypot(x - pointer.tx, y - pointer.ty);
          pointer.tx = x;
          pointer.ty = y;
          pointer.touch = Math.min(0.85, pointer.touch + moved / (140 * scale * 2));
        }, { passive: true });
      }

      let rt = 0;
      window.addEventListener('resize', () => {
        cancelAnimationFrame(rt);
        rt = requestAnimationFrame(() => draw(performance.now(), 16.7));
      }, { passive: true });

      // Нехватка видеопамяти — браузер сбросил контекст: прячем холст, остаётся градиент.
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        pause();
        delete canvas.dataset.ready;
      });

      play();
    }
  }
})();
