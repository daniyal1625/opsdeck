export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { getServerEnv } = await import("./lib/env");
  try {
    getServerEnv();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Invalid server configuration.");
    throw error;
  }
}
