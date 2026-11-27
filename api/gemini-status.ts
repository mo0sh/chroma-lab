export async function GET(): Promise<Response> {
  const hasEnvKey = Boolean(
    (process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '').trim()
  );
  return Response.json({ hasEnvKey });
}
