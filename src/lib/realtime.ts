const rawPollMs = process.env.NEXT_PUBLIC_OPSDECK_POLL_MS;
const parsedPollMs = rawPollMs ? Number(rawPollMs) : 0;

/** 0 keeps the default SSE stream; a value >= 2000 switches serverless deployments to periodic refresh. */
export const REALTIME_POLL_MS =
  Number.isFinite(parsedPollMs) && parsedPollMs >= 2000 ? parsedPollMs : 0;
