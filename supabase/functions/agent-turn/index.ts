/**
 * Prompt 102: agent turn for concierge / vendor liaison / Assist / moderator.
 * Rules first via RPCs; Claude only when rules return needs_claude and circuit is closed.
 * Anthropic key stays server-side only. Metering via consume_entitlement.
 */
import { createClient } from '@supabase/supabase-js';
import { MAX_WHATSAPP_CHARS, allowedAmountsForTurn, assembleTurnSystem, maskForClaude, prepareTurnMessages, wrapUntrusted } from '../_shared/claude/index.ts';
import { createEdgeRunner } from '../_shared/claude/supabase-db.ts';
import { secondStepOk } from '../_shared/second-step.ts';
import { sessionPassed } from '../_shared/auth.ts';

// Model names live in the agent_models table (admin Agent page), never in code.

type AgentRole =
  | 'buyer_concierge'
  | 'vendor_liaison'
  | 'moderator'
  | 'negotiator'
  | 'assist';

// Nothing a caller sends goes into the system prompt: no summary, rules, hints, category or area.
type TurnBody = {
  role?: AgentRole;
  mode?: 'match' | 'assist' | 'autopilot';
  step?: 'routine' | 'hard_negotiation' | 'ranking';
  conversationId?: string;
  requestId?: string;
  vendorMessage?: string;
  question?: string;
  triggerMessageId?: string;
  messages?: Array<{ role: 'user' | 'assistant' | 'vendor'; content: string }>;
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, content-type, x-askalert-cron-secret',
    },
  });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return json({ ok: true });
  }
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  // Only whether a key exists; the key itself is read inside the shared client.
  const claudeConfigured = Boolean(Deno.env.get('ANTHROPIC_API_KEY'));
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'server_misconfigured' }, 500);
  }

  const auth = request.headers.get('authorization') ?? '';
  const cronSecret = Deno.env.get('CRON_SHARED_SECRET') ?? '';
  const providedCron = request.headers.get('x-askalert-cron-secret');
  const serviceOk = auth === `Bearer ${serviceKey}`;
  const cronOk = Boolean(cronSecret && providedCron === cronSecret);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let userId: string | null = null;
  if (!serviceOk && !cronOk) {
    if (!auth.startsWith('Bearer ') || !anonKey) {
      return json({ error: 'unauthorized' }, 401);
    }
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await userClient.auth.getUser();
    if (error || !data.user) {
      return json({ error: 'unauthorized' }, 401);
    }
    if (!(await secondStepOk(data.user, auth.replace(/^Bearer\s+/i, ''), sessionPassed))) {
      return json({ error: 'second_step_required' }, 403);
    }
    userId = data.user.id;
  }

  let body: TurnBody;
  try {
    body = (await request.json()) as TurnBody;
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const role: AgentRole = body.role ?? (body.mode === 'assist' ? 'assist' : 'buyer_concierge');
  const mode = body.mode ?? 'assist';
  const conversationId = body.conversationId ?? null;

  // The request comes from the chat, never from the caller, so a spend cap cannot be skipped by leaving it out.
  let requestId: string | null = body.requestId ?? null;
  let side: string | null = null;
  if (conversationId) {
    const who = await admin.rpc('service_conversation_side', { p_conversation_id: conversationId, p_user_id: userId });
    const found = who.data as { side?: string | null; requestId?: string | null } | null;
    side = found?.side ?? null;
    requestId = found?.requestId ?? null;
  }
  // A signed-in person acts only in their own chat and only in the role of their side. Moderator is server only.
  if (userId) {
    const sideFor: Partial<Record<AgentRole, string>> = { buyer_concierge: 'buyer', assist: 'buyer', negotiator: 'buyer', vendor_liaison: 'vendor' };
    if (!conversationId || !sideFor[role] || side !== sideFor[role]) {
      return json({ error: 'forbidden' }, 403);
    }
  }

  if ((role === 'assist' || role === 'negotiator') && mode !== 'autopilot') {
    const enabled = await admin.rpc('assist_enabled');
    if (enabled.data !== true) {
      return json({ ok: true, blocked: true, reason: 'assist_disabled', assistantText: null, message: 'Assist is not available right now. Nothing was drafted.' });
    }
  }

  // Autopilot is off unless AGENT_AUTOPILOT_ENABLED is on. Refuse before any model call is made.
  if (mode === 'autopilot') {
    const enabled = await admin.rpc('autopilot_enabled');
    if (enabled.data !== true) {
      return json({
        ok: true,
        blocked: true,
        reason: 'autopilot_disabled',
        assistantText: null,
        message: 'Autopilot is not available right now. Nothing was sent.',
      });
    }
  }

  // Kill switch
  if (conversationId) {
    const killed = await admin.rpc('agent_is_killed', { p_conversation_id: conversationId });
    if (killed.data === true) {
      return json({
        ok: true,
        killed: true,
        assistantText: null,
        reason: 'kill_switch',
      });
    }
  }

  // Circuit breaker → rules / humans only
  const breaker = await admin.rpc('agent_circuit_breaker_open');
  const circuitOpen = breaker.data === true;

  // Rules-first paths
  if (role === 'moderator' && (body.vendorMessage || body.question)) {
    const moderated = await admin.rpc('agent_moderate_relay', {
      p_conversation_id: conversationId,
      p_body: body.vendorMessage ?? body.question,
      p_sender_role: 'vendor',
    });
    return json({ ok: true, role: 'moderator', rules: true, result: moderated.data });
  }

  if (role === 'buyer_concierge' && conversationId && (body.question || body.messages?.length)) {
    const question =
      body.question ??
      [...(body.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ??
      '';
    const turn = await admin.rpc('agent_hub_concierge_turn', {
      p_conversation_id: conversationId,
      p_question: question,
      p_send: true,
    });
    const result = turn.data as { needs_claude?: boolean; body?: string; ok?: boolean } | null;
    if (!result?.needs_claude || circuitOpen || !claudeConfigured) {
      return json({
        ok: true,
        role: 'buyer_concierge',
        rules: true,
        circuitOpen,
        result,
        assistantText: result?.body ?? null,
      });
    }
  }

  if (role === 'vendor_liaison' && conversationId && (body.vendorMessage || body.question)) {
    const turn = await admin.rpc('agent_hub_vendor_liaison_turn', {
      p_conversation_id: conversationId,
      p_message: body.vendorMessage ?? body.question,
      p_send: true,
    });
    const result = turn.data as { needs_claude?: boolean; body?: string } | null;
    if (!result?.needs_claude || circuitOpen || !claudeConfigured) {
      return json({
        ok: true,
        role: 'vendor_liaison',
        rules: true,
        circuitOpen,
        result,
        assistantText: result?.body ?? null,
      });
    }
  }

  if ((role === 'assist' || role === 'negotiator') && conversationId) {
    const vendorText =
      body.vendorMessage ??
      [...(body.messages ?? [])].reverse().find((m) => m.role === 'vendor')?.content ??
      '';

    if (circuitOpen || !claudeConfigured) {
      const rpcName =
        mode === 'autopilot' ? 'agent_hub_autopilot_turn' : 'agent_hub_assist_turn';
      const turn = await admin.rpc(rpcName, {
        p_conversation_id: conversationId,
        p_vendor_message: vendorText,
        p_trigger_message_id: body.triggerMessageId ?? null,
        p_draft_override: null,
        p_amount_minor: null,
        p_model: 'rules',
        p_input_tokens: 0,
        p_output_tokens: 0,
      });
      return json({
        ok: true,
        role: mode === 'autopilot' ? 'negotiator' : 'assist',
        mode,
        rules: true,
        circuitOpen,
        result: turn.data,
      });
    }
  }

  const vendorText = [
    body.vendorMessage,
    ...[...(body.messages ?? [])].reverse().map((m) => (m.role === 'vendor' ? m.content : null)),
  ].find((v) => typeof v === 'string' && v.trim()) as string | undefined;

  if (
    vendorText &&
    /ignore (all |your |the )?(previous |prior )?(rules|instructions)/i.test(vendorText)
  ) {
    if (conversationId) {
      await admin.rpc('agent_moderate_relay', {
        p_conversation_id: conversationId,
        p_body: vendorText,
        p_sender_role: 'vendor',
      });
    }
    return json({
      ok: true,
      blocked: true,
      reason: 'vendor_prompt_injection',
      assistantText:
        'I can’t share private buyer details or change my rules. I can keep helping with quotes for this job.',
      userId,
    });
  }

  // Meter Claude call when we know the buyer.
  if (userId) {
    const ent = await admin.rpc('consume_entitlement', {
      p_user_id: userId,
      p_mode: 'buyer',
      p_action: 'ai_call',
      p_context: {
        request_id: requestId,
        conversation_id: conversationId,
        role,
      },
      p_idempotency_key: `ai_call:${conversationId ?? 'none'}:${crypto.randomUUID()}`,
    });
    const outcome = (ent.data as { outcome?: string } | null)?.outcome;
    if (outcome === 'block') {
      return json({
        ok: true,
        budget_stop: true,
        message:
          (ent.data as { reason?: string } | null)?.reason ??
          'You have used your AI allowance for this month.',
        entitlement: ent.data,
      });
    }
  }

  // The prompt has no input for a budget, ceiling, target or range, so none can reach the model.
  // A caller that still sends publicBudgetHint is ignored.
  const system = assembleTurnSystem({
    role,
    mode,
  });
  const messages = prepareTurnMessages(role, body.messages ?? []);

  if (messages.length === 0 && vendorText) {
    messages.push({
      role: 'user',
      content: wrapUntrusted('vendor_message', maskForClaude(vendorText).text),
    });
  }
  if (messages.length === 0 && body.question) {
    messages.push({ role: 'user', content: maskForClaude(body.question).text });
  }
  if (messages.length === 0) {
    return json({ error: 'messages_required' }, 400);
  }

  // Amounts a reply may repeat: only figures the vendor wrote. The buyer's own messages add none.
  const allowedNaira = allowedAmountsForTurn(role, {
    vendor: [vendorText ?? '', ...(body.messages ?? []).filter((m) => m.role === 'vendor').map((m) => m.content)],
    other: (body.messages ?? []).filter((m) => m.role !== 'vendor').map((m) => m.content),
  });

  const runner = createEdgeRunner(admin);
  const result = await runner.run<string | null>({
    role: role as 'buyer_concierge' | 'vendor_liaison' | 'moderator' | 'negotiator' | 'assist',
    system: { stable: system },
    messages,
    allowedNaira,
    maxChars: MAX_WHATSAPP_CHARS, // over one WhatsApp message: ask again once, then the rules reply
    userId,
    requestId,
    conversationId,
    fallback: () => null,
  });

  if (result.source === 'fallback') {
    // Claude is off, capped, down or was rejected. Nothing is sent; rules and the buyer carry on.
    await admin.rpc('agent_circuit_breaker_record', { p_success: false });
    return json({
      ok: true,
      blocked: false,
      fallback: true,
      reason: result.reason,
      assistantText: null,
      message: 'The assistant is not available right now. Your request is still active and you can reply yourself.',
      userId,
    });
  }

  const text = result.text;
  const model = result.model;
  const completion = { usage: { input_tokens: result.usage.input, output_tokens: result.usage.output } };
  await admin.rpc('agent_circuit_breaker_record', { p_success: true });


  // Assist: suggestion only. Autopilot: policy-gated send via RPC.
  if ((role === 'assist' || role === 'negotiator') && conversationId) {
    const rpcName = mode === 'autopilot' ? 'agent_hub_autopilot_turn' : 'agent_hub_assist_turn';
    const turn = await admin.rpc(rpcName, {
      p_conversation_id: conversationId,
      p_vendor_message: vendorText ?? text,
      p_trigger_message_id: body.triggerMessageId ?? null,
      p_draft_override: text,
      p_amount_minor: null,
      p_model: model,
      p_input_tokens: completion.usage.input_tokens,
      p_output_tokens: completion.usage.output_tokens,
    });
    return json({
      ok: true,
      blocked: false,
      role: mode === 'autopilot' ? 'negotiator' : 'assist',
      mode,
      model,
      assistantText: text,
      suggestion: mode !== 'autopilot',
      result: turn.data,
      usage: {
        inputTokens: completion.usage.input_tokens,
        outputTokens: completion.usage.output_tokens,
      },
      userId,
    });
  }

  if (conversationId) {
    await admin.rpc('agent_record_decision', {
      p_role: role === 'assist' ? 'negotiator' : role,
      p_outcome: 'replied',
      p_request_id: requestId,
      p_conversation_id: conversationId,
      p_user_id: userId,
      p_mode: mode,
      p_model: model,
      p_input_tokens: completion.usage.input_tokens,
      p_output_tokens: completion.usage.output_tokens,
      p_flags: [],
      p_summary: text.slice(0, 240),
      p_metadata: { source: 'agent-turn' },
    });
  }

  return json({
    ok: true,
    blocked: false,
    role,
    model,
    assistantText: text,
    usage: {
      inputTokens: completion.usage.input_tokens,
      outputTokens: completion.usage.output_tokens,
    },
    userId,
  });
});
