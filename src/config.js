import crypto from 'node:crypto';

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function loadConfig(env = process.env) {
  const port = int(env.PORT, 3000);
  const googleConfigured = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  const sendEnabled = bool(env.SEND_ENABLED, false);
  return {
    port,
    revision: /^[0-9a-f]{40}$/.test(env.RENDER_GIT_COMMIT || '') ? env.RENDER_GIT_COMMIT : null,
    baseUrl: env.BASE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${port}`,
    sessionSecret: env.SESSION_SECRET || '',
    masterKey: env.MASTER_KEY || '',
    dataDir: env.DATA_DIR || new URL('../data', import.meta.url).pathname,
    nodeEnv: env.NODE_ENV || 'development',
    // Behind Render's proxy in production; TRUST_PROXY=false turns it off.
    trustProxy: env.TRUST_PROXY ? env.TRUST_PROXY === 'true' : env.NODE_ENV === 'production',

    allowedGoogleEmail: (env.ALLOWED_GOOGLE_EMAIL || '').toLowerCase(),
    databaseUrl: env.DATABASE_URL || '',
    durableStoreReady: false, // set only after a real database initialization
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || '',
    googleConfigured,
    firebaseProjectId: env.FIREBASE_PROJECT_ID || '',
    firebaseApiKey: env.FIREBASE_API_KEY || '',
    emailAuthEnabled: bool(env.EMAIL_AUTH_ENABLED, false) && Boolean(env.FIREBASE_PROJECT_ID && env.FIREBASE_API_KEY),
    enableReplyJudge: bool(env.ENABLE_REPLY_JUDGE, false),
    enableAdaptiveWorkflow: bool(env.ENABLE_ADAPTIVE_WORKFLOW, false),
    enableParallelWorkflow: bool(env.ENABLE_PARALLEL_WORKFLOW, false),
    enableWorkflowGraph: bool(env.ENABLE_WORKFLOW_GRAPH, false),
    enableCycles: bool(env.ENABLE_CYCLES, false),
    cycleTickSecret: env.CYCLE_TICK_SECRET || '',
    enableDrafts: bool(env.ENABLE_DRAFTS, false),
    userTimezone: env.USER_TIMEZONE || 'UTC',
    enableCalendar: bool(env.ENABLE_CALENDAR, false),
    sendEnabled,

    llmProvider: (env.LLM_PROVIDER || 'heuristic').toLowerCase(),
    groqApiKey: env.GROQ_API_KEY || '',
    groqModel: env.GROQ_MODEL || 'openai/gpt-oss-20b',
    groqZdrConfirmed: bool(env.GROQ_ZDR_CONFIRMED, false),
    inferenceApproved: false, // a per-workspace decision, never a global implicit grant

    undoWindowMinutes: int(env.UNDO_WINDOW_MINUTES, 10),
    tzOffsetMinutes: int(env.TZ_OFFSET_MINUTES, 330),

    // gmail.compose itself permits sending. Sending remains disabled by
    // application design, not by the absence of gmail.send.
    identityScopes() { return ['openid', 'email', 'profile']; },
    googleScopes() {
      const scopes = ['openid', 'email', 'profile',
        'https://www.googleapis.com/auth/gmail.readonly'];
      if (this.enableCalendar) scopes.push('https://www.googleapis.com/auth/calendar.readonly');
      if (this.enableDrafts) scopes.push('https://www.googleapis.com/auth/gmail.compose');
      if (this.sendEnabled) scopes.push('https://www.googleapis.com/auth/gmail.send');
      return scopes;
    },
    mode() {
      return this.googleConfigured ? 'live' : 'demo';
    },
  };
}

export function randomId(prefix = '') {
  return prefix + crypto.randomUUID();
}
