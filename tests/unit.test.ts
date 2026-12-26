import assert from 'node:assert/strict';
import {
  bucketForRuns,
  computeScorecard,
  createInitialDemoMatch,
  buildNextBall,
  scorePrediction,
} from '../server/cricket.ts';
import type { BallEvent } from '../server/types.ts';

// 1. Unit tests: prediction buckets and scoring rules
assert.equal(bucketForRuns(0), '0-5');
assert.equal(bucketForRuns(5), '0-5');
assert.equal(bucketForRuns(6), '6-10');
assert.equal(bucketForRuns(10), '6-10');
assert.equal(bucketForRuns(11), '11+');
assert.equal(bucketForRuns(22), '11+');

assert.equal(scorePrediction('0-5', '0-5'), 10);
assert.equal(scorePrediction('6-10', '6-10'), 10);
assert.equal(scorePrediction('11+', '11+'), 10);
assert.equal(scorePrediction('0-5', '6-10'), 3);
assert.equal(scorePrediction('6-10', '11+'), 3);
assert.equal(scorePrediction('0-5', '11+'), 0);
assert.equal(scorePrediction('11+', '0-5'), 0);

// 2. Unit tests: wides/no-balls do not increment legal ball count or overs
const match = createInitialDemoMatch(new Date().toISOString());
const balls: BallEvent[] = [];
const sequence = ['1', 'wide', '4', 'noball', 'dot', '2', '6', 'wicket'] as const;
for (const outcome of sequence) {
  const { ball } = buildNextBall(match, balls, outcome);
  balls.push(ball);
  match.nextSeq += 1;
}
const card = computeScorecard(match, balls);
assert.equal(card.innings1.legalBalls, 6, 'wides and no-balls must not count as legal balls');
assert.equal(card.innings1.overs, '1.0', 'six legal balls equal 1.0 overs');
assert.equal(card.innings1.wickets, 1, 'one wicket should be recorded');
assert.ok(card.innings1.runs >= 15, 'total runs should include bat runs plus extras');
assert.equal(card.innings1.overSummaries[0].completed, true);

console.log('Unit tests passed: prediction scoring, extras, legal-ball overs, and wicket tracking.');
