/**
 * Raise an admin alert right away for a queue or drain failure. Queue name and error code only: nothing from the job,
 * no names, no phone numbers, no message text. The database keeps one alert per queue and code per hour.
 */
// deno-lint-ignore no-explicit-any
export async function raiseJobAlert(client: any, queue: string, code: string): Promise<void> {
  try {
    await client.rpc('ops_raise_job_alert', { p_queue: queue.slice(0, 60), p_code: code.slice(0, 80) });
  } catch {
    // An alert that cannot be raised must never stop the drain.
  }
}
