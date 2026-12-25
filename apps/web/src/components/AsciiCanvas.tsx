"use client";

import { useEffect, useRef } from "react";

/**
 * Interactive monochrome + ember-accent ASCII halftone dot/glyph field.
 * Used in the editorial showcase and proof cards on the landing page.
 */
export function AsciiHalftoneField({
  variant = "light",
  className = "",
  density = 13,
  seed = 1,
}: {
  variant?: "light" | "dark" | "stone";
  className?: string;
  density?: number;
  seed?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const chars = variant === "light" ? " .·:+*#%@" : " .:-=+*#%01";
    const pointer = { x: -9999, y: -9999, active: false };
    let rafId = 0;
    let width = 0;
    let height = 0;
    let cols = 0;
    let rows = 0;
    let lastTime = 0;
    let paint: ((time: number) => void) | null = null;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(width / density);
      rows = Math.ceil(height / density);
      paint?.(lastTime);
    };

    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.active = true;
    };
    const onLeave = () => {
      pointer.active = false;
      pointer.x = -9999;
      pointer.y = -9999;
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);

    const draw = (time: number) => {
      lastTime = time;
      const t = prefersReduced ? 0 : time * 0.00075;
      ctx.clearRect(0, 0, width, height);
      ctx.font = `500 ${Math.max(9, density - 2)}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let r = 0; r < rows; r++) {
        const ny = r / Math.max(1, rows - 1);
        for (let c = 0; c < cols; c++) {
          const nx = c / Math.max(1, cols - 1);
          const x = c * density + density * 0.5;
          const y = r * density + density * 0.5;

          // Organic clustered point-cloud topology inspired by PlayerZero's halftone art
          const w1 = Math.sin(nx * 5.2 + seed * 1.7 + t * 1.1) * Math.cos(ny * 4.4 - t * 0.7);
          const w2 = Math.sin((nx + ny) * 8.1 - seed * 2.3 + t * 0.6);
          const w3 = Math.cos(Math.hypot(nx - 0.68, ny - 0.46) * 11.0 - t * 0.9);
          let field = w1 * 0.46 + w2 * 0.32 + w3 * 0.34;

          // Shape mask: cluster density asymmetrically on the right side for editorial flow
          const mask =
            variant === "light"
              ? Math.max(0, (nx - 0.14) * 1.15) * (1 - Math.abs(ny - 0.52) * 1.05)
              : variant === "stone"
                ? Math.max(0.05, 0.95 - Math.hypot(nx - 0.72, ny - 0.44) * 1.18)
                : Math.max(0.05, 1.05 - Math.hypot(nx - 0.58, ny - 0.58) * 1.12);

          field = field * mask + mask * 0.32;

          let hoverBoost = 0;
          if (pointer.active) {
            const dist = Math.hypot(x - pointer.x, y - pointer.y);
            if (dist < 110) {
              hoverBoost = (1 - dist / 110) * 0.72;
              field += hoverBoost;
            }
          }

          if (field < 0.1) continue;

          const norm = Math.min(1, field);
          const idx = Math.min(chars.length - 1, Math.floor(norm * (chars.length - 1)));
          const ch = chars[idx];
          if (!ch || ch === " ") continue;

          if (variant === "light") {
            if (hoverBoost > 0.28) {
              ctx.fillStyle = `rgba(255, 92, 22, ${0.5 + norm * 0.48})`;
            } else {
              ctx.fillStyle = `rgba(22, 22, 20, ${0.18 + norm * 0.48})`;
            }
          } else if (variant === "stone") {
            if (hoverBoost > 0.3) {
              ctx.fillStyle = `rgba(255, 255, 255, ${0.42 + norm * 0.52})`;
            } else {
              ctx.fillStyle = `rgba(24, 22, 19, ${0.18 + norm * 0.4})`;
            }
          } else {
            if (hoverBoost > 0.24 || (norm > 0.72 && Math.sin(c * 1.9 + r) > 0.42)) {
              ctx.fillStyle = `rgba(255, 100, 26, ${0.32 + norm * 0.56})`;
            } else {
              ctx.fillStyle = `rgba(235, 235, 238, ${0.1 + norm * 0.38})`;
            }
          }

          ctx.fillText(ch, x, y);
        }
      }

      if (!prefersReduced) {
        rafId = requestAnimationFrame(draw);
      }
    };

    paint = draw;
    draw(0);
    if (!prefersReduced) {
      rafId = requestAnimationFrame(draw);
    }

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
    };
  }, [variant, density, seed]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      aria-hidden="true"
      style={{ display: "block", width: "100%", height: "100%" }}
    />
  );
}

/**
 * Signature monumental ASCII matrix terrain footer inspired by PlayerZero's bottom band.
 * Sculpted mountain/depth-wave of monochrome density glyphs rising from black,
 * with subtle ember-orange highlights and smooth interactive cursor luminance.
 */
export function AsciiFooterMatrix({ className = "" }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const glyphs = " .:-=+*#%@01";
    const cellW = 10;
    const cellH = 12;
    const pointer = { x: -9999, y: -9999, active: false };
    let rafId = 0;
    let width = 0;
    let height = 0;
    let cols = 0;
    let rows = 0;
    let lastTime = 0;
    let paint: ((time: number) => void) | null = null;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(width / cellW);
      rows = Math.ceil(height / cellH);
      paint?.(lastTime);
    };

    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.active = true;
    };
    const onLeave = () => {
      pointer.active = false;
      pointer.x = -9999;
      pointer.y = -9999;
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);

    const draw = (time: number) => {
      lastTime = time;
      const t = prefersReduced ? 0 : time * 0.00055;
      ctx.clearRect(0, 0, width, height);
      ctx.font = `500 10px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let c = 0; c < cols; c++) {
        const nx = c / Math.max(1, cols - 1);

        // Dual sculpted peak silhouette resembling a settlement depth mountain rising from horizon
        const centerPeak = Math.exp(-Math.pow((nx - 0.5) / 0.25, 2)) * 0.68;
        const leftShoulder = Math.exp(-Math.pow((nx - 0.14) / 0.2, 2)) * 0.42;
        const rightShoulder = Math.exp(-Math.pow((nx - 0.86) / 0.2, 2)) * 0.44;
        const ripple =
          Math.sin(nx * 19 + t * 1.4) * 0.055 +
          Math.cos(nx * 33 - t * 0.9) * 0.032 +
          Math.sin(nx * 7 + t * 0.6) * 0.04;
        const ridgeHeight = Math.min(0.98, 0.2 + centerPeak + leftShoulder + rightShoulder + ripple);

        for (let r = 0; r < rows; r++) {
          const ny = 1 - r / Math.max(1, rows - 1); // 0 bottom, 1 top
          if (ny > ridgeHeight) continue;

          const x = c * cellW + cellW * 0.5;
          const y = r * cellH + cellH * 0.5;

          const depth = 1 - ny / Math.max(0.01, ridgeHeight); // 0 at crest, 1 at floor
          const noise =
            0.5 +
            0.5 *
              Math.sin(c * 0.55 + r * 0.42 + t * 1.6) *
              Math.cos(c * 0.23 - r * 0.68 - t * 1.1);
          const scan =
            0.5 + 0.5 * Math.sin(r * 0.8 - t * 2.4 + Math.sin(c * 0.18) * 3.0);

          let intensity = (0.28 + depth * 0.62) * (0.58 + noise * 0.42);
          // Subtle brighter horizontal ledger stripes like in the PlayerZero footer graphic
          if (scan > 0.86) intensity += 0.16;

          // Bright rim near the mountain crest
          const isCrest = ny > ridgeHeight - 0.11;
          if (isCrest) intensity = Math.max(intensity, 0.52 + noise * 0.35);

          // Cursor illumination
          let hover = 0;
          if (pointer.active) {
            const d = Math.hypot(x - pointer.x, y - pointer.y);
            if (d < 130) {
              hover = 1 - d / 130;
              intensity += hover * 0.55;
            }
          }

          intensity = Math.min(1, intensity);
          if (intensity < 0.18) continue;

          const hash = Math.abs(Math.sin(c * 12.9898 + r * 78.233 + Math.floor(t * 2.5) * 0.3));
          const charIdx = Math.min(
            glyphs.length - 1,
            Math.floor(intensity * (glyphs.length - 1) * (0.7 + hash * 0.38)),
          );
          const ch = glyphs[charIdx];
          if (!ch || ch === " ") continue;

          if (hover > 0.34) {
            ctx.fillStyle = `rgba(255, 118, 42, ${Math.min(1, 0.56 + hover * 0.44)})`;
          } else if (isCrest && hash > 0.88) {
            ctx.fillStyle = `rgba(255, 122, 48, ${0.5 + intensity * 0.45})`;
          } else if (intensity > 0.7) {
            ctx.fillStyle = `rgba(248, 248, 250, ${0.58 + (intensity - 0.7) * 1.35})`;
          } else {
            ctx.fillStyle = `rgba(205, 205, 212, ${0.18 + intensity * 0.62})`;
          }

          ctx.fillText(ch, x, y);
        }
      }

      if (!prefersReduced) {
        rafId = requestAnimationFrame(draw);
      }
    };

    paint = draw;
    draw(0);
    if (!prefersReduced) {
      rafId = requestAnimationFrame(draw);
    }

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      aria-hidden="true"
      style={{ display: "block", width: "100%", height: "100%" }}
    />
  );
}
