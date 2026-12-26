import { GoogleGenAI } from '@google/genai';
import type { BallEvent, InningsScorecard, MatchScorecard } from './types.ts';

const GEMINI_MODEL = 'gemini-helium';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | null = null;

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Fast local safety filter so severe abuse is always blocked immediately even offline.
const BLOCKED_ABUSE_PATTERNS: RegExp[] = [
  /\b(fuck|fucking|fucker|shit|bullshit|bitch|bastard|asshole|cunt|dickhead|slut|whore|retard)\b/i,
  /\b(kill yourself|kys|i will kill you|die in a fire|go die)\b/i,
  /\b(chutiya|madarchod|behenchod|bhosdike|harami|randi|gandu)\b/i,
];

function checkLocalAbuse(text: string): { allowed: boolean; reason: string } {
  for (const pattern of BLOCKED_ABUSE_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        reason: 'Message blocked for abusive or offensive language.',
      };
    }
  }
  return { allowed: true, reason: 'ok' };
}

export async function moderateChatMessage(text: string): Promise<{ allowed: boolean; reason: string }> {
  const local = checkLocalAbuse(text);
  if (!local.allowed) {
    return local;
  }

  const ai = getAiClient();
  if (!ai) {
    return { allowed: true, reason: 'ok' };
  }

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction:
          'You are a strict live-sports chat moderator. Allow normal cricket banter, cheering, criticism of shots, and questions. Block hate speech, slurs, harassment, threats, sexual abuse, or severe profanity. Respond strictly with JSON.',
        input: `Moderate this fan chat message: ${JSON.stringify(text)}`,
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              allowed: { type: 'boolean', description: 'true if safe for public cricket chat' },
              reason: { type: 'string', description: 'short plain-language reason if blocked, else ok' },
            },
            required: ['allowed', 'reason'],
          },
        },
        store: false,
      }),
      1200,
      'Gemini moderation',
    );

    const raw = interaction.output_text?.trim();
    if (!raw) return { allowed: true, reason: 'ok' };
    const parsed = JSON.parse(raw) as { allowed?: unknown; reason?: unknown };
    return {
      allowed: parsed.allowed !== false,
      reason: typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim()
        : 'Message blocked by chat moderation.',
    };
  } catch (err) {
    console.warn('Gemini moderation skipped due to error:', err instanceof Error ? err.message : String(err));
    return { allowed: true, reason: 'ok' };
  }
}

const COMMENTARY_MODEL = 'gemini-3.5-flash-lite';
let commentaryCooldownUntil = 0;

export async function generateBallCommentary(ball: BallEvent, scorecard: MatchScorecard): Promise<string | null> {
  const ai = getAiClient();
  if (!ai || Date.now() < commentaryCooldownUntil) {
    return null;
  }

  const activeInn = ball.innings === 2 && scorecard.innings2 ? scorecard.innings2 : scorecard.innings1;
  const factPayload = {
    over: ball.displayOver,
    battingTeam: ball.battingTeam,
    bowlingTeam: ball.bowlingTeam,
    striker: ball.striker,
    bowler: ball.bowler,
    runsBat: ball.runsBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRunsOnBall: ball.totalRuns,
    isWicket: ball.isWicket,
    dismissal: ball.dismissalText,
    teamScoreAfterBall: `${activeInn.runs}/${activeInn.wickets}`,
    oversCompleted: activeInn.overs,
  };

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: COMMENTARY_MODEL,
        system_instruction:
          'You are a crisp TV cricket commentator. Write exactly ONE vivid broadcast sentence (max 22 words) describing ONLY the supplied delivery facts. Never invent speeds, fielders, distances, weather, crowd size, or historical records not in the facts. No hashtags or emojis.',
        input: `Ball facts JSON: ${JSON.stringify(factPayload)}`,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
      10000,
      'Gemini commentary',
    );
    const line = interaction.output_text?.trim().replace(/\s+/g, ' ');
    return line ? line.slice(0, 220) : null;
  } catch {
    // Pause background AI commentary briefly on timeout/rate-limit; live factual line stays visible.
    commentaryCooldownUntil = Date.now() + 30_000;
    return null;
  }
}

export function buildMatchFactsSnapshot(scorecard: MatchScorecard) {
  const formatInnings = (inn: InningsScorecard | null) => {
    if (!inn) return null;
    const sortedBatters = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
    const sortedBowlers = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
    return {
      innings: inn.innings,
      battingTeam: `${inn.battingTeamName} (${inn.battingTeamCode})`,
      bowlingTeam: `${inn.bowlingTeamName} (${inn.bowlingTeamCode})`,
      score: `${inn.runs}/${inn.wickets}`,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      extras: inn.extras,
      topScorer: sortedBatters[0] ?? null,
      batters: inn.batters.map((b) => ({
        name: b.name,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        strikeRate: b.strikeRate,
        out: b.out,
        dismissal: b.dismissalText,
      })),
      bestBowler: sortedBowlers[0] ?? null,
      bowlers: inn.bowlers.map((bw) => ({
        name: bw.name,
        overs: bw.overs,
        runs: bw.runs,
        wickets: bw.wickets,
        economy: bw.economy,
      })),
      oversBreakdown: inn.overSummaries.map((ov) => ({
        overNumber: ov.over + 1,
        runs: ov.runs,
        wickets: ov.wickets,
        completed: ov.completed,
        bucket: ov.bucket,
      })),
      fallOfWickets: inn.fallOfWickets,
    };
  };

  return {
    match: scorecard.title,
    venue: scorecard.venue,
    status: scorecard.status,
    totalOversPerInnings: scorecard.totalOvers,
    currentInnings: scorecard.currentInnings,
    target: scorecard.target,
    requiredRuns: scorecard.requiredRuns,
    remainingBalls: scorecard.remainingBalls,
    requiredRunRate: scorecard.requiredRunRate,
    resultText: scorecard.resultText,
    currentStriker: scorecard.striker,
    currentNonStriker: scorecard.nonStriker,
    currentBowler: scorecard.currentBowler,
    lastSeq: scorecard.lastSeq,
    innings1: formatInnings(scorecard.innings1),
    innings2: formatInnings(scorecard.innings2),
  };
}

function deterministicFactAnswer(question: string, scorecard: MatchScorecard): string | null {
  const q = question.toLowerCase();
  const activeInn = scorecard.currentInnings === 2 && scorecard.innings2 ? scorecard.innings2 : scorecard.innings1;
  const allBatters = [...scorecard.innings1.batters, ...(scorecard.innings2?.batters ?? [])];
  const allBowlers = [...scorecard.innings1.bowlers, ...(scorecard.innings2?.bowlers ?? [])];

  if (q.includes('top scorer') || q.includes('highest scorer') || q.includes('most runs')) {
    const top = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    if (!top) return 'No batters have recorded stats yet in this match.';
    return `${top.name} is the top scorer with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes).`;
  }
  if (q.includes('most wickets') || q.includes('top bowler') || q.includes('best bowler')) {
    const top = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    if (!top) return 'No bowlers have recorded stats yet in this match.';
    return `${top.name} leads the bowling with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runs} runs in ${top.overs} overs.`;
  }
  if (q.includes('score') || q.includes('run rate')) {
    const base = `${activeInn.battingTeamCode} are ${activeInn.runs}/${activeInn.wickets} in ${activeInn.overs} overs (CRR ${activeInn.runRate}).`;
    if (scorecard.target !== null && scorecard.requiredRuns !== null) {
      return `${base} Target is ${scorecard.target}; need ${scorecard.requiredRuns} runs in ${scorecard.remainingBalls} balls.`;
    }
    return base;
  }
  return null;
}

export async function answerMatchQuestion(
  question: string,
  scorecard: MatchScorecard,
): Promise<{ answer: string; grounded: boolean; asOfSeq: number }> {
  const snapshot = buildMatchFactsSnapshot(scorecard);
  const ai = getAiClient();

  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const interaction = await ai.interactions.create({
    model: GEMINI_MODEL,
    system_instruction:
      'You are "Ask the match" for Krikbuzz Live. Answer the user strictly using ONLY the JSON match snapshot provided below. Never invent, estimate, or recall outside statistics (no weather, pitch forecasts, future outcomes, career averages, or players not listed). If the data does not contain the answer, respond clearly: "I cannot answer that from the stored match data." Keep answers concise (1–3 sentences) and cite exact numbers from the JSON.',
    input: `Match snapshot JSON:\n${JSON.stringify(snapshot)}\n\nUser question: ${question}`,
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    const fallback = deterministicFactAnswer(question, scorecard);
    if (fallback) {
      return { answer: fallback, grounded: true, asOfSeq: scorecard.lastSeq };
    }
    throw new Error('Gemini returned an empty answer.');
  }

  return {
    answer: text,
    grounded: !text.toLowerCase().includes('cannot answer that from the stored match data'),
    asOfSeq: scorecard.lastSeq,
  };
}

export async function generateInningsSummary(
  inn: InningsScorecard,
  matchTitle: string,
): Promise<{ summary: string; highlights: string[] }> {
  const topBatter = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const topBowler = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const bestOver = [...inn.overSummaries].sort((a, b) => b.runs - a.runs)[0];

  const fallbackHighlights = [
    topBatter
      ? `${topBatter.name} led ${inn.battingTeamCode} with ${topBatter.runs} (${topBatter.balls}) including ${topBatter.fours} fours and ${topBatter.sixes} sixes.`
      : `${inn.battingTeamCode} finished at ${inn.runs}/${inn.wickets} in ${inn.overs} overs.`,
    topBowler
      ? `${topBowler.name} returned ${topBowler.wickets}/${topBowler.runs} across ${topBowler.overs} overs (econ ${topBowler.economy}).`
      : `${inn.bowlingTeamCode} conceded ${inn.extras} extras in the innings.`,
    bestOver
      ? `Highest-scoring over was over ${bestOver.over + 1} with ${bestOver.runs} runs and ${bestOver.wickets} wicket${bestOver.wickets === 1 ? '' : 's'}.`
      : `Final run rate stood at ${inn.runRate} runs per over.`,
  ];

  const ai = getAiClient();
  if (!ai) {
    return {
      summary: `${inn.battingTeamName} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs at a run rate of ${inn.runRate}.`,
      highlights: fallbackHighlights,
    };
  }

  try {
    const facts = {
      matchTitle,
      innings: inn.innings,
      battingTeam: inn.battingTeamName,
      bowlingTeam: inn.bowlingTeamName,
      finalScore: `${inn.runs}/${inn.wickets}`,
      overs: inn.overs,
      runRate: inn.runRate,
      extras: inn.extras,
      batters: inn.batters.slice(0, 6),
      bowlers: inn.bowlers.slice(0, 5),
      oversBreakdown: inn.overSummaries,
    };

    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction:
          'Summarize a completed cricket innings strictly from the provided JSON stats. Output a 1-sentence summary and exactly 3 concise grounded highlight bullets referencing real numbers from the JSON.',
        input: `Innings data JSON: ${JSON.stringify(facts)}`,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              highlights: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['summary', 'highlights'],
          },
        },
        store: false,
      }),
      6000,
      'Gemini innings summary',
    );

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
      summary?: string;
      highlights?: string[];
    };
    const highlights = Array.isArray(parsed.highlights)
      ? parsed.highlights.filter((h) => typeof h === 'string' && h.trim()).slice(0, 3)
      : [];

    return {
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : `${inn.battingTeamName} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs.`,
      highlights: highlights.length === 3 ? highlights : fallbackHighlights,
    };
  } catch (err) {
    console.warn('Gemini innings summary fallback used:', err instanceof Error ? err.message : String(err));
    return {
      summary: `${inn.battingTeamName} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs at a run rate of ${inn.runRate}.`,
      highlights: fallbackHighlights,
    };
  }
}
