import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ALLOWED_TEXT_MODELS = new Set([
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
]);

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is missing. Please configure your Gemini API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({ apiKey });
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes('permission_denied') || lower.includes('403') || lower.includes('api_key_invalid')) {
    return {
      status: 403,
      message:
        'Gemini API access denied or API key invalid. Check your key in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message:
        'Gemini API quota exceeded or paid model requires a billing-enabled key. Verify your key in Settings > Secrets.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message: `Requested Gemini model or interaction was not found: ${raw}`,
    };
  }
  return {
    status: 500,
    message: raw || 'Unexpected Gemini API error.',
  };
}

interface ExtractedInteraction {
  text: string;
  thoughtSummary: string;
  totalTokens?: number;
  interactionId?: string;
  steps: Array<{ type: string; summary?: string; preview?: string }>;
}

function extractInteractionDetails(interaction: any): ExtractedInteraction {
  let fullText = '';
  const thoughtParts: string[] = [];
  const stepSummaries: Array<{ type: string; summary?: string; preview?: string }> = [];

  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    if (step.type === 'thought') {
      const summaryText = Array.isArray(step.summary)
        ? step.summary
            .map((part: any) => (typeof part?.text === 'string' ? part.text : ''))
            .join('')
        : typeof step.summary === 'string'
        ? step.summary
        : '';
      if (summaryText) {
        thoughtParts.push(summaryText);
      }
      stepSummaries.push({
        type: 'thought',
        summary: summaryText.slice(0, 240),
      });
    } else if (step.type === 'model_output') {
      const contentArr = Array.isArray(step.content) ? step.content : [];
      let stepText = '';
      for (const item of contentArr) {
        if (item?.type === 'text' && typeof item.text === 'string') {
          stepText += item.text;
        }
      }
      if (stepText) {
        fullText += (fullText ? '\n' : '') + stepText;
      }
      stepSummaries.push({
        type: 'model_output',
        preview: stepText.slice(0, 240),
      });
    } else {
      stepSummaries.push({
        type: String(step.type || 'step'),
        preview: typeof step.name === 'string' ? step.name : undefined,
      });
    }
  }

  if (!fullText && typeof interaction?.output_text === 'string') {
    fullText = interaction.output_text;
  }

  return {
    text: fullText.trim(),
    thoughtSummary: thoughtParts.join('\n').trim(),
    totalTokens: interaction?.usage?.total_tokens,
    interactionId: interaction?.id,
    steps: stepSummaries,
  };
}

function resolveModel(requested: unknown, fallback = 'gemini-4-hydrogen'): string {
  if (typeof requested === 'string' && ALLOWED_TEXT_MODELS.has(requested)) {
    return requested;
  }
  return fallback;
}

const app = express();
app.use(express.json({ limit: '50mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY) });
});

app.post('/api/tokens/count', async (req, res) => {
  try {
    const ai = getAiClient();
    const { model: rawModel, text } = req.body ?? {};
    if (typeof text !== 'string') {
      return res.status(400).json({ error: 'Text payload is required for token counting.' });
    }
    // Use requested text model or gemini-4-hydrogen for omni video prompt counting
    const countModel = resolveModel(rawModel, 'gemini-4-hydrogen');
    const result = await ai.models.countTokens({
      model: countModel,
      contents: text,
    });
    return res.json({
      model: countModel,
      totalTokens: result.totalTokens ?? 0,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    return res.status(formatted.status).json({ error: formatted.message });
  }
});

// 1. Multi-turn streaming Gemini chatbot via Interactions API
app.post('/api/chat/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const startedAt = Date.now();
  try {
    const ai = getAiClient();
    const {
      model: rawModel,
      input,
      systemInstruction,
      previousInteractionId,
      fileContext,
      enabledSkills,
    } = req.body ?? {};

    if (!input || typeof input !== 'string') {
      sendEvent({ type: 'error', message: 'A prompt message is required.' });
      res.end();
      return;
    }

    const model = resolveModel(rawModel, 'gemini-4-neon');
    let composedInput = input;
    if (fileContext?.path && typeof fileContext?.content === 'string') {
      composedInput = `Active workspace file (${fileContext.path}):\n\`\`\`\n${fileContext.content}\n\`\`\`\n\nUser request:\n${input}`;
    }

    const skillsClause =
      Array.isArray(enabledSkills) && enabledSkills.length > 0
        ? `\nEnabled Gemini Agent Skills: ${enabledSkills.join(', ')}. Always recommend modern @google/genai (TypeScript) or google-genai (Python) SDKs and the Interactions API (ai.interactions.create); never suggest deprecated google-generativeai or gemini-1.5 models.`
        : '';

    const finalSystemInstruction =
      (typeof systemInstruction === 'string' && systemInstruction.trim()
        ? systemInstruction.trim()
        : 'You are Kestrel, a senior AI coding agent specializing in TypeScript, Python, and the modern Gemini Interactions API.') +
      skillsClause;

    const createParams: Record<string, unknown> = {
      model,
      input: composedInput,
      system_instruction: finalSystemInstruction,
      store: true,
      stream: true,
    };

    if (typeof previousInteractionId === 'string' && previousInteractionId.trim()) {
      createParams.previous_interaction_id = previousInteractionId.trim();
    }

    const stream = (await ai.interactions.create(
      createParams as any
    )) as unknown as AsyncIterable<any>;

    let interactionId: string | undefined;
    let totalTokens: number | undefined;
    const recordedSteps: Array<{ type: string; summary?: string; preview?: string }> = [];

    for await (const event of stream) {
      if (event?.event_type === 'interaction.created' && event?.interaction?.id) {
        interactionId = event.interaction.id;
      } else if (event?.event_type === 'step.delta') {
        const delta = event.delta;
        if (delta?.type === 'text' && typeof delta.text === 'string') {
          sendEvent({ type: 'delta', text: delta.text });
        } else if (delta?.type === 'thought_summary' && typeof delta.text === 'string') {
          sendEvent({ type: 'thought', text: delta.text });
        } else if (delta?.type === 'thought' && typeof delta.text === 'string') {
          sendEvent({ type: 'thought', text: delta.text });
        }
      } else if (event?.event_type === 'interaction.completed') {
        if (event?.interaction?.id) {
          interactionId = event.interaction.id;
        }
        totalTokens = event?.interaction?.usage?.total_tokens;
        const extracted = extractInteractionDetails(event?.interaction);
        recordedSteps.push(...extracted.steps);
      }
    }

    sendEvent({
      type: 'done',
      interactionId,
      totalTokens,
      latencyMs: Date.now() - startedAt,
      model,
      steps: recordedSteps,
    });
    res.end();
  } catch (err) {
    const formatted = formatGeminiError(err);
    sendEvent({ type: 'error', message: formatted.message });
    res.end();
  }
});

// 2. Low-latency Gemini intelligence (gemini-3.1-flash-lite) & Workspace quick actions
app.post('/api/quick-action', async (req, res) => {
  const startedAt = Date.now();
  try {
    const ai = getAiClient();
    const {
      action,
      code = '',
      filePath = 'untitled.ts',
      language = 'typescript',
      extraContext = '',
      model: requestedModel,
    } = req.body ?? {};

    const model = resolveModel(requestedModel, 'gemini-3.1-flash-lite');

    const isCodeProposalAction =
      action === 'refactor' || action === 'fix-bugs' || action === 'generate-tests';

    if (isCodeProposalAction) {
      const instructionMap: Record<string, string> = {
        refactor:
          'Refactor the code for clarity, strict TypeScript/Python best practices, and modern @google/genai Interactions API idioms. Return the full updated file in proposedCode.',
        'fix-bugs':
          'Identify and fix bugs, deprecated Gemini SDK calls (such as google-generativeai or gemini-1.5), or edge cases. Return the full fixed file in proposedCode.',
        'generate-tests':
          'Append or produce comprehensive, clean unit tests covering the main logic of this file. Return the complete updated file content in proposedCode.',
      };

      const interaction = await ai.interactions.create({
        model,
        system_instruction:
          'You are a fast, precise code-editing engine. Always return valid JSON matching the requested schema. Never use deprecated SDKs or gemini-1.5 models.',
        input: `${instructionMap[action]}\n\nFile: ${filePath} (${language})\n${extraContext ? `Additional context: ${extraContext}\n` : ''}\n\`\`\`${language}\n${code}\n\`\`\``,
        store: false,
        response_format: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: 'Concise 1-2 sentence explanation of the changes made.',
            },
            proposedCode: {
              type: Type.STRING,
              description: 'Complete updated file source code ready to replace the file.',
            },
            notes: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '2-4 short bullet points detailing specific improvements.',
            },
          },
          required: ['summary', 'proposedCode', 'notes'],
        },
      } as any);

      const extracted = extractInteractionDetails(interaction);
      let parsed: { summary: string; proposedCode: string; notes: string[] } | null = null;
      try {
        parsed = JSON.parse(extracted.text);
      } catch {
        const match = extracted.text.match(/\{[\s\S]*\}/);
        if (match) {
          parsed = JSON.parse(match[0]);
        }
      }

      return res.json({
        model,
        latencyMs: Date.now() - startedAt,
        totalTokens: extracted.totalTokens,
        interactionId: extracted.interactionId,
        summary: parsed?.summary || 'Proposed code update ready.',
        proposedCode: parsed?.proposedCode || code,
        notes: Array.isArray(parsed?.notes) ? parsed.notes : [],
        text: extracted.text,
        steps: extracted.steps,
      });
    }

    if (action === 'plan-tasks') {
      const interaction = await ai.interactions.create({
        model,
        system_instruction:
          'You are a senior software engineering task planner. Break down the user request into 3 to 6 concise, ordered, executable sub-tasks tailored to the workspace files provided. Return valid JSON matching the schema.',
        input: `High-level request:\n${extraContext || code}\n\nAvailable workspace files:\n${filePath}`,
        store: false,
        response_format: {
          type: Type.OBJECT,
          properties: {
            goalSummary: {
              type: Type.STRING,
              description: 'Concise 1-line summary of the overall engineering goal.',
            },
            steps: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: {
                    type: Type.STRING,
                    description: 'Short imperative step title (3-7 words).',
                  },
                  detail: {
                    type: Type.STRING,
                    description: 'Clear 1-2 sentence implementation instruction for the agent.',
                  },
                  targetFile: {
                    type: Type.STRING,
                    description: 'Most relevant workspace file path, or empty string if general.',
                  },
                },
                required: ['title', 'detail'],
              },
            },
          },
          required: ['goalSummary', 'steps'],
        },
      } as any);

      const extracted = extractInteractionDetails(interaction);
      let parsed: {
        goalSummary?: string;
        steps?: Array<{ title: string; detail: string; targetFile?: string }>;
      } | null = null;
      try {
        parsed = JSON.parse(extracted.text);
      } catch {
        const match = extracted.text.match(/\{[\s\S]*\}/);
        if (match) {
          parsed = JSON.parse(match[0]);
        }
      }

      return res.json({
        model,
        latencyMs: Date.now() - startedAt,
        totalTokens: extracted.totalTokens,
        interactionId: extracted.interactionId,
        goalSummary: parsed?.goalSummary || String(extraContext || '').slice(0, 120),
        planSteps: Array.isArray(parsed?.steps) ? parsed.steps : [],
        text: extracted.text,
        steps: extracted.steps,
      });
    }

    // Text-focused ultra-fast intelligence actions
    const prompts: Record<string, string> = {
      explain: `Give a crisp, technical breakdown of what \`${filePath}\` does, its key symbols, and any edge cases in 4-6 concise bullet points.\n\n\`\`\`${language}\n${code}\n\`\`\``,
      'check-deprecated': `Audit \`${filePath}\` for legacy Gemini SDKs (\`google-generativeai\`, \`@google/generative-ai\`, \`getGenerativeModel\`), deprecated models (\`gemini-1.5-*\`, \`gemini-pro\`), or outdated \`generateContent\` patterns where \`ai.interactions.create\` is preferred. Report findings cleanly with exact remediation steps.\n\n\`\`\`${language}\n${code}\n\`\`\``,
      'commit-message': `Write a single conventional commit message (max 72 chars, e.g. "feat(agent): add streaming checkpoint support") describing these workspace changes:\n\n${extraContext || code}`,
      'workflow-step': `${extraContext}\n\nInput:\n${code}`,
      'analyze-content': `Analyze the following content and provide structured, actionable engineering insights:\n\n${extraContext}\n\n${code}`,
    };

    const promptText = prompts[String(action)] || `${extraContext}\n\n${code}`;

    const interaction = await ai.interactions.create({
      model,
      system_instruction:
        'You are a low-latency developer assistant. Be direct, accurate, and concise. Recommend only current @google/genai / google-genai SDKs and Gemini 4 / Gemini 3.1 / Omni Flash models.',
      input: promptText,
      store: false,
    } as any);

    const extracted = extractInteractionDetails(interaction);

    return res.json({
      model,
      latencyMs: Date.now() - startedAt,
      totalTokens: extracted.totalTokens,
      interactionId: extracted.interactionId,
      text: extracted.text,
      thoughtSummary: extracted.thoughtSummary,
      steps: extracted.steps,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    return res.status(formatted.status).json({ error: formatted.message });
  }
});

// 3. Studio Prompt & Structured JSON Schema live tester
app.post('/api/schema/test', async (req, res) => {
  const startedAt = Date.now();
  try {
    const ai = getAiClient();
    const { model: rawModel, systemInstruction, input, jsonSchema } = req.body ?? {};
    if (!input || typeof input !== 'string') {
      return res.status(400).json({ error: 'Test input prompt is required.' });
    }
    if (!jsonSchema || typeof jsonSchema !== 'object') {
      return res.status(400).json({ error: 'A valid JSON Schema object is required.' });
    }

    const model = resolveModel(rawModel, 'gemini-4-hydrogen');
    const interaction = await ai.interactions.create({
      model,
      system_instruction:
        typeof systemInstruction === 'string' && systemInstruction.trim()
          ? systemInstruction.trim()
          : 'Respond strictly matching the provided JSON Schema.',
      input,
      response_format: jsonSchema,
      store: false,
    } as any);

    const extracted = extractInteractionDetails(interaction);
    let parsedJson: unknown = null;
    let validJson = false;
    try {
      parsedJson = JSON.parse(extracted.text);
      validJson = true;
    } catch {
      validJson = false;
    }

    return res.json({
      model,
      output: validJson ? JSON.stringify(parsedJson, null, 2) : extracted.text,
      parsedJson,
      validJson,
      latencyMs: Date.now() - startedAt,
      totalTokens: extracted.totalTokens,
      interactionId: extracted.interactionId,
      steps: extracted.steps,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    return res.status(formatted.status).json({ error: formatted.message });
  }
});

// 4. Studio Image-to-Video Animator & Multi-turn Video Editor/Extender (gemini-omni-1.2-flash)
app.post('/api/video/animate', async (req, res) => {
  const startedAt = Date.now();
  try {
    const ai = getAiClient();
    const {
      imageBase64,
      mimeType,
      prompt,
      aspectRatio = '16:9',
      duration = '6s',
      resolution = '720p',
      previousInteractionId,
    } = req.body ?? {};

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ error: 'A motion or animation prompt is required.' });
    }

    const safeAspect = aspectRatio === '9:16' ? '9:16' : '16:9';
    const safeResolution = resolution === '1080p' ? '1080p' : '720p';
    const safeDuration =
      typeof duration === 'string' && /^([3-9]|1[0-5])s$/.test(duration) ? duration : '6s';

    let interactionInput: any;
    const createParams: Record<string, unknown> = {
      model: 'gemini-omni-1.2-flash',
      background: false,
      store: true,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: safeAspect,
        duration: safeDuration,
        resolution: safeResolution,
      },
    };

    if (typeof previousInteractionId === 'string' && previousInteractionId.trim()) {
      createParams.previous_interaction_id = previousInteractionId.trim();
      interactionInput = prompt.trim();
    } else {
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        return res
          .status(400)
          .json({ error: 'Please upload an image to animate into video.' });
      }
      interactionInput = [
        {
          type: 'image',
          mime_type: typeof mimeType === 'string' && mimeType ? mimeType : 'image/png',
          data: imageBase64,
        },
        {
          type: 'text',
          text: prompt.trim(),
        },
      ];
    }

    createParams.input = interactionInput;

    const interaction: any = await ai.interactions.create(createParams as any, {
      timeout: 300000,
    });

    let videoPart = interaction?.output_video;
    if (!videoPart && Array.isArray(interaction?.steps)) {
      for (const step of interaction.steps) {
        if (step?.type === 'model_output' && Array.isArray(step.content)) {
          const found = step.content.find((c: any) => c?.type === 'video' && (c.data || c.uri));
          if (found) {
            videoPart = found;
          }
        }
      }
    }

    if (!videoPart || (!videoPart.data && !videoPart.uri)) {
      return res.status(502).json({
        error:
          'gemini-omni-1.2-flash completed without returning video bytes. Try refining the prompt or checking image format.',
      });
    }

    const videoMime = videoPart.mime_type || 'video/mp4';
    const videoDataUrl = videoPart.data
      ? `data:${videoMime};base64,${videoPart.data}`
      : videoPart.uri;

    return res.json({
      model: 'gemini-omni-1.2-flash',
      videoDataUrl,
      mimeType: videoMime,
      interactionId: interaction?.id,
      aspectRatio: safeAspect,
      duration: safeDuration,
      resolution: safeResolution,
      latencyMs: Date.now() - startedAt,
      totalTokens: interaction?.usage?.total_tokens,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    return res.status(formatted.status).json({ error: formatted.message });
  }
});

// 5. Lab Side-by-Side Model Arena (parallel execution)
app.post('/api/lab/arena', async (req, res) => {
  try {
    const ai = getAiClient();
    const { prompt, systemInstruction, models } = req.body ?? {};
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ error: 'Arena prompt is required.' });
    }
    const requestedModels: string[] = Array.isArray(models)
      ? models.filter((m) => typeof m === 'string' && ALLOWED_TEXT_MODELS.has(m))
      : ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'];

    if (requestedModels.length === 0) {
      return res.status(400).json({ error: 'Select at least one valid Gemini model.' });
    }

    const sysPrompt =
      typeof systemInstruction === 'string' && systemInstruction.trim()
        ? systemInstruction.trim()
        : 'You are an expert AI coding assistant. Provide clean, idiomatic, production-ready answers.';

    const settled = await Promise.all(
      requestedModels.slice(0, 4).map(async (model) => {
        const startedAt = Date.now();
        try {
          const interaction = await ai.interactions.create({
            model,
            system_instruction: sysPrompt,
            input: prompt.trim(),
            store: false,
          } as any);
          const extracted = extractInteractionDetails(interaction);
          return {
            model,
            text: extracted.text,
            thoughtSummary: extracted.thoughtSummary,
            latencyMs: Date.now() - startedAt,
            totalTokens: extracted.totalTokens,
            interactionId: extracted.interactionId,
            steps: extracted.steps,
          };
        } catch (err) {
          const formatted = formatGeminiError(err);
          return {
            model,
            text: '',
            latencyMs: Date.now() - startedAt,
            error: formatted.message,
          };
        }
      })
    );

    return res.json({ results: settled });
  } catch (err) {
    const formatted = formatGeminiError(err);
    return res.status(formatted.status).json({ error: formatted.message });
  }
});

// 6. Lab Automated Evaluation & Regression Runner
app.post('/api/lab/eval', async (req, res) => {
  const startedAt = Date.now();
  try {
    const ai = getAiClient();
    const {
      model: rawModel,
      prompt,
      systemInstruction,
      requireNoLegacySdk = true,
      requireValidJson = false,
      mustInclude = '',
      rubric = '',
    } = req.body ?? {};

    if (!prompt || typeof prompt !== 'string') {
      return res.status(400).json({ error: 'Evaluation prompt is required.' });
    }

    const model = resolveModel(rawModel, 'gemini-4-hydrogen');
    const interaction = await ai.interactions.create({
      model,
      system_instruction:
        typeof systemInstruction === 'string' && systemInstruction.trim()
          ? systemInstruction.trim()
          : 'Follow instructions strictly. Always use current @google/genai or google-genai SDKs and the Interactions API.',
      input: prompt,
      store: false,
    } as any);

    const extracted = extractInteractionDetails(interaction);
    const output = extracted.text;
    const latencyMs = Date.now() - startedAt;

    const checks: Array<{ label: string; passed: boolean; detail: string }> = [];

    if (requireNoLegacySdk) {
      const legacyPatterns = [
        'google-generativeai',
        '@google/generative-ai',
        'gemini-1.5',
        'getGenerativeModel',
        'GoogleGenerativeAI',
      ];
      const found = legacyPatterns.filter((p) => output.includes(p));
      checks.push({
        label: 'Modern SDK Enforcement',
        passed: found.length === 0,
        detail:
          found.length === 0
            ? 'Zero deprecated SDK or gemini-1.5 references found.'
            : `Detected legacy reference(s): ${found.join(', ')}`,
      });
    }

    if (requireValidJson) {
      let jsonOk = false;
      try {
        const cleaned = output.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
        JSON.parse(cleaned);
        jsonOk = true;
      } catch {
        jsonOk = false;
      }
      checks.push({
        label: 'Valid JSON Output',
        passed: jsonOk,
        detail: jsonOk ? 'Parsed cleanly as valid JSON.' : 'Output is not valid JSON.',
      });
    }

    if (typeof mustInclude === 'string' && mustInclude.trim()) {
      const terms = mustInclude
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      for (const term of terms) {
        const found = output.toLowerCase().includes(term.toLowerCase());
        checks.push({
          label: `Contains "${term}"`,
          passed: found,
          detail: found ? `Found "${term}" in output.` : `Missing expected token "${term}".`,
        });
      }
    }

    let rubricPassed: boolean | undefined;
    let rubricScore: number | undefined;
    let rubricRationale: string | undefined;

    if (typeof rubric === 'string' && rubric.trim()) {
      const judgeInteraction = await ai.interactions.create({
        model: 'gemini-4-carbon',
        system_instruction:
          'You are an objective engineering evaluator. Grade the candidate response strictly against the rubric and return JSON.',
        input: `Prompt:\n${prompt}\n\nRubric:\n${rubric.trim()}\n\nCandidate Output:\n${output}`,
        store: false,
        response_format: {
          type: Type.OBJECT,
          properties: {
            passed: { type: Type.BOOLEAN },
            score: { type: Type.NUMBER, description: 'Integer score from 0 to 100.' },
            rationale: { type: Type.STRING, description: 'Concise 1-2 sentence justification.' },
          },
          required: ['passed', 'score', 'rationale'],
        },
      } as any);

      const judgeExtracted = extractInteractionDetails(judgeInteraction);
      try {
        const verdict = JSON.parse(judgeExtracted.text);
        rubricPassed = Boolean(verdict.passed);
        rubricScore = Number(verdict.score);
        rubricRationale = String(verdict.rationale || '');
      } catch {
        rubricPassed = false;
        rubricScore = 0;
        rubricRationale = 'Judge output could not be parsed cleanly.';
      }
    }

    const passedAll =
      checks.every((c) => c.passed) && (rubricPassed === undefined || rubricPassed);

    return res.json({
      model,
      output,
      latencyMs,
      totalTokens: extracted.totalTokens,
      interactionId: extracted.interactionId,
      checks,
      rubricPassed,
      rubricScore,
      rubricRationale,
      passedAll,
      steps: extracted.steps,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    return res.status(formatted.status).json({ error: formatted.message });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kestrel server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Kestrel server:', err);
  process.exit(1);
});
