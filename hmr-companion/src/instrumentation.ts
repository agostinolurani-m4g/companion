export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startCheckinScheduler } = await import("@/lib/safety/checkins");
    startCheckinScheduler();
  }
}
