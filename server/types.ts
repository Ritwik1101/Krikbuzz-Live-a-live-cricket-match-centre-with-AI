export type UserRole = 'fan' | 'admin';
export type PredictionBucket = '0-5' | '6-10' | '11+';
export type ExtraType = 'none' | 'wide' | 'noball' | 'bye' | 'legbye';
export type BallOutcomePreset = 'dot' | '1' | '2' | '3' | '4' | '6' | 'wide' | 'noball' | 'wicket';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  salt: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface TeamInfo {
  code: string;
  name: string;
  shortName: string;
  batters: string[];
  bowlers: string[];
}

export interface MatchRecord {
  id: string;
  title: string;
  series: string;
  venue: string;
  format: string;
  status: 'live' | 'innings_break' | 'completed';
  totalOvers: number;
  teamA: TeamInfo;
  teamB: TeamInfo;
  currentInnings: 1 | 2;
  target: number | null;
  matchCycle: number;
  nextSeq: number;
  cycleStartSeq: number;
  resultText: string | null;
  updatedAt: string;
}

export interface BallEvent {
  matchId: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  displayOver: string;
  legal: boolean;
  runsBat: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isWicket: boolean;
  dismissalText: string | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  battingTeam: string;
  bowlingTeam: string;
  commentary: string;
  commentaryPending: boolean;
  timestamp: string;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycle: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  scored: boolean;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  pointsAwarded: number;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  role: UserRole;
  text: string;
  createdAt: string;
}

export interface InningsSummaryRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  battingTeam: string;
  finalScore: string;
  overs: string;
  summary: string;
  highlights: string[];
  generatedAt: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissalText: string | null;
  onStrike: boolean;
  atCrease: boolean;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
  isCurrent: boolean;
}

export interface OverSummary {
  innings: 1 | 2;
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  completed: boolean;
  bucket: PredictionBucket | null;
}

export interface FallOfWicket {
  wicketNumber: number;
  score: number;
  overs: string;
  batter: string;
  dismissalText: string;
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeamCode: string;
  battingTeamName: string;
  bowlingTeamCode: string;
  bowlingTeamName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  overSummaries: OverSummary[];
  fallOfWickets: FallOfWicket[];
}

export interface MatchScorecard {
  matchId: string;
  cycle: number;
  title: string;
  series: string;
  venue: string;
  status: 'live' | 'innings_break' | 'completed';
  totalOvers: number;
  currentInnings: 1 | 2;
  target: number | null;
  requiredRuns: number | null;
  remainingBalls: number;
  requiredRunRate: number | null;
  currentOver: number;
  currentOverLegalBalls: number;
  currentOverBalls: BallEvent[];
  striker: string;
  nonStriker: string;
  currentBowler: string;
  lastSeq: number;
  resultText: string | null;
  innings1: InningsScorecard;
  innings2: InningsScorecard | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  points: number;
  predictions: number;
  exactHits: number;
  adjacentHits: number;
}

export interface DatabaseState {
  adminClaimHash: string | null;
  adminClaimSalt: string | null;
  users: UserRecord[];
  matches: MatchRecord[];
  balls: BallEvent[];
  predictions: PredictionRecord[];
  chat: ChatMessage[];
  summaries: InningsSummaryRecord[];
}
