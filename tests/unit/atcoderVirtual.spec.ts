import {expect, test} from '@playwright/test';
import {calculateAtcoderVirtualScore, getAtcoderProblemUrl, getMaxRawScore, isValidAtcoderUserId} from '../../lib/atcoderVirtual.js';
import type {AtcoderSubmission} from '../../lib/atcoderVirtual.js';
import type {AtcoderVirtualConfiguration} from '../../src/lib/schema.js';

const config: AtcoderVirtualConfiguration = {
	durationSeconds: 6000,
	wrongPenaltySeconds: 300,
	problems: [
		{label: 'A', title: 'A', contestId: 'abc100', problemId: 'abc100_a', score: 100},
		{label: 'B', title: 'B', contestId: 'abc100', problemId: 'abc100_b', score: 200},
		{label: 'C', title: 'C', contestId: 'arc100', problemId: 'arc100_a', score: 300},
	],
};

const start = 1_000_000;
const end = start + config.durationSeconds;

let nextId = 1;
const submission = (problemId: string, elapsed: number, result: string): AtcoderSubmission => ({
	id: nextId++,
	epoch_second: start + elapsed,
	problem_id: problemId,
	contest_id: 'dummy',
	user_id: 'user',
	language: 'C++',
	result,
});

test('isValidAtcoderUserId', () => {
	expect(isValidAtcoderUserId('hakatashi')).toBe(true);
	expect(isValidAtcoderUserId('a_1')).toBe(true);
	expect(isValidAtcoderUserId('ab')).toBe(false);
	expect(isValidAtcoderUserId('a'.repeat(17))).toBe(false);
	expect(isValidAtcoderUserId('foo-bar')).toBe(false);
	expect(isValidAtcoderUserId('')).toBe(false);
});

test('getAtcoderProblemUrl and getMaxRawScore', () => {
	expect(getAtcoderProblemUrl(config.problems[0])).toBe('https://atcoder.jp/contests/abc100/tasks/abc100_a');
	expect(getMaxRawScore(config)).toBe(600);
});

test('no submissions', () => {
	const score = calculateAtcoderVirtualScore(config, [], {startSecond: start, endSecond: end});
	expect(score.rawScore).toBe(0);
	expect(score.tiebreakScore).toBe(0);
	expect(score.results.get('abc100_a')).toEqual({acceptedAt: null, wrongCount: 0, pendingCount: 0});
});

test('scores with penalties of accepted problems only', () => {
	const submissions = [
		submission('abc100_a', 60, 'WA'),
		submission('abc100_a', 120, 'CE'),
		submission('abc100_a', 180, 'AC'),
		// Wrong answers after the AC are not counted
		submission('abc100_a', 200, 'WA'),
		submission('abc100_b', 500, 'TLE'),
		submission('abc100_b', 600, 'RE'),
		submission('abc100_b', 900, 'AC'),
		// Wrong answers to unaccepted problems are not penalized
		submission('arc100_a', 1000, 'WA'),
		submission('arc100_a', 1100, 'WJ'),
	];
	const score = calculateAtcoderVirtualScore(config, submissions, {startSecond: start, endSecond: end});
	expect(score.rawScore).toBe(300);
	expect(score.tiebreakScore).toBe(900 + 3 * 300);
	expect(score.results.get('abc100_a')).toEqual({acceptedAt: start + 180, wrongCount: 1, pendingCount: 0});
	expect(score.results.get('abc100_b')).toEqual({acceptedAt: start + 900, wrongCount: 2, pendingCount: 0});
	expect(score.results.get('arc100_a')).toEqual({acceptedAt: null, wrongCount: 1, pendingCount: 1});
});

test('ignores submissions outside of the time limit and of other problems', () => {
	const submissions = [
		submission('abc100_a', -10, 'AC'),
		submission('abc100_b', 6000, 'AC'),
		submission('abc001_a', 10, 'AC'),
		submission('arc100_a', 5999, 'AC'),
	];
	const score = calculateAtcoderVirtualScore(config, submissions, {startSecond: start, endSecond: end});
	expect(score.rawScore).toBe(300);
	expect(score.tiebreakScore).toBe(5999);
});

test('orders submissions by time regardless of the input order', () => {
	const ac = submission('abc100_b', 300, 'AC');
	const wa = submission('abc100_b', 100, 'WA');
	const score = calculateAtcoderVirtualScore(config, [ac, wa], {startSecond: start, endSecond: end});
	expect(score.tiebreakScore).toBe(300 + 300);
});
