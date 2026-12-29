/** Words for the switches about paying vendors and paying in parts. They are two different things. */
export const TRANSFER_SWITCH = {
  label: 'Bank transfers to vendors',
  help: 'On: staff can send an approved vendor payout by Flutterwave bank transfer. Off: staff pay every vendor by hand. It does not change how buyers pay.',
} as const;
export const PARTS_SWITCH = {
  label: 'Paying in parts',
  elsewhere: 'Looking for paying in parts? It has its own switch under',
  link: 'Settings, Features',
} as const;
