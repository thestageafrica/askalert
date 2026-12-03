/** Sanitised Meta webhook fixtures (fake numbers only). */

export const fixtureTextMessage = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: {
              display_phone_number: '15550001111',
              phone_number_id: 'PNID_TEST',
            },
            contacts: [{ profile: { name: 'Test Buyer' }, wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.TEXT_1',
                timestamp: '1710000000',
                type: 'text',
                text: { body: 'I need a shortlet in Lekki' },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureTwoMessages = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            contacts: [{ profile: { name: 'Test Buyer' }, wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.TEXT_A',
                timestamp: '1710000010',
                type: 'text',
                text: { body: 'Second' },
              },
              {
                from: '2348011111111',
                id: 'wamid.TEXT_B',
                timestamp: '1710000005',
                type: 'text',
                text: { body: 'First' },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureButtonReply = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            contacts: [{ wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.BTN_1',
                timestamp: '1710000100',
                type: 'interactive',
                interactive: {
                  type: 'button_reply',
                  button_reply: { id: 'category:shortlets', title: 'Shortlets' },
                },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureListReply = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            contacts: [{ wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.LIST_1',
                timestamp: '1710000200',
                type: 'interactive',
                interactive: {
                  type: 'list_reply',
                  list_reply: { id: 'type:apartment', title: 'Apartment' },
                },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureImage = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            contacts: [{ wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.IMG_1',
                timestamp: '1710000300',
                type: 'image',
                image: {
                  id: 'media-img-1',
                  mime_type: 'image/jpeg',
                  sha256: 'abc',
                  caption: 'Room photo',
                },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureAudio = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            contacts: [{ wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.AUD_1',
                timestamp: '1710000400',
                type: 'audio',
                audio: { id: 'media-aud-1', mime_type: 'audio/ogg' },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureLocation = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            contacts: [{ wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.LOC_1',
                timestamp: '1710000500',
                type: 'location',
                location: {
                  latitude: 6.45,
                  longitude: 3.45,
                  name: 'Lekki Phase 1',
                  address: 'Lagos',
                },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureReaction = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            contacts: [{ wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.REACT_1',
                timestamp: '1710000600',
                type: 'reaction',
                reaction: { message_id: 'wamid.TEXT_1', emoji: '👍' },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureUnsupported = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            contacts: [{ wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.UNK_1',
                timestamp: '1710000700',
                type: 'sticker',
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureFailedStatus = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            statuses: [
              {
                id: 'wamid.OUT_1',
                status: 'failed',
                timestamp: '1710000800',
                errors: [{ code: 131026, title: 'Message undeliverable' }],
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureStop = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            contacts: [{ wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.STOP_1',
                timestamp: '1710000900',
                type: 'text',
                text: { body: 'STOP' },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureStart = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID_TEST' },
            contacts: [{ wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.START_1',
                timestamp: '1710001000',
                type: 'text',
                text: { body: 'START' },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureOtherPhoneNumberId = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_TEST',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'OTHER_PNID' },
            contacts: [{ wa_id: '2348011111111' }],
            messages: [
              {
                from: '2348011111111',
                id: 'wamid.OTHER_1',
                timestamp: '1710001100',
                type: 'text',
                text: { body: 'hello' },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const fixtureMalformed = { not: 'a webhook' };
