import {expect, test} from '@playwright/test';
import {
	calculateEstimathonScore,
	exponentToValue,
	formatEstimathonNumber,
	formatEstimathonNumberAuto,
	getIntervalScore,
	isValidInterval,
	joinScientific,
	parseEstimathonNumber,
	splitScientific,
} from '../../lib/estimathon.js';
import {calculateGameRanking, calculateScore, compareScoreRecords} from '../../lib/scores.js';
import type {EstimathonConfiguration, Game, Score, ScoreConfigurationLogScoreAndRank} from '../../src/lib/schema.js';

const configuration: Pick<EstimathonConfiguration, 'problems'> = {
	problems: [
		{id: 'a', title: 'A', statement: '', answer: 100},
		{id: 'b', title: 'B', statement: '', answer: 5},
		{id: 'c', title: 'C', statement: '', answer: 3e9},
	],
};

test('interval score is floor(max / min)', () => {
	expect(getIntervalScore({min: 1, max: 1})).toBe(1);
	expect(getIntervalScore({min: 2, max: 7})).toBe(3);
	// 0.3 / 0.1 is 2.9999999999999996 in floating point
	expect(getIntervalScore({min: 0.1, max: 0.3})).toBe(3);
	expect(getIntervalScore({min: 1e-5, max: 1e15})).toBe(1e20);
});

test('estimathon score doubles for each missed problem', () => {
	// All correct: 10 + 2 + 5 + 1
	expect(calculateEstimathonScore(configuration, {
		a: {min: 50, max: 100},
		b: {min: 1, max: 5},
		c: {min: 3e9, max: 3e9},
	}).rawScore).toBe(18);

	// b is wrong and c is missing: (10 + 2) * 2^2
	const score = calculateEstimathonScore(configuration, {a: {min: 50, max: 100}, b: {min: 1, max: 2}});
	expect(score.rawScore).toBe(48);
	expect(score.missedCount).toBe(2);
	expect(score.results.map(({isCorrect}) => isCorrect)).toEqual([true, false, false]);

	// Nothing submitted
	expect(calculateEstimathonScore({...configuration, baseScore: 5}, {}).rawScore).toBe(40);
});

test('both ends of an interval are positive integers', () => {
	expect(isValidInterval({min: 1, max: 1})).toBe(true);
	expect(isValidInterval({min: 1, max: 1e300})).toBe(true);
	expect(isValidInterval({min: 0, max: 1})).toBe(false);
	expect(isValidInterval({min: 1.5, max: 2})).toBe(false);
	expect(isValidInterval({min: 1, max: 2.5})).toBe(false);
	expect(isValidInterval({min: 3, max: 2})).toBe(false);
	expect([0, 0.01, 0.3, 1.09, 15].map(exponentToValue)).toEqual([1, 1, 2, 12, 1e15]);
});

test('numbers in both notations', () => {
	expect(formatEstimathonNumber(1.5e-5, 'standard')).toBe('0.000015');
	expect(formatEstimathonNumber(1.2e6, 'standard')).toBe('1200000');
	expect(formatEstimathonNumber(1.2e6, 'scientific')).toBe('1.2e+6');
	expect(parseEstimathonNumber('1,200,000')).toBe(1.2e6);
	expect(parseEstimathonNumber('1.2e6')).toBe(1.2e6);
	expect(parseEstimathonNumber('1.2E-5')).toBe(1.2e-5);
	expect(parseEstimathonNumber('1.2×10^6')).toBe(1.2e6);
	expect(parseEstimathonNumber('１２３')).toBe(123);
	expect(parseEstimathonNumber('abc')).toBeNull();
	expect(parseEstimathonNumber('')).toBeNull();
	expect(parseEstimathonNumber('1e999')).toBeNull();
	expect(formatEstimathonNumberAuto(5.97e24)).toBe('5.97e+24');
	expect(formatEstimathonNumberAuto(333)).toBe('333');
});

test('n × 10^m form', () => {
	expect(splitScientific(1.2e6)).toEqual({mantissa: '1.2', exponent: '6'});
	expect(splitScientific(0.00015)).toEqual({mantissa: '1.5', exponent: '-4'});
	expect(splitScientific(3)).toEqual({mantissa: '3', exponent: '0'});
	expect(joinScientific('1.2', '6')).toBe(1.2e6);
	expect(joinScientific('3', '-5')).toBe(3e-5);
	expect(joinScientific('12', '3')).toBe(12000);
	expect(joinScientific('1.5', '−4')).toBe(1.5e-4);
	expect(joinScientific('1.5', '0.5')).toBeNull();
	expect(joinScientific('', '3')).toBeNull();
	expect(joinScientific('1', '')).toBeNull();
});

const logConfiguration: ScoreConfigurationLogScoreAndRank = {
	type: 'log-score-and-rank',
	scoreWeight: 4,
	rankRatio: 0.2,
	rankWeight: 2,
	logarithmBase: 2,
	minRawScore: 23,
};

test('log-score-and-rank score', () => {
	// The best raw score at the first rank gets the full point
	expect(calculateScore(23, 0, 100, logConfiguration)).toBeCloseTo(100);
	// 4 times the minimum: 80 * 4 / (2 + 4) + 20 * 2 / (1 + 2)
	expect(calculateScore(92, 1, 100, logConfiguration)).toBeCloseTo(80 * 4 / 6 + 20 * 2 / 3);
	// A raw score below the minimum does not exceed the full point
	expect(calculateScore(10, 0, 100, logConfiguration)).toBeCloseTo(100);
});

test('a lower raw score ranks higher in log-score-and-rank', () => {
	const game = {
		maxPoint: 100,
		authors: [],
		adminBonus: {type: 'topPlayer', count: 1},
		tiebreakOrder: 'asc',
		scoreConfiguration: logConfiguration,
	} as unknown as Game;
	const scores = [
		{user: 'alice', rawScore: 100, tiebreakScore: 10},
		{user: 'bob', rawScore: 30, tiebreakScore: 50},
		{user: 'carol', rawScore: 100, tiebreakScore: 5},
	] as unknown as Score[];
	const ranking = calculateGameRanking(game, scores);
	expect(ranking.map(({user, rank}) => [user, rank])).toEqual([['bob', 0], ['carol', 1], ['alice', 2]]);
	expect(ranking[0].point).toBeGreaterThan(ranking[1].point);
	expect(compareScoreRecords(scores[1], scores[0], game)).toBeLessThan(0);
});
