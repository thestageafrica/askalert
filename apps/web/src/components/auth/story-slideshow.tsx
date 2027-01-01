'use client';

import { useEffect, useId, useState } from 'react';
import { cn } from '@askalert/ui';
import { authStorySlides, type StorySlide } from '../../lib/auth/story-slides';
import { useStagedCopy } from '../../lib/staged-wording';

export function StorySlideshow({
  compact = false,
  ambient = false,
  contentAlign = 'bottom',
  className,
}: {
  compact?: boolean;
  /** Full-bleed decorative mode: images only, no chrome. */
  ambient?: boolean;
  /** Where the slide copy sits. Desktop left panel uses middle. */
  contentAlign?: 'bottom' | 'middle';
  className?: string;
}) {
  const labelId = useId();
  const AUTH_STORY_SLIDES = authStorySlides(useStagedCopy());
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const slide = AUTH_STORY_SLIDES[index] ?? AUTH_STORY_SLIDES[0]!;
  const showChrome = !ambient;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduceMotion(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (paused || reduceMotion) {
      return;
    }
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % AUTH_STORY_SLIDES.length);
    }, ambient ? 7500 : 6000);
    return () => window.clearInterval(timer);
  }, [paused, reduceMotion, ambient]);

  return (
    <section
      aria-roledescription="carousel"
      aria-labelledby={labelId}
      className={cn(
        'relative overflow-hidden bg-navy-950 text-surface',
        compact ? 'min-h-[14rem]' : 'min-h-full',
        className,
      )}
      onMouseEnter={() => {
        if (showChrome) setPaused(true);
      }}
      onMouseLeave={() => {
        if (showChrome) setPaused(false);
      }}
      onFocusCapture={() => {
        if (showChrome) setPaused(true);
      }}
      onBlurCapture={(event) => {
        if (showChrome && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
      onTouchStart={() => {
        if (showChrome) setPaused(true);
      }}
    >
      <h2 id={labelId} className="sr-only">
        AskAlert story
      </h2>

      {AUTH_STORY_SLIDES.map((item, slideIndex) => (
        <SlidePanel
          key={item.id}
          slide={item}
          active={slideIndex === index}
          reduceMotion={reduceMotion}
          compact={compact}
          ambient={ambient}
          contentAlign={contentAlign}
        />
      ))}

      {showChrome ? (
        <div
          className={cn(
            'absolute inset-x-0 z-10 flex items-center gap-3',
            // Compact mobile strip: dots only, lifted above the overlapping form card.
            compact
              ? 'bottom-12 justify-center px-5'
              : 'bottom-0 justify-between p-5 sm:p-8',
          )}
        >
          <div className="-mx-3 flex" role="tablist" aria-label="Story slides">
            {AUTH_STORY_SLIDES.map((item, slideIndex) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={slideIndex === index}
                aria-label={`Show slide ${slideIndex + 1}: ${item.kicker}`}
                className="group flex h-11 min-w-11 items-center justify-center rounded-full px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
                onClick={() => setIndex(slideIndex)}
              >
                {/* The dot stays small; the button around it is a 44 px target. */}
                <span
                  aria-hidden
                  className={cn(
                    'block h-2.5 rounded-full transition',
                    slideIndex === index ? 'w-8 bg-orange-400' : 'w-2.5 bg-surface/35 group-hover:bg-surface/55',
                  )}
                />
              </button>
            ))}
          </div>
          {!compact ? (
            <div className="flex gap-2">
              <CarouselButton
                label="Previous slide"
                onClick={() =>
                  setIndex(
                    (current) =>
                      (current - 1 + AUTH_STORY_SLIDES.length) % AUTH_STORY_SLIDES.length,
                  )
                }
              >
                ‹
              </CarouselButton>
              <CarouselButton
                label="Next slide"
                onClick={() => setIndex((current) => (current + 1) % AUTH_STORY_SLIDES.length)}
              >
                ›
              </CarouselButton>
            </div>
          ) : null}
        </div>
      ) : null}

      <p className="sr-only" aria-live="polite">
        {slide.kicker}. {slide.headline}
      </p>
    </section>
  );
}

function SlidePanel({
  slide,
  active,
  reduceMotion,
  compact,
  ambient,
  contentAlign,
}: {
  slide: StorySlide;
  active: boolean;
  reduceMotion: boolean;
  compact: boolean;
  ambient: boolean;
  contentAlign: 'bottom' | 'middle';
}) {
  const middle = contentAlign === 'middle' && !compact && !ambient;

  return (
    <div
      role="group"
      aria-roledescription="slide"
      aria-hidden={!active}
      className={cn(
        'absolute inset-0 transition-opacity duration-700',
        active ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      <div
        className={cn(
          'absolute inset-0 bg-[radial-gradient(ellipse_80%_60%_at_20%_10%,_color-mix(in_srgb,var(--orange-500)_35%,transparent),_transparent_55%),radial-gradient(ellipse_70%_50%_at_90%_80%,_color-mix(in_srgb,var(--navy-700)_80%,transparent),_transparent_50%),linear-gradient(160deg,_var(--navy-950),_var(--navy-800)_45%,_var(--navy-900))]',
          !reduceMotion && active ? 'animate-[plans-rise_8s_ease-out]' : null,
        )}
        aria-hidden
      />
      {slide.imageSrc ? (
        <picture>
          {slide.imageWebpSrc ? (
            <source srcSet={slide.imageWebpSrc} type="image/webp" />
          ) : null}
          <img
            src={slide.imageSrc}
            alt={slide.imageAlt}
            className={cn(
              'absolute inset-0 h-full w-full object-cover',
              ambient ? 'opacity-45' : 'opacity-50',
            )}
            loading={active ? 'eager' : 'lazy'}
            decoding="async"
          />
        </picture>
      ) : null}
      <div
        className={cn(
          'absolute inset-0',
          ambient
            ? 'bg-[linear-gradient(180deg,color-mix(in_srgb,var(--navy-950)_45%,transparent),color-mix(in_srgb,var(--navy-950)_78%,transparent)_55%,var(--navy-950))]'
            : middle
              ? 'bg-[linear-gradient(180deg,color-mix(in_srgb,var(--navy-950)_40%,transparent)_0%,color-mix(in_srgb,var(--navy-950)_72%,transparent)_42%,color-mix(in_srgb,var(--navy-950)_72%,transparent)_62%,color-mix(in_srgb,var(--navy-950)_55%,transparent)_100%)]'
              : 'bg-[linear-gradient(180deg,transparent_15%,color-mix(in_srgb,var(--navy-950)_82%,transparent)_72%)]',
        )}
        aria-hidden
      />
      {!ambient ? (
        <div
          className={cn(
            'relative z-[1] flex h-full flex-col px-6 pt-10 sm:px-10',
            middle
              ? 'justify-center pb-24'
              : cn('justify-end', compact ? 'pb-20' : 'pb-20 sm:pb-24'),
          )}
        >
          <p className="text-xs font-bold uppercase tracking-[0.22em] text-orange-400">
            {slide.kicker}
          </p>
          <h3
            className={cn(
              'mt-3 max-w-xl font-extrabold tracking-tight text-balance drop-shadow-sm',
              compact ? 'text-2xl' : 'text-3xl sm:text-4xl xl:text-5xl',
            )}
          >
            {slide.headline}
          </h3>
          <p
            className={cn(
              'mt-3 max-w-md text-surface/80',
              compact ? 'text-sm' : 'text-base sm:text-lg',
            )}
          >
            {slide.body}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function CarouselButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="inline-flex size-11 items-center justify-center rounded-full border border-surface/20 bg-surface/10 text-xl text-surface backdrop-blur hover:bg-surface/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
    >
      {children}
    </button>
  );
}
