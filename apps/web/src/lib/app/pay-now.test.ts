import { describe, expect, it } from 'vitest';
import { singleFlight } from './pay-now';

describe('one request for one tap', () => {
  it('drops a second tap while the first is on its way, and is free again after it', async () => {
    const flight = singleFlight();
    let sent = 0;
    const work = async () => { sent += 1; await Promise.resolve(); return false; };
    await Promise.all([flight.run(work), flight.run(work), flight.run(work)]);
    expect(sent).toBe(1);
    await flight.run(work);
    expect(sent).toBe(2);
  });
  it('stays shut once the page is leaving, until it is freed, and opens after a failure', async () => {
    const flight = singleFlight();
    let sent = 0;
    await flight.run(async () => { sent += 1; return true; });
    await flight.run(async () => { sent += 1; return true; });
    expect(sent).toBe(1);
    flight.free();
    await expect(flight.run(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await flight.run(async () => { sent += 1; return false; });
    expect(sent).toBe(2);
  });
});
