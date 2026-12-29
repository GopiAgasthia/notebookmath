import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

let activeMM: gsap.MatchMedia | null = null;
let sheenCleanups: Array<() => void> = [];

export function destroyMotion(): void {
  sheenCleanups.forEach((fn) => fn());
  sheenCleanups = [];
  if (activeMM) {
    activeMM.revert();
    activeMM = null;
  }
  ScrollTrigger.getAll().forEach((st) => st.kill());
}

export interface MotionOptions {
  view: 'studio' | 'examples' | 'prompts';
  animateEntrance: boolean;
  onScrollProgress?: (progress: number) => void;
}

export function initViewMotion(options: MotionOptions): void {
  destroyMotion();

  const mm = gsap.matchMedia();
  activeMM = mm;

  mm.add(
    {
      isDesktop: '(min-width: 900px)',
      reduceMotion: '(prefers-reduced-motion: reduce)',
    },
    (context) => {
      const { isDesktop, reduceMotion } = context.conditions ?? {};

      // Global scroll-progress driver for the WebGL 3D manifold camera
      if (options.onScrollProgress) {
        ScrollTrigger.create({
          start: 'top top',
          end: 'max',
          onUpdate: (self) => {
            options.onScrollProgress?.(self.progress);
          },
        });
      }

      if (reduceMotion) {
        gsap.set('[data-reveal]', { autoAlpha: 1, y: 0 });
        return;
      }

      // Staggered entrance timeline (transform + autoAlpha only per gsap-performance)
      if (options.animateEntrance) {
        const heroEls = document.querySelectorAll('[data-hero-enter]');
        if (heroEls.length) {
          gsap.fromTo(
            heroEls,
            { autoAlpha: 0, y: 18 },
            {
              autoAlpha: 1,
              y: 0,
              duration: 0.62,
              stagger: 0.07,
              ease: 'power3.out',
              clearProps: 'transform',
            }
          );
        }
      }

      // Subtle scroll-linked parallax on the studio hero drafting strip
      const stageHero = document.querySelector('.stage-hero');
      if (stageHero && options.view === 'studio') {
        gsap.to(stageHero, {
          y: -26,
          autoAlpha: 0.35,
          ease: 'none',
          scrollTrigger: {
            trigger: stageHero,
            start: 'top top',
            end: 'bottom top',
            scrub: 0.7,
          },
        });
      }

      // Batched scroll reveals for cards, pipeline steps, and preset gallery
      const revealEls = gsap.utils.toArray<HTMLElement>('[data-reveal]');
      if (revealEls.length) {
        gsap.set(revealEls, { autoAlpha: 0, y: 20 });
        ScrollTrigger.batch(revealEls, {
          start: 'top 90%',
          once: true,
          interval: 0.08,
          batchMax: 6,
          onEnter: (batch) => {
            gsap.to(batch, {
              autoAlpha: 1,
              y: 0,
              duration: 0.52,
              stagger: 0.06,
              ease: 'power3.out',
              overwrite: true,
              clearProps: 'transform',
            });
          },
        });
      }

      // Subtle cursor-reactive sheen on interactive obsidian glass cards
      if (isDesktop) {
        document.querySelectorAll<HTMLElement>('[data-sheen]').forEach((card) => {
          const onMove = (e: PointerEvent) => {
            const rect = card.getBoundingClientRect();
            const x = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 100;
            const y = ((e.clientY - rect.top) / Math.max(rect.height, 1)) * 100;
            card.style.setProperty('--mx', `${x.toFixed(1)}%`);
            card.style.setProperty('--my', `${y.toFixed(1)}%`);
          };
          card.addEventListener('pointermove', onMove, { passive: true });
          sheenCleanups.push(() => card.removeEventListener('pointermove', onMove));
        });

        // Ultra-subtle tactile tilt on paper sheet preview (<= 1.6deg keeps KaTeX razor sharp)
        const stage = document.getElementById('paper-stage-wrap');
        const paper = document.getElementById('sheet-preview-frame');
        if (stage && paper) {
          const rotXTo = gsap.quickTo(paper, 'rotationX', { duration: 0.45, ease: 'power3.out' });
          const rotYTo = gsap.quickTo(paper, 'rotationY', { duration: 0.45, ease: 'power3.out' });
          const onStageMove = (e: PointerEvent) => {
            const r = stage.getBoundingClientRect();
            const nx = (e.clientX - r.left) / Math.max(r.width, 1) - 0.5;
            const ny = (e.clientY - r.top) / Math.max(r.height, 1) - 0.5;
            rotYTo(nx * 1.6);
            rotXTo(-ny * 1.4);
          };
          const onStageLeave = () => {
            rotXTo(0);
            rotYTo(0);
          };
          stage.addEventListener('pointermove', onStageMove, { passive: true });
          stage.addEventListener('pointerleave', onStageLeave, { passive: true });
          sheenCleanups.push(() => {
            stage.removeEventListener('pointermove', onStageMove);
            stage.removeEventListener('pointerleave', onStageLeave);
          });
        }
      }

      // Scroll progress hairline bar at top
      const progressBar = document.getElementById('scroll-progress-bar');
      if (progressBar) {
        gsap.fromTo(
          progressBar,
          { scaleX: 0 },
          {
            scaleX: 1,
            ease: 'none',
            scrollTrigger: {
              start: 'top top',
              end: 'max',
              scrub: 0.25,
            },
          }
        );
      }
    }
  );
}

export function animateSheetSwap(): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const paper = document.getElementById('sheet-preview-frame');
  if (!paper) return;
  gsap.fromTo(
    paper,
    { y: 10, scale: 0.992 },
    { y: 0, scale: 1, duration: 0.34, ease: 'power3.out', overwrite: 'auto' }
  );
}

export function animateLintDrawer(): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const drawer = document.getElementById('lint-drawer-panel');
  if (!drawer) return;
  gsap.fromTo(
    drawer,
    { x: 24, autoAlpha: 0 },
    { x: 0, autoAlpha: 1, duration: 0.28, ease: 'power3.out', clearProps: 'transform' }
  );
}

export function refreshScrollTriggers(): void {
  ScrollTrigger.refresh();
}
