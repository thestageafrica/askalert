import type { StagedCopy } from '@askalert/core';
export type StorySlide = {
  id: string;
  kicker: string;
  headline: string;
  body: string;
  /** Preferred lightweight image. */
  imageSrc?: string;
  /** Optional WebP for browsers that support it. */
  imageWebpSrc?: string;
  imageAlt: string;
};

/** The slides for the current wording. Pass the copy from useStagedCopy(); the neutral copy gives the first-paint slides. */
export const authStorySlides = (copy: StagedCopy): StorySlide[] => [
  {
    id: 'ask',
    kicker: 'Ask',
    headline: 'Tell AskAlert what you need.',
    body: 'Shortlets, events, home care and more, in Lagos, Nigeria.',
    imageSrc: '/brand/askalert-images-1.jpg',
    imageAlt: 'AskAlert marketplace scene',
  },
  {
    id: 'alert',
    kicker: 'Alert',
    headline: 'We ask verified vendors. You get alerted.',
    body: 'Compare real offers without chasing anyone.',
    imageSrc: '/brand/askalert-images-2.jpg',
    imageAlt: 'Vendors responding to a request',
  },
  {
    id: 'delivered',
    kicker: 'Delivered',
    headline: 'Pick the best. Pay safely. Done.',
    body: copy.storySlideBody,
    imageSrc: '/brand/askalert-images-3.jpg',
    imageAlt: copy.storySlideAlt,
  },
  {
    id: 'control',
    kicker: 'In control',
    headline: copy.controlHeadline,
    body: copy.controlBody,
    imageSrc: '/brand/askalert-images-4.jpg',
    imageWebpSrc: '/brand/askalert-images-4.webp',
    imageAlt: copy.controlAlt,
  },
  {
    id: 'vendors',
    kicker: 'For vendors',
    headline: 'Get customers who are ready to book.',
    body: 'Join free. Be found by people with real requests.',
    imageSrc: '/brand/admin-login-bg.jpg',
    imageAlt: 'Lagos vendor ready for customers',
  },
];
