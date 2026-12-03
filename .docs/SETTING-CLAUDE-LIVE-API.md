Before you test live Claude calls
Set the secret (never in Cloudflare Pages env):


pnpm exec supabase secrets set ANTHROPIC_API_KEY=sk-ant-... --yes
Optional model overrides: AGENT_ROUTINE_MODEL, AGENT_HARD_MODEL.