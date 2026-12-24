import React, { useEffect, useRef } from "react";

const MAX_PARTICLES = 40_000;
const FLOATS_PER_PARTICLE = 11; // x, y, vx, vy, r, g, b, birth, life, size, seed

const VERTEX_SHADER = `
  attribute vec2 a_origin;
  attribute vec2 a_vel;
  attribute vec3 a_color;
  attribute vec4 a_meta; // x = birthTime, y = maxLife, z = size, w = seed

  uniform vec2 u_resolution;
  uniform float u_time;
  uniform float u_dpr;

  varying vec3 v_color;
  varying float v_alpha;
  varying float v_isGlow;

  void main() {
    float age = u_time - a_meta.x;
    float maxLife = a_meta.y;

    if (maxLife <= 0.0 || age < 0.0 || age >= maxLife) {
      gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
      gl_PointSize = 0.0;
      v_alpha = 0.0;
      v_color = a_color;
      v_isGlow = 0.0;
      return;
    }

    float t = age / maxLife;
    float seed = a_meta.w;

    // Attrito esponenziale analitico (la scia si apre dolcemente e rallenta)
    float dragFactor = 1.0 - exp(-age * 1.45);
    vec2 pos = a_origin + a_vel * (dragFactor / 1.45);

    // Leggera turbolenza organica stile After Effects
    pos.x += sin(pos.y * 0.018 + u_time * 1.5 + seed * 6.2831) * (t * 22.0);
    pos.y += cos(pos.x * 0.018 + u_time * 1.3 + seed * 6.2831) * (t * 16.0) - age * 4.0;

    // Clip space conversion
    vec2 zeroToOne = pos / u_resolution;
    vec2 zeroToTwo = zeroToOne * 2.0;
    vec2 clipSpace = zeroToTwo - 1.0;
    gl_Position = vec4(clipSpace.x, -clipSpace.y, 0.0, 1.0);

    float rawSize = a_meta.z;
    float isGlow = rawSize >= 8.0 ? 1.0 : 0.0;
    v_isGlow = isGlow;

    if (isGlow > 0.5) {
      gl_PointSize = rawSize * (0.85 + t * 0.7) * u_dpr;
      v_alpha = pow(1.0 - t, 2.5) * 0.12;
    } else {
      float twinkle = 0.68 + 0.32 * sin(u_time * (6.0 + seed * 8.0) + seed * 50.0);
      gl_PointSize = max(1.0, rawSize * (1.0 - t * 0.3) * u_dpr);
      v_alpha = pow(1.0 - t, 2.4) * 1.0 * twinkle;
    }

    v_color = a_color;
  }
`;

const FRAGMENT_SHADER = `
  precision mediump float;
  varying vec3 v_color;
  varying float v_alpha;
  varying float v_isGlow;

  void main() {
    if (v_alpha <= 0.001) discard;
    vec2 uv = gl_PointCoord - vec2(0.5);
    float distSq = dot(uv, uv);
    if (distSq > 0.25) discard;

    float intensity;
    if (v_isGlow > 0.5) {
      // Glow atmosferico morbidissimo
      intensity = exp(-distSq * 18.0);
    } else {
      // Puntino stellare molto luminoso con micro-alone soffice
      float core = exp(-distSq * 28.0) * 1.35;
      float halo = exp(-distSq * 8.0) * 0.55;
      intensity = core + halo;
    }

    gl_FragColor = vec4(v_color, v_alpha * intensity);
  }
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r + m, g + m, b + m];
}

/**
 * Motore particellare WebGL puro fino a 40.000 particelle a 60 FPS:
 * fisica interamente nello shader GPU (zero loop CPU sui 40.000 punti),
 * blending additivo, glow soffice, dissolvenza estesa e cambio colore fluido al movimento.
 */
export const BlackScreenParticles: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { alpha: true, antialias: false, premultipliedAlpha: false });
    if (!gl) return;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) return;

    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;

    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE); // Additive blending luminoso

    const data = new Float32Array(MAX_PARTICLES * FLOATS_PER_PARTICLE);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);

    const stride = FLOATS_PER_PARTICLE * 4;
    const locOrigin = gl.getAttribLocation(program, "a_origin");
    const locVel = gl.getAttribLocation(program, "a_vel");
    const locColor = gl.getAttribLocation(program, "a_color");
    const locMeta = gl.getAttribLocation(program, "a_meta");

    gl.enableVertexAttribArray(locOrigin);
    gl.vertexAttribPointer(locOrigin, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(locVel);
    gl.vertexAttribPointer(locVel, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(locColor);
    gl.vertexAttribPointer(locColor, 3, gl.FLOAT, false, stride, 16);
    gl.enableVertexAttribArray(locMeta);
    gl.vertexAttribPointer(locMeta, 4, gl.FLOAT, false, stride, 28);

    const uRes = gl.getUniformLocation(program, "u_resolution");
    const uTime = gl.getUniformLocation(program, "u_time");
    const uDpr = gl.getUniformLocation(program, "u_dpr");

    let width = 1;
    let height = 1;
    let dpr = 1;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, parent.clientWidth);
      height = Math.max(1, parent.clientHeight);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    // Ring buffer state
    let writeIdx = 0;
    let activeCount = 0;
    let latestExpirySec = 0;
    let rafId = 0;
    let isRunning = false;
    let prevX: number | null = null;
    let prevY: number | null = null;
    let hueClock = 195;
    const startMs = performance.now();
    const single = new Float32Array(FLOATS_PER_PARTICLE);

    const nowSec = () => (performance.now() - startMs) / 1000;

    const pushParticle = (
      x: number,
      y: number,
      vx: number,
      vy: number,
      r: number,
      g: number,
      b: number,
      birth: number,
      life: number,
      size: number
    ) => {
      const base = writeIdx * FLOATS_PER_PARTICLE;
      single[0] = x;
      single[1] = y;
      single[2] = vx;
      single[3] = vy;
      single[4] = r;
      single[5] = g;
      single[6] = b;
      single[7] = birth;
      single[8] = life;
      single[9] = size;
      single[10] = Math.random();

      data.set(single, base);
      gl.bufferSubData(gl.ARRAY_BUFFER, base * 4, single);

      writeIdx = (writeIdx + 1) % MAX_PARTICLES;
      if (activeCount < MAX_PARTICLES) activeCount += 1;
      if (birth + life > latestExpirySec) latestExpirySec = birth + life;
    };

    const spawnAt = (x: number, y: number, dirX: number, dirY: number, speedMag: number, tSec: number) => {
      const perpX = -dirY;
      const perpY = dirX;
      const flow = Math.min(95, speedMag * 0.25);

      // 1. Mix di puntini piccoli, medi e grandi lungo il percorso (più luminosi)
      for (let i = 0; i < 6; i++) {
        const spread = (Math.random() - 0.5) * 26;
        const [r, g, b] = hslToRgb(hueClock + (Math.random() - 0.5) * 28, 0.98, 0.84 + Math.random() * 0.14);
        const roll = Math.random();
        const dotSize =
          roll < 0.55
            ? 1.3 + Math.random() * 1.5   // piccoli
            : roll < 0.85
            ? 3.0 + Math.random() * 1.8   // medi
            : 5.0 + Math.random() * 2.4;  // grandi (sotto la soglia 8.0 del glow)
        pushParticle(
          x + perpX * spread * 0.65,
          y + perpY * spread * 0.65,
          perpX * (Math.random() - 0.5) * 42 + dirX * flow * Math.random() * 0.5,
          perpY * (Math.random() - 0.5) * 42 + dirY * flow * Math.random() * 0.5,
          r, g, b,
          tSec,
          2.2 + Math.random() * 2.0,
          dotSize
        );
      }

      // 2. Nuvola estesa di scintille luminose (miste piccole e medie)
      for (let i = 0; i < 4; i++) {
        const angle = Math.random() * Math.PI * 2;
        const burst = 14 + Math.random() * 78;
        const [r, g, b] = hslToRgb(hueClock + (Math.random() - 0.5) * 46, 1.0, 0.78);
        const sparkSize = Math.random() < 0.75 ? 1.2 + Math.random() * 1.5 : 3.2 + Math.random() * 2.2;
        pushParticle(
          x + (Math.random() - 0.5) * 16,
          y + (Math.random() - 0.5) * 16,
          Math.cos(angle) * burst,
          Math.sin(angle) * burst,
          r, g, b,
          tSec,
          3.0 + Math.random() * 2.4,
          sparkSize
        );
      }

      // 3. Glow soffice occasionale per dare profondità atmosferica
      if (Math.random() < 0.25) {
        const [r, g, b] = hslToRgb(hueClock + (Math.random() - 0.5) * 24, 0.94, 0.66);
        pushParticle(
          x + (Math.random() - 0.5) * 14,
          y + (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 22,
          (Math.random() - 0.5) * 22,
          r, g, b,
          tSec,
          2.6 + Math.random() * 1.8,
          24 + Math.random() * 22
        );
      }
    };

    const render = () => {
      const t = nowSec();
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.uniform2f(uRes, width, height);
      gl.uniform1f(uTime, t);
      gl.uniform1f(uDpr, dpr);

      if (activeCount > 0) {
        gl.drawArrays(gl.POINTS, 0, activeCount);
      }

      if (t <= latestExpirySec + 0.1) {
        rafId = window.requestAnimationFrame(render);
      } else {
        isRunning = false;
        activeCount = 0;
        writeIdx = 0;
        prevX = null;
        prevY = null;
      }
    };

    const ensureLoop = () => {
      if (isRunning) return;
      isRunning = true;
      rafId = window.requestAnimationFrame(render);
    };

    const handleMouseMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (mx < 0 || my < 0 || mx > rect.width || my > rect.height) {
        prevX = null;
        prevY = null;
        return;
      }

      const t = nowSec();
      if (prevX === null || prevY === null) {
        hueClock = (hueClock + 2) % 360;
        spawnAt(mx, my, 1, 0, 20, t);
      } else {
        const dx = mx - prevX;
        const dy = my - prevY;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.5) {
          hueClock = (hueClock + dist * 0.35) % 360;
          const dirX = dx / dist;
          const dirY = dy / dist;
          const steps = Math.min(24, Math.max(1, Math.floor(dist / 5)));
          for (let s = 1; s <= steps; s++) {
            const frac = s / steps;
            spawnAt(prevX + dx * frac, prevY + dy * frac, dirX, dirY, dist * 8, t);
          }
        }
      }

      prevX = mx;
      prevY = my;
      ensureLoop();
    };

    const handleMouseLeave = () => {
      prevX = null;
      prevY = null;
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    document.addEventListener("mouseleave", handleMouseLeave);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseleave", handleMouseLeave);
      ro.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 block"
    />
  );
};
