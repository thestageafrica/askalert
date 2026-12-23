import { sweep } from '../p24x-fixtures.mjs';

export const title = 'Lockdown: every other function no browser needs';

export const tests = [...sweep('rest', 'remaining functions')];
