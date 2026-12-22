export interface ContractEnv {
  enabled: boolean;
  dryRun: boolean;
  reason?: string;
  port: number;
  maxCalls: number;
  strictTiming: boolean;
  real?: { accountSid: string; apiKey: string; apiSecret: string; publicUrl: string; numbers: { A: string; B: string } };
}

export function loadEnv(env: NodeJS.ProcessEnv = process.env): ContractEnv {
  const base = { port: Number(env.CONTRACT_PORT ?? 4099), maxCalls: Number(env.CONTRACT_MAX_CALLS ?? 10), strictTiming: env.CONTRACT_STRICT_TIMING === '1' };
  if (env.CALLSIM_CONTRACT !== '1') return { ...base, enabled: false, dryRun: false, reason: 'set CALLSIM_CONTRACT=1 to opt in' };
  if (env.CALLSIM_CONTRACT_DRY_RUN === '1') return { ...base, enabled: true, dryRun: true };
  const missing = ['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY', 'TWILIO_API_SECRET', 'CONTRACT_PUBLIC_URL', 'CONTRACT_NUMBER_A', 'CONTRACT_NUMBER_B'].filter((name) => !env[name]);
  if (missing.length > 0) return { ...base, enabled: false, dryRun: false, reason: `missing environment variables: ${missing.join(', ')}` };
  let publicUrl: URL | null = null;
  try {
    publicUrl = new URL(env.CONTRACT_PUBLIC_URL as string);
  } catch {
    publicUrl = null;
  }
  if (!publicUrl || publicUrl.protocol !== 'https:' || !/^[a-z0-9.-]+$/i.test(publicUrl.hostname) || publicUrl.hostname.includes('https') || (publicUrl.pathname !== '/' && publicUrl.pathname !== '')) {
    return { ...base, enabled: false, dryRun: false, reason: `CONTRACT_PUBLIC_URL must look like https://your-name.ngrok-free.app (scheme once, no path); got "${env.CONTRACT_PUBLIC_URL}"` };
  }
  if (!/^AC[0-9a-f]{32}$/.test(env.TWILIO_ACCOUNT_SID as string)) return { ...base, enabled: false, dryRun: false, reason: 'TWILIO_ACCOUNT_SID must be an account SID (AC...)' };
  if (!/^SK[0-9a-f]{32}$/.test(env.TWILIO_API_KEY as string)) return { ...base, enabled: false, dryRun: false, reason: 'TWILIO_API_KEY must be an API key SID (SK...), not the account auth token' };
  return {
    ...base,
    enabled: true,
    dryRun: false,
    real: { accountSid: env.TWILIO_ACCOUNT_SID as string, apiKey: env.TWILIO_API_KEY as string, apiSecret: env.TWILIO_API_SECRET as string, publicUrl: env.CONTRACT_PUBLIC_URL as string, numbers: { A: env.CONTRACT_NUMBER_A as string, B: env.CONTRACT_NUMBER_B as string } },
  };
}
