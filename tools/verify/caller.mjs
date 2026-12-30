/** Run `fn` as a Supabase-style caller: a role plus JWT claims, in one transaction. */
export function makeCaller(client) {
  return async function as({ role, sub = null, email = null, aal = role === 'authenticated' ? 'aal2' : null, sessionId = null, amr = null }, fn) {
    await client.query('begin');
    try {
      // A signed-in caller has passed the second step unless a scenario says aal1.
      const claims = JSON.stringify({ role, ...(sub ? { sub } : {}), ...(email ? { email } : {}), ...(aal ? { aal } : {}), ...(sessionId ? { session_id: sessionId } : {}), ...(amr ? { amr } : {}) });
      await client.query(`set local role ${role}`);
      await client.query("select set_config('request.jwt.claims', $1, true)", [claims]);
      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  };
}
