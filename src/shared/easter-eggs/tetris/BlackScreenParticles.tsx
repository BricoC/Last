import React, { useEffect, useRef } from "react";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  hue: number;
  sat: number;
  light: number;
  alpha: number;
  life: number;
  maxLife: number;
  twinkleSpeed: number;
  twinklePhase: number;
  isGlow: boolean;
  isCore: boolean;
}

/**
 * Effetto "Particles Along Path" stile After Effects:
 * scia continua, densa e luminosa con interpolazione fluida del percorso,
 * blending additivo ("lighter"), glow radiale, turbolenza organica e scintille.
 */
export const BlackScreenParticles: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const particles: Particle[] = [];
    let rafId = 0;
    let isRunning = false;
    let lastTime = 0;
    let prevX: number | null = null;
    let prevY: number | null = null;
    let headX = 0;
    let headY = 0;
    let headAlpha = 0;
    let hueClock = 195; // cyan-blu luminoso che scorre dolcemente verso indaco/oro

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const spawnAt = (x: number, y: number, dirX: number, dirY: number, speedMag: number) => {
      // Piccola deriva laterale + trascinamento lungo il percorso
      const perpX = -dirY;
      const perpY = dirX;
      const flow = Math.min(90, speedMag * 0.25);

      // 1. Particelle core brillanti lungo la spina dorsale del percorso
      const coreCount = 2;
      for (let i = 0; i < coreCount; i++) {
        const spread = (Math.random() - 0.5) * 18;
        const life = 900 + Math.random() * 650;
        particles.push({
          x: x + perpX * spread * 0.65,
          y: y + perpY * spread * 0.65,
          vx: perpX * (Math.random() - 0.5) * 32 + dirX * flow * (Math.random() * 0.55),
          vy: perpY * (Math.random() - 0.5) * 32 + dirY * flow * (Math.random() * 0.55) - 6,
          size: 1.0 + Math.random() * 2.0,
          hue: (hueClock + (Math.random() - 0.5) * 24 + 360) % 360,
          sat: 95,
          light: 82 + Math.random() * 16,
          alpha: 0.9,
          life: 0,
          maxLife: life,
          twinkleSpeed: 0.012 + Math.random() * 0.02,
          twinklePhase: Math.random() * Math.PI * 2,
          isGlow: false,
          isCore: true,
        });
      }

      // 2. Scintille / polvere che si apre dolcemente attorno alla scia
      if (Math.random() < 0.85) {
        const angle = Math.random() * Math.PI * 2;
        const burst = 14 + Math.random() * 58;
        particles.push({
          x: x + (Math.random() - 0.5) * 10,
          y: y + (Math.random() - 0.5) * 10,
          vx: Math.cos(angle) * burst,
          vy: Math.sin(angle) * burst - 10,
          size: 0.8 + Math.random() * 1.8,
          hue: (hueClock + (Math.random() - 0.5) * 40 + 360) % 360,
          sat: 100,
          light: 74,
          alpha: 0.8,
          life: 0,
          maxLife: 1400 + Math.random() * 1100,
          twinkleSpeed: 0.015 + Math.random() * 0.022,
          twinklePhase: Math.random() * Math.PI * 2,
          isGlow: false,
          isCore: false,
        });
      }

      // 3. Glow morbido tipo bokeh atmosferico (dà il volume da After Effects)
      if (Math.random() < 0.42) {
        particles.push({
          x: x + (Math.random() - 0.5) * 12,
          y: y + (Math.random() - 0.5) * 12,
          vx: (Math.random() - 0.5) * 20,
          vy: (Math.random() - 0.5) * 20 - 8,
          size: 13 + Math.random() * 24,
          hue: (hueClock + (Math.random() - 0.5) * 22 + 360) % 360,
          sat: 90,
          light: 62,
          alpha: 0.14,
          life: 0,
          maxLife: 1100 + Math.random() * 800,
          twinkleSpeed: 0,
          twinklePhase: 0,
          isGlow: true,
          isCore: false,
        });
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(48, now - lastTime || 16);
      lastTime = now;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;

      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, w, h);

      // Additive blending: dove le particelle si sovrappongono la luce si somma!
      ctx.globalCompositeOperation = "lighter";

      // Head bloom luminoso sotto il cursore mentre si muove
      if (headAlpha > 0.01) {
        const headRadius = 38;
        const grad = ctx.createRadialGradient(headX, headY, 0, headX, headY, headRadius);
        grad.addColorStop(0, `hsla(${hueClock}, 100%, 92%, ${(headAlpha * 0.65).toFixed(3)})`);
        grad.addColorStop(0.28, `hsla(${hueClock}, 95%, 65%, ${(headAlpha * 0.28).toFixed(3)})`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(headX, headY, headRadius, 0, Math.PI * 2);
        ctx.fill();
        headAlpha *= Math.pow(0.08, dt / 1000);
      } else {
        headAlpha = 0;
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          particles.splice(i, 1);
          continue;
        }

        // Turbolenza organica (curl-like drift)
        const swirl = Math.sin(p.y * 0.025 + now * 0.002 + p.twinklePhase) * 18;
        p.vx += (swirl * dt) / 1000;
        p.vy += (Math.cos(p.x * 0.02 + now * 0.002) * 10 * dt) / 1000;

        p.x += (p.vx * dt) / 1000;
        p.y += (p.vy * dt) / 1000;
        const drag = Math.pow(p.isCore ? 0.16 : 0.28, dt / 1000);
        p.vx *= drag;
        p.vy *= drag;

        const t = p.life / p.maxLife;
        // Dissolvenza ultra-soft (curva morbida senza stacchi netti)
        const fade = Math.pow(1 - t, 2.4);

        if (p.isGlow) {
          const r = p.size * (0.75 + t * 0.55);
          const a = p.alpha * fade;
          const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
          grad.addColorStop(0, `hsla(${p.hue}, ${p.sat}%, ${p.light}%, ${a.toFixed(3)})`);
          grad.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const twinkle =
            p.twinkleSpeed > 0
              ? 0.55 + 0.45 * Math.sin(now * p.twinkleSpeed + p.twinklePhase)
              : 1;
          const a = p.alpha * fade * twinkle;
          const r = p.size * (1 - t * 0.35);

          ctx.fillStyle = `hsla(${p.hue}, ${p.sat}%, ${p.light}%, ${a.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.globalCompositeOperation = "source-over";

      if (particles.length > 0 || headAlpha > 0.01) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        isRunning = false;
        prevX = null;
        prevY = null;
      }
    };

    const ensureLoop = () => {
      if (isRunning) return;
      isRunning = true;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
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

      headX = mx;
      headY = my;
      headAlpha = 0.8;

      if (prevX === null || prevY === null) {
        hueClock = (hueClock + 2) % 360;
        spawnAt(mx, my, 1, 0, 20);
      } else {
        const dx = mx - prevX;
        const dy = my - prevY;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.5) {
          // Il colore scorre fluidamente in base al movimento del mouse
          hueClock = (hueClock + dist * 0.35) % 360;
          const dirX = dx / dist;
          const dirY = dy / dist;
          // Interpolazione lungo il percorso per una scia continua anche a movimenti rapidi!
          const stepSize = 5;
          const steps = Math.min(28, Math.max(1, Math.floor(dist / stepSize)));
          for (let s = 1; s <= steps; s++) {
            const frac = s / steps;
            spawnAt(prevX + dx * frac, prevY + dy * frac, dirX, dirY, dist * 8);
          }
        }
      }

      prevX = mx;
      prevY = my;

      // Cap di sicurezza per fluidità 60fps con scia più estesa
      if (particles.length > 1400) {
        particles.splice(0, particles.length - 1400);
      }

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
