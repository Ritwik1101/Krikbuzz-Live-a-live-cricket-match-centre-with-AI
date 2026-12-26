import type {
  BallEvent,
  BallOutcomePreset,
  BatterStats,
  BowlerStats,
  ExtraType,
  FallOfWicket,
  InningsScorecard,
  LeaderboardEntry,
  MatchRecord,
  MatchScorecard,
  OverSummary,
  PredictionBucket,
  PredictionRecord,
  TeamInfo,
} from './types.ts';

export const DEMO_TOTAL_OVERS = 6;

export const IND_TEAM: TeamInfo = {
  code: 'IND',
  name: 'India',
  shortName: 'IND',
  batters: [
    'Rohit Sharma',
    'Yashasvi Jaiswal',
    'Virat Kohli',
    'Suryakumar Yadav',
    'Hardik Pandya',
    'Rishabh Pant',
    'Ravindra Jadeja',
    'Axar Patel',
    'Kuldeep Yadav',
    'Jasprit Bumrah',
    'Arshdeep Singh',
  ],
  bowlers: [
    'Jasprit Bumrah',
    'Arshdeep Singh',
    'Hardik Pandya',
    'Kuldeep Yadav',
    'Ravindra Jadeja',
    'Axar Patel',
  ],
};

export const AUS_TEAM: TeamInfo = {
  code: 'AUS',
  name: 'Australia',
  shortName: 'AUS',
  batters: [
    'Travis Head',
    'David Warner',
    'Mitchell Marsh',
    'Glenn Maxwell',
    'Marcus Stoinis',
    'Tim David',
    'Matthew Wade',
    'Pat Cummins',
    'Mitchell Starc',
    'Adam Zampa',
    'Josh Hazlewood',
  ],
  bowlers: [
    'Mitchell Starc',
    'Josh Hazlewood',
    'Pat Cummins',
    'Adam Zampa',
    'Glenn Maxwell',
    'Marcus Stoinis',
  ],
};

export function createInitialDemoMatch(nowIso: string): MatchRecord {
  return {
    id: 'demo',
    title: 'IND vs AUS · 3rd T20I',
    series: 'Border-Gavaskar T20 Series',
    venue: 'M. Chinnaswamy Stadium, Bengaluru',
    format: 'T20 (6-over live loop)',
    status: 'live',
    totalOvers: DEMO_TOTAL_OVERS,
    teamA: IND_TEAM,
    teamB: AUS_TEAM,
    currentInnings: 1,
    target: null,
    matchCycle: 1,
    nextSeq: 1,
    cycleStartSeq: 1,
    resultText: null,
    updatedAt: nowIso,
  };
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completedOvers}.${rem}`;
}

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predicted: PredictionBucket, actualBucket: PredictionBucket): number {
  const order: PredictionBucket[] = ['0-5', '6-10', '11+'];
  const diff = Math.abs(order.indexOf(predicted) - order.indexOf(actualBucket));
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function getTeamsForInnings(match: MatchRecord, innings: 1 | 2): { batting: TeamInfo; bowling: TeamInfo } {
  if (innings === 1) {
    return { batting: match.teamA, bowling: match.teamB };
  }
  return { batting: match.teamB, bowling: match.teamA };
}

function getOrCreateBatter(map: Map<string, BatterStats>, name: string): BatterStats {
  let entry = map.get(name);
  if (!entry) {
    entry = {
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      out: false,
      dismissalText: null,
      onStrike: false,
      atCrease: false,
    };
    map.set(name, entry);
  }
  return entry;
}

function getOrCreateBowler(map: Map<string, BowlerStats>, name: string): BowlerStats {
  let entry = map.get(name);
  if (!entry) {
    entry = {
      name,
      legalBalls: 0,
      overs: '0.0',
      runs: 0,
      wickets: 0,
      economy: 0,
      isCurrent: false,
    };
    map.set(name, entry);
  }
  return entry;
}

export function computeInningsState(
  match: MatchRecord,
  innings: 1 | 2,
  allCycleBalls: BallEvent[],
): {
  scorecard: InningsScorecard;
  striker: string;
  nonStriker: string;
  currentBowler: string;
  currentOver: number;
  currentOverLegalBalls: number;
  currentOverBalls: BallEvent[];
} {
  const { batting, bowling } = getTeamsForInnings(match, innings);
  const inningsBalls = allCycleBalls
    .filter((b) => b.innings === innings)
    .sort((a, b) => a.seq - b.seq);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let nextBatterIdx = 2;

  let striker = batting.batters[0];
  let nonStriker = batting.batters[1];

  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const overMap = new Map<number, OverSummary>();
  const fallOfWickets: FallOfWicket[] = [];

  getOrCreateBatter(batterMap, striker);
  getOrCreateBatter(batterMap, nonStriker);

  for (const ball of inningsBalls) {
    runs += ball.totalRuns;
    extras += ball.extras;

    const bat = getOrCreateBatter(batterMap, ball.striker);
    const bowl = getOrCreateBowler(bowlerMap, ball.bowler);

    bat.runs += ball.runsBat;
    if (ball.extraType !== 'wide') {
      bat.balls += 1;
    }
    if (ball.runsBat === 4) bat.fours += 1;
    if (ball.runsBat === 6) bat.sixes += 1;

    // Byes and leg byes are not charged against the bowler.
    if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
      // no bowler runs charged
    } else {
      bowl.runs += ball.totalRuns;
    }

    if (ball.legal) {
      legalBalls += 1;
      bowl.legalBalls += 1;
    }

    let overSummary = overMap.get(ball.over);
    if (!overSummary) {
      overSummary = {
        innings,
        over: ball.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        completed: false,
        bucket: null,
      };
      overMap.set(ball.over, overSummary);
    }
    overSummary.runs += ball.totalRuns;
    if (ball.legal) {
      overSummary.legalBalls += 1;
    }

    // Track strike and dismissals accurately from the recorded ball sequence.
    striker = ball.striker;
    nonStriker = ball.nonStriker;

    if (ball.isWicket) {
      wickets += 1;
      overSummary.wickets += 1;
      bowl.wickets += 1;
      bat.out = true;
      bat.dismissalText = ball.dismissalText || `b ${ball.bowler}`;
      fallOfWickets.push({
        wicketNumber: wickets,
        score: runs,
        overs: formatOvers(legalBalls),
        batter: ball.striker,
        dismissalText: bat.dismissalText,
      });

      if (nextBatterIdx < batting.batters.length) {
        striker = batting.batters[nextBatterIdx];
        nextBatterIdx += 1;
        getOrCreateBatter(batterMap, striker);
      }
    } else if (ball.extraType === 'none' || ball.extraType === 'bye' || ball.extraType === 'legbye' || ball.extraType === 'noball') {
      const rotateRuns = ball.extraType === 'noball' ? ball.runsBat : ball.totalRuns;
      if (rotateRuns % 2 === 1) {
        const tmp = striker;
        striker = nonStriker;
        nonStriker = tmp;
      }
    }

    if (ball.legal && overSummary.legalBalls === 6) {
      overSummary.completed = true;
      overSummary.bucket = bucketForRuns(overSummary.runs);
      const tmp = striker;
      striker = nonStriker;
      nonStriker = tmp;
    }
  }

  const currentOver = Math.floor(legalBalls / 6);
  const currentOverLegalBalls = legalBalls % 6;
  const currentBowler = bowling.bowlers[currentOver % bowling.bowlers.length];
  const currentOverBalls = inningsBalls.filter((b) => b.over === currentOver);

  for (const b of batterMap.values()) {
    b.strikeRate = b.balls > 0 ? Math.round((b.runs / b.balls) * 1000) / 10 : 0;
    b.atCrease = !b.out && (b.name === striker || b.name === nonStriker);
    b.onStrike = !b.out && b.name === striker;
  }

  for (const bw of bowlerMap.values()) {
    bw.overs = formatOvers(bw.legalBalls);
    bw.economy = bw.legalBalls > 0 ? Math.round((bw.runs / (bw.legalBalls / 6)) * 100) / 100 : 0;
    bw.isCurrent = bw.name === currentBowler;
  }

  const runRate = legalBalls > 0 ? Math.round((runs / (legalBalls / 6)) * 100) / 100 : 0;
  const overSummaries = Array.from(overMap.values()).sort((a, b) => a.over - b.over);

  return {
    scorecard: {
      innings,
      battingTeamCode: batting.code,
      battingTeamName: batting.name,
      bowlingTeamCode: bowling.code,
      bowlingTeamName: bowling.name,
      runs,
      wickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      runRate,
      extras,
      batters: Array.from(batterMap.values()),
      bowlers: Array.from(bowlerMap.values()),
      overSummaries,
      fallOfWickets,
    },
    striker,
    nonStriker,
    currentBowler,
    currentOver,
    currentOverLegalBalls,
    currentOverBalls,
  };
}

export function computeScorecard(match: MatchRecord, allBalls: BallEvent[]): MatchScorecard {
  const cycleBalls = allBalls.filter((b) => b.matchId === match.id && b.cycle === match.matchCycle);
  const inn1 = computeInningsState(match, 1, cycleBalls);
  const hasInn2 = match.currentInnings === 2 || cycleBalls.some((b) => b.innings === 2);
  const inn2 = hasInn2 ? computeInningsState(match, 2, cycleBalls) : null;
  const active = match.currentInnings === 2 && inn2 ? inn2 : inn1;

  const totalBallsInInnings = match.totalOvers * 6;
  const remainingBalls = Math.max(0, totalBallsInInnings - active.scorecard.legalBalls);
  const target = match.currentInnings === 2 ? (match.target ?? inn1.scorecard.runs + 1) : null;
  const requiredRuns = target !== null ? Math.max(0, target - active.scorecard.runs) : null;
  const requiredRunRate =
    requiredRuns !== null && remainingBalls > 0
      ? Math.round((requiredRuns / (remainingBalls / 6)) * 100) / 100
      : requiredRuns === 0
        ? 0
        : null;

  const lastSeq = cycleBalls.reduce((max, b) => Math.max(max, b.seq), match.nextSeq - 1);

  return {
    matchId: match.id,
    cycle: match.matchCycle,
    title: match.title,
    series: match.series,
    venue: match.venue,
    status: match.status,
    totalOvers: match.totalOvers,
    currentInnings: match.currentInnings,
    target,
    requiredRuns,
    remainingBalls,
    requiredRunRate,
    currentOver: active.currentOver,
    currentOverLegalBalls: active.currentOverLegalBalls,
    currentOverBalls: active.currentOverBalls,
    striker: active.striker,
    nonStriker: active.nonStriker,
    currentBowler: active.currentBowler,
    lastSeq,
    resultText: match.resultText,
    innings1: inn1.scorecard,
    innings2: inn2 ? inn2.scorecard : null,
  };
}

const DISMISSAL_TEMPLATES = [
  (bowler: string, fielder: string) => `c ${fielder} b ${bowler}`,
  (bowler: string) => `b ${bowler}`,
  (bowler: string) => `lbw b ${bowler}`,
  (bowler: string, fielder: string) => `c ${fielder} (deep mid-wicket) b ${bowler}`,
];

function pickWeightedOutcome(): BallOutcomePreset {
  const r = Math.random();
  if (r < 0.24) return 'dot';
  if (r < 0.56) return '1';
  if (r < 0.70) return '2';
  if (r < 0.72) return '3';
  if (r < 0.84) return '4';
  if (r < 0.91) return '6';
  if (r < 0.94) return 'wide';
  if (r < 0.955) return 'noball';
  return 'wicket';
}

export function buildBaselineCommentary(ball: {
  striker: string;
  bowler: string;
  runsBat: number;
  extraType: ExtraType;
  isWicket: boolean;
  dismissalText: string | null;
  totalRuns: number;
}): string {
  if (ball.isWicket) {
    return `Wicket! ${ball.striker} departs (${ball.dismissalText ?? `b ${ball.bowler}`}).`;
  }
  if (ball.extraType === 'wide') {
    return `Wide ball from ${ball.bowler}, ${ball.totalRuns} extra run added.`;
  }
  if (ball.extraType === 'noball') {
    return `No-ball by ${ball.bowler}; ${ball.runsBat > 0 ? `${ball.runsBat} off the bat plus` : ''} free hit coming up.`;
  }
  if (ball.runsBat === 6) {
    return `SIX! ${ball.striker} launches ${ball.bowler} cleanly over the ropes.`;
  }
  if (ball.runsBat === 4) {
    return `FOUR! ${ball.striker} finds the boundary off ${ball.bowler}.`;
  }
  if (ball.runsBat === 0) {
    return `Dot ball — ${ball.bowler} keeps ${ball.striker} quiet.`;
  }
  return `${ball.runsBat} run${ball.runsBat === 1 ? '' : 's'} taken by ${ball.striker} off ${ball.bowler}.`;
}

export function buildNextBall(
  match: MatchRecord,
  allBalls: BallEvent[],
  preset?: BallOutcomePreset,
): { ball: BallEvent; overCompleted: boolean; completedOverNumber: number | null; inningsEnded: boolean; matchEnded: boolean } {
  const cycleBalls = allBalls.filter((b) => b.matchId === match.id && b.cycle === match.matchCycle);
  const innings = match.currentInnings;
  const state = computeInningsState(match, innings, cycleBalls);
  const { batting, bowling } = getTeamsForInnings(match, innings);

  const chosen = preset ?? pickWeightedOutcome();
  let legal = true;
  let runsBat = 0;
  let extras = 0;
  let extraType: ExtraType = 'none';
  let isWicket = false;
  let dismissalText: string | null = null;

  if (chosen === 'dot') {
    runsBat = 0;
  } else if (chosen === '1') {
    runsBat = 1;
  } else if (chosen === '2') {
    runsBat = 2;
  } else if (chosen === '3') {
    runsBat = 3;
  } else if (chosen === '4') {
    runsBat = 4;
  } else if (chosen === '6') {
    runsBat = 6;
  } else if (chosen === 'wide') {
    legal = false;
    extras = 1;
    extraType = 'wide';
  } else if (chosen === 'noball') {
    legal = false;
    extras = 1;
    extraType = 'noball';
    runsBat = Math.random() < 0.35 ? 1 : 0;
  } else if (chosen === 'wicket') {
    isWicket = true;
    const fielder = bowling.batters[Math.floor(Math.random() * bowling.batters.length)];
    const tmpl = DISMISSAL_TEMPLATES[Math.floor(Math.random() * DISMISSAL_TEMPLATES.length)];
    dismissalText = tmpl(state.currentBowler, fielder);
  }

  const totalRuns = runsBat + extras;
  const ballInOver = legal ? state.currentOverLegalBalls + 1 : state.currentOverLegalBalls;
  const displayOver = `${state.currentOver}.${ballInOver}`;
  const seq = match.nextSeq;
  const timestamp = new Date().toISOString();

  const ball: BallEvent = {
    matchId: match.id,
    seq,
    cycle: match.matchCycle,
    innings,
    over: state.currentOver,
    ballInOver,
    displayOver,
    legal,
    runsBat,
    extras,
    extraType,
    totalRuns,
    isWicket,
    dismissalText,
    striker: state.striker,
    nonStriker: state.nonStriker,
    bowler: state.currentBowler,
    battingTeam: batting.code,
    bowlingTeam: bowling.code,
    commentary: buildBaselineCommentary({
      striker: state.striker,
      bowler: state.currentBowler,
      runsBat,
      extraType,
      isWicket,
      dismissalText,
      totalRuns,
    }),
    commentaryPending: true,
    timestamp,
  };

  const newLegalBalls = state.scorecard.legalBalls + (legal ? 1 : 0);
  const newWickets = state.scorecard.wickets + (isWicket ? 1 : 0);
  const newRuns = state.scorecard.runs + totalRuns;
  const overCompleted = legal && state.currentOverLegalBalls + 1 === 6;
  const allOut = newWickets >= 10;
  const oversDone = newLegalBalls >= match.totalOvers * 6;
  const targetChased = innings === 2 && match.target !== null && newRuns >= match.target;

  const inningsEnded = allOut || oversDone || targetChased;
  const matchEnded = innings === 2 && inningsEnded;

  return {
    ball,
    overCompleted,
    completedOverNumber: overCompleted ? state.currentOver : null,
    inningsEnded,
    matchEnded,
  };
}

export function computeLeaderboard(matchId: string, predictions: PredictionRecord[]): LeaderboardEntry[] {
  const byUser = new Map<string, LeaderboardEntry>();
  for (const pred of predictions) {
    if (pred.matchId !== matchId) continue;
    let entry = byUser.get(pred.userId);
    if (!entry) {
      entry = {
        rank: 0,
        userId: pred.userId,
        userName: pred.userName,
        points: 0,
        predictions: 0,
        exactHits: 0,
        adjacentHits: 0,
      };
      byUser.set(pred.userId, entry);
    }
    entry.predictions += 1;
    if (pred.scored) {
      entry.points += pred.pointsAwarded;
      if (pred.pointsAwarded === 10) entry.exactHits += 1;
      else if (pred.pointsAwarded === 3) entry.adjacentHits += 1;
    }
  }

  return Array.from(byUser.values())
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.exactHits !== a.exactHits) return b.exactHits - a.exactHits;
      return a.userName.localeCompare(b.userName);
    })
    .map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

export function seedInitialDemoBalls(match: MatchRecord): BallEvent[] {
  const presets: BallOutcomePreset[] = [
    '1', '4', 'dot', '2', 'wide', '6', '1',
    'dot', '1', 'wicket', '4', '1', 'dot',
    '2', '4', 'dot',
  ];
  const balls: BallEvent[] = [];
  for (const preset of presets) {
    const { ball } = buildNextBall(match, balls, preset);
    ball.commentaryPending = false;
    balls.push(ball);
    match.nextSeq += 1;
  }
  return balls;
}
