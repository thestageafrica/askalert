import type { VendorDocumentKind } from './types';

/** What a vendor reads next to each requirement. Plain English: what it is, an example, and why we ask. */
export type DocumentCopy = {
  title: string;
  /** What to upload. */
  detail: string;
  /** A real example. */
  example: string;
  /** Why we need it. */
  why: string;
};

export const DOCUMENT_COPY: Readonly<Record<VendorDocumentKind, DocumentCopy>> = {
  government_id: {
    title: 'Your photo ID',
    detail: 'A clear photo of one government ID. All four corners must show.',
    example: 'NIN slip, driver’s licence, international passport or voter’s card.',
    why: 'We check you are a real person and that your name matches.',
  },
  selfie_with_id: {
    title: 'Selfie holding your ID',
    detail: 'A photo of your face while you hold the same ID.',
    example: 'Hold the ID next to your face. Make sure the name and photo can be read.',
    why: 'It proves the ID is yours.',
  },
  passport_photo: {
    title: 'Passport photo',
    detail: 'A plain photo of your face. This is a separate photo from the ID selfie.',
    example: 'Face the camera. Plain background. No sunglasses or cap.',
    why: 'Our team checks it when they review you. Buyers do not see it: they see the photo you choose on your Account page.',
  },
  live_face: {
    title: 'Live face check',
    detail: 'Use your camera now. We ask you to blink or turn your head.',
    example: 'Sit in good light. Look at the screen. Follow the one step we show.',
    why: 'Buyers see this face before a visit. A live check stops people using someone else’s photo.',
  },
  proof_of_address: {
    title: 'Proof of your home address',
    detail: 'One file that shows your name and your home address.',
    example: 'A utility bill, tenancy agreement or bank letter from the last 3 months.',
    why: 'You may visit buyers at home, and they may visit you. We need to know where you live.',
  },
  business_registration: {
    title: 'Business registration',
    detail: 'Your CAC certificate or registered business name document.',
    example: 'CAC certificate showing your RC number, or a BN certificate.',
    why: 'It shows the business is real. The owner’s name must match the ID.',
  },
  business_address_proof: {
    title: 'Proof of business address',
    detail: 'One file that shows the business name and its address.',
    example: 'A shop rent receipt, utility bill or CAC status report.',
    why: 'Buyers and our team can find the business.',
  },
  guarantor_id: {
    title: 'Your guarantor’s ID',
    detail: 'A clear photo of one government ID that belongs to your guarantor.',
    example: 'NIN slip, driver’s licence or international passport.',
    why: 'If something goes wrong, we can reach someone who knows you.',
  },
  work_sample: {
    title: 'A sample of your work',
    detail: 'Add at least one photo of work you have done.',
    example: 'A fixed pipe, a finished hairstyle, or a lesson plan you wrote.',
    why: 'Buyers trust what they can see.',
  },
  licence: {
    title: 'Licence',
    detail: 'The licence or approval your service needs by law.',
    example: 'The licence document with your name and an expiry date.',
    why: 'Some services are regulated. We cannot list them without it.',
  },
};

export const GUARANTOR_COPY = {
  title: 'Your guarantor',
  detail: 'Someone who knows you well and can vouch for you. Not you, and not someone who lives with you.',
  nameExample: 'A relative, a former employer or a community leader.',
  why: 'Your services happen face to face. A guarantor adds trust for buyers and for us.',
  phoneHint: 'We keep the number private. Only our team can see it, and every look is logged.',
} as const;

export const LIVE_FACE_PRIVACY =
  'Buyers see this face before a visit. It is not shown on your public profile. Our team keeps it for a limited time, then deletes it.';
