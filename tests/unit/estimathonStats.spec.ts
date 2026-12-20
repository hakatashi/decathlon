import {expect, test} from '@playwright/test';
import {buildEstimathonProblemStats, buildEstimathonStandings, getChartExponentRange, getLogDistance} from '../../lib/estimathonStats.js';

const configuration = {
	problems: [
		{id: 'a', title: 'A', statement: '', answer: 100},
		{id: 'b', title: 'B', statement: '', answer: 5000},
	],
	baseScore: 10,
};

test('standings are sorted by the raw score and then by the time, sharing ranks on ties', () => {
	const standings = buildEstimathonStandings(configuration, [
		// (10 + 2 + 2) * 2^0 = 14
		{userId: 'slow', answers: {a: {min: 50, max: 100}, b: {min: 5000, max: 10000}}, submissionCount: 2, elapsedSeconds: 300},
		// (10 + 2) * 2^1 = 24
		{userId: 'missed', answers: {a: {min: 50, max: 100}, b: {min: 1, max: 10}}, submissionCount: 2, elapsedSeconds: 10},
		{userId: 'fast', answers: {a: {min: 60, max: 120}, b: {min: 2500, max: 5000}}, submissionCount: 3, elapsedSeconds: 100},
		{userId: 'tied', answers: {a: {min: 60, max: 120}, b: {min: 2500, max: 5000}}, submissionCount: 3, elapsedSeconds: 100},
		{userId: 'unknown', answers: {a: {min: 60, max: 120}, b: {min: 2500, max: 5000}}, submissionCount: 3, elapsedSeconds: null},
	]);
	expect(standings.map(({userId, rank, rawScore}) => [userId, rank, rawScore])).toEqual([
		['fast', 1, 14],
		['tied', 1, 14],
		['slow', 3, 14],
		['unknown', 4, 14],
		['missed', 5, 24],
	]);
	expect(standings[4].correctCount).toBe(1);
	expect(standings[4].missedCount).toBe(1);
});

test('problem stats order the correct intervals by width and the wrong ones by the distance to the answer', () => {
	const [stats] = buildEstimathonProblemStats(configuration, [
		{userId: 'wide', answers: {a: {min: 1, max: 1000}}},
		{userId: 'narrow', answers: {a: {min: 90, max: 110}}},
		{userId: 'far', answers: {a: {min: 1e6, max: 1e7}}},
		{userId: 'near', answers: {a: {min: 200, max: 300}}},
		{userId: 'none', answers: {}},
	]);
	expect(stats.entries.map((entry) => entry.userId)).toEqual(['narrow', 'wide', 'near', 'far']);
	expect(stats.correctCount).toBe(2);
	expect(stats.bestEntries.map((entry) => entry.userId)).toEqual(['narrow']);
	expect(stats.medianCorrectScore).toBe(500.5);
});

test('log distance and chart range', () => {
	expect(getLogDistance(100, {min: 10, max: 1000})).toBe(0);
	expect(getLogDistance(100, {min: 1000, max: 2000})).toBeCloseTo(1);
	expect(getLogDistance(100, {min: 1, max: 10})).toBeCloseTo(1);
	expect(getChartExponentRange(100, [{min: 1000, max: 1000}])).toEqual({low: 2, high: 3});
	expect(getChartExponentRange(5, [{min: 3, max: 7}])).toEqual({low: 0, high: 1});
	expect(getChartExponentRange(150, [{min: 20, max: 1e6}])).toEqual({low: 1, high: 6});
});
