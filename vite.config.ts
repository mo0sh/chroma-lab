import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { GoogleGenAI } from '@google/genai';

function geminiLocalApiPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'chroma-gemini-local-api',
    configureServer(server) {
      // Quick health/status endpoint (never leaks the actual key)
      server.middlewares.use('/api/gemini-status', (req, res, next) => {
        if (req.method !== 'GET') return next();
        const hasEnvKey = Boolean(
          (env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim()
        );
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ hasEnvKey }));
      });

      // Local server-side proxy for Gemini mask refinement (avoids browser CORS issues)
      server.middlewares.use('/api/refine-mask', async (req, res, next) => {
        if (req.method !== 'POST') return next();

        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as {
            photoBase64?: string;
            maskBase64?: string;
            apiKey?: string;
          };

          const resolvedKey = (
            body.apiKey ||
            env.GEMINI_API_KEY ||
            env.VITE_GEMINI_API_KEY ||
            process.env.GEMINI_API_KEY ||
            ''
          ).trim();

          if (!resolvedKey) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                error:
                  'No Gemini API key found. Click the key icon to paste your key, or add GEMINI_API_KEY=... to .env.local and restart.',
              })
            );
            return;
          }

          if (!body.photoBase64 || !body.maskBase64) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Missing photo or rough mask payload.' }));
            return;
          }

          const ai = new GoogleGenAI({ apiKey: resolvedKey });

          const interaction = await ai.interactions.create({
            model: 'gemini-nano-banana-2.1',
            response_modalities: ['image'],
            input: [
              {
                type: 'text',
                text:
                  'You are a precision photo masking engine. Image 1 is the original photograph. ' +
                  'Image 2 is a rough white-on-black selection mask where the user loosely circled the subject or object(s) they want to isolate. ' +
                  "Generate ONLY a pixel-accurate black-and-white alpha matte mask matching Image 1's exact framing and aspect ratio: " +
                  'pure white (#FFFFFF) for the refined object(s) indicated by the rough mask, pure black (#000000) for everything else, ' +
                  'with fine, accurate silhouettes around complex edges like hair, fur, fabric, and clothing. Do not crop, zoom, or shift the image.',
              },
              {
                type: 'image',
                data: body.photoBase64,
                mime_type: 'image/jpeg',
              },
              {
                type: 'image',
                data: body.maskBase64,
                mime_type: 'image/png',
              },
            ],
          });

          const anyInteraction = interaction as unknown as {
            output_image?: { data?: string; mime_type?: string } | null;
            steps?: Array<{
              type?: string;
              content?: Array<{ type?: string; data?: string; mime_type?: string }>;
            }>;
          };

          let outData: string | undefined;
          let outMime = 'image/png';

          if (anyInteraction.output_image?.data) {
            outData = anyInteraction.output_image.data;
            outMime = anyInteraction.output_image.mime_type || 'image/png';
          } else if (Array.isArray(anyInteraction.steps)) {
            for (const step of anyInteraction.steps) {
              if (step.type === 'model_output' && Array.isArray(step.content)) {
                for (const item of step.content) {
                  if (item.type === 'image' && item.data) {
                    outData = item.data;
                    outMime = item.mime_type || 'image/png';
                  }
                }
              }
            }
          }

          if (!outData) {
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                error:
                  'Gemini responded without an image mask. Try drawing a slightly clearer loose selection around the subject.',
              })
            );
            return;
          }

          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ data: outData, mimeType: outMime }));
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: message }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), geminiLocalApiPlugin(env)],
    server: {
      port: 5173,
      strictPort: false,
    },
  };
});
