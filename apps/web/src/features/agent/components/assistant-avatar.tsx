import { useEffect, useRef } from 'react';

const gazeRadius = 180;
const orbColor = '#7186e5';
const highlight = '#b5d9ff';
const shade = '#635bcc';

function drawOrb(ctx: CanvasRenderingContext2D, phase: number) {
  const fill = (x: number, y: number, r: number, color: string | CanvasGradient) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  const glow = (x: number, y: number, r: number, color: string) => {
    const halo = ctx.createRadialGradient(x, y, 0, x, y, r);
    halo.addColorStop(0, color);
    halo.addColorStop(1, color.slice(0, 7) + '00');
    fill(x, y, r, halo);
  };
  const body = ctx.createRadialGradient(-22, -38, 2, -6, -10, 85);
  [highlight, orbColor, shade, highlight].forEach((color, i) => body.addColorStop(i / 3, color));
  glow(0, 0, 92, orbColor + '3d');
  fill(0, 0, 70, orbColor + '50');
  fill(0, 0, 66, body);
  ctx.save();
  ctx.clip();
  glow(24 * Math.cos(phase * 0.6), 62, 57, highlight);
  glow(-30, -54, 42, '#ffffff50');
  ctx.rotate(-0.52);
  ctx.fillStyle = '#ffffff99';
  ctx.beginPath();
  ctx.ellipse(0, -56, 17, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  fill(24, -51, 3.5, '#ffffffaa');
  ctx.restore();
}

export function AssistantAvatar({ latest, running }: { latest: boolean; running: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const button = el?.parentElement;
    if (!el || !button || typeof CanvasRenderingContext2D === 'undefined') return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = true,
      frame = 0,
      time = 0,
      previous = 0,
      nextBlink = 2 + Math.random() * 3;
    let x = 0,
      y = 0,
      targetX = 0,
      targetY = 0,
      lastClick = -Infinity,
      clicks = 0;
    function request() {
      if (visible && !document.hidden && !frame) frame = requestAnimationFrame(render);
    }
    const render = (now: number) => {
      frame = 0;
      const dt = previous ? Math.min(0.05, (now - previous) / 1000) : 0;
      previous = now;
      const motion = !reduced.matches;
      time += dt;
      const age = (now - lastClick) / 1000;
      const dizzy = clicks === 3 && age < 1.3;
      const happy = age < 0.55 && !dizzy;
      const pop = motion ? Math.max(0, 1 - age / 0.56) : 0;
      const squash = pop ? 0.18 * Math.sin(age * 19) * pop : 0;
      const phase = motion && latest ? time * (running ? 4 : 2) : 0;
      const breath = Math.sin(phase);
      const ease = motion ? 1 - Math.exp(-dt * 14) : 1;
      x += (targetX - x) * ease;
      y += (targetY - y) * ease;
      if (time > nextBlink + 0.18) nextBlink = time + 3 + Math.random() * 4;
      const blink = motion && latest ? Math.min(1, Math.abs(time - nextBlink - 0.09) * 12) : 1;
      const size = Math.round(el.clientWidth * window.devicePixelRatio);
      if (!size) return;
      if (el.width !== size) el.width = el.height = size;
      ctx.setTransform(size / 220, 0, 0, size / 220, size / 2, size / 2);
      ctx.clearRect(-110, -110, 220, 220);
      ctx.translate(0, 3 * breath + 48 * squash);
      ctx.rotate(dizzy && motion ? 0.25 * Math.sin(age * 22) : 0);
      ctx.scale(1 + squash - 0.012 * breath, 1 - squash + 0.012 * breath);
      drawOrb(ctx, phase);
      ctx.translate(
        19 * x + (running && motion && Math.hypot(x, y) < 0.01 ? 7 * breath : 0),
        16 * y - 3,
      );
      ctx.fillStyle = ctx.strokeStyle = '#fff';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      for (const eye of [-19, 19]) {
        ctx.beginPath();
        if (dizzy) {
          ctx.moveTo(eye - 7, -7);
          ctx.lineTo(eye + 7, 7);
          ctx.moveTo(eye + 7, -7);
          ctx.lineTo(eye - 7, 7);
          ctx.stroke();
        } else if (happy) {
          ctx.moveTo(eye - 9, 3);
          ctx.quadraticCurveTo(eye, -13, eye + 9, 3);
          ctx.stroke();
        } else {
          const height = Math.max(4, blink * 28);
          ctx.roundRect(eye - 7.5, -height / 2, 15, height, 8);
          ctx.fill();
        }
      }
      if (
        (motion && latest) ||
        happy ||
        dizzy ||
        Math.abs(x - targetX) + Math.abs(y - targetY) > 0.01
      )
        request();
    };
    // Track nearby movement without placing a hit area over the reply.
    const look = (event: PointerEvent) => {
      if (!visible || reduced.matches || event.pointerType === 'touch') return;
      const box = button.getBoundingClientRect();
      const dx = event.clientX - box.left - box.width / 2;
      const dy = event.clientY - box.top - box.height / 2;
      const distance = Math.hypot(dx, dy);
      if (distance >= gazeRadius) {
        if (targetX || targetY) reset();
        return;
      }
      // Ease back to centre across the outer 40px.
      const weight = Math.min(1, (gazeRadius - distance) / 40) / Math.max(42, distance);
      targetX = dx * weight;
      targetY = dy * weight;
      request();
    };
    function reset() {
      targetX = targetY = 0;
      request();
    }
    function stopTracking() {
      if (targetX || targetY) reset();
    }
    function tap() {
      const now = performance.now();
      clicks = now - lastClick < 500 && clicks < 3 ? clicks + 1 : 1;
      lastClick = now;
      request();
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      if (visible) request();
    });
    observer.observe(el);
    window.addEventListener('pointermove', look);
    document.documentElement.addEventListener('pointerleave', stopTracking);
    window.addEventListener('blur', stopTracking);
    window.addEventListener('scroll', stopTracking, true);
    button.addEventListener('click', tap);
    reduced.addEventListener('change', reset);
    document.addEventListener('visibilitychange', request);
    window.addEventListener('resize', request);
    request();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', look);
      document.documentElement.removeEventListener('pointerleave', stopTracking);
      window.removeEventListener('blur', stopTracking);
      window.removeEventListener('scroll', stopTracking, true);
      button.removeEventListener('click', tap);
      reduced.removeEventListener('change', reset);
      document.removeEventListener('visibilitychange', request);
      window.removeEventListener('resize', request);
    };
  }, [latest, running]);
  return (
    <button type="button" className="message-avatar assistant-avatar" aria-label="戳一下能量精灵">
      <canvas ref={canvas} aria-hidden="true" />
    </button>
  );
}
