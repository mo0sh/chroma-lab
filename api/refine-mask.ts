import { GoogleGenAI } from '@google/genai';

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      photoBase64?: string;
      maskBase64?: string;
      apiKey?: string;
    };

    const resolvedKey = (
      body.apiKey ||
      process.env.GEMINI_API_KEY ||
      process.env.VITE_GEMINI_API_KEY ||
      ''
    ).trim();

    if (!resolvedKey) {
      return Response.json(
        {
          error:
            'No Gemini API key configured. Add GEMINI_API_KEY in your Vercel Project Environment Variables or paste a key via the key icon.',
        },
        { status: 400 }
      );
    }

    if (!body.photoBase64 || !body.maskBase64) {
      return Response.json(
        { error: 'Missing photo or rough mask payload.' },
        { status: 400 }
      );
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
      return Response.json(
        {
          error:
            'Gemini responded without an image mask. Try drawing a slightly clearer loose selection around the subject.',
        },
        { status: 502 }
      );
    }

    return Response.json({ data: outData, mimeType: outMime });
  } catch (err) {
    console.error('[api/refine-mask] Gemini refinement failed:', err);
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: message }, { status: 500 });
  }
}
