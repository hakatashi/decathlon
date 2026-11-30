import {expect, test} from '@playwright/test';
import {calculateProblemSolvingScore, isCorrectAnswer, normalizeAnswer, validateAnswer} from '../../lib/problemSolving.js';
import type {ProblemSolvingConfiguration} from '../../src/lib/schema.js';

test('normalizers', () => {
	expect(normalizeAnswer(' Ａｂｃ １２３ ', 'nfkc-ignore-space')).toBe('Abc123');
	expect(normalizeAnswer('カタカナ ひらがな', 'hiragana')).toBe('かたかなひらがな');
	expect(normalizeAnswer('かたかな', 'katakana')).toBe('カタカナ');
	expect(normalizeAnswer('ＡＢｃ', 'loose')).toBe('abc');
	expect(normalizeAnswer(' a b ', 'none')).toBe(' a b ');
	expect(normalizeAnswer(' a b ', 'trim')).toBe('a b');
});

test('validators', () => {
	expect(validateAnswer('', undefined)).not.toBeNull();
	expect(validateAnswer('abc', {type: 'none'})).toBeNull();
	expect(validateAnswer('しんぶんし', {type: 'hiragana-palindrome'})).toBeNull();
	expect(validateAnswer('しんぶん', {type: 'hiragana-palindrome'})).not.toBeNull();
	expect(validateAnswer('シンブンシ', {type: 'hiragana-palindrome'})).not.toBeNull();
	expect(validateAnswer('かな', {type: 'hiragana-only'})).toBeNull();
	expect(validateAnswer('かな1', {type: 'hiragana-only'})).not.toBeNull();
	expect(validateAnswer('cba', {type: 'sorted-chars-match', target: 'abc'})).toBeNull();
	expect(validateAnswer('abd', {type: 'sorted-chars-match', target: 'abc'})).not.toBeNull();
});

test('isCorrectAnswer normalizes both sides', () => {
	const problem = {answers: ['ねこ', 'Cat'], normalizer: 'loose' as const};
	expect(isCorrectAnswer(normalizeAnswer('ネコ', 'loose'), problem)).toBe(true);
	expect(isCorrectAnswer(normalizeAnswer('ＣＡＴ', 'loose'), problem)).toBe(true);
	expect(isCorrectAnswer(normalizeAnswer('いぬ', 'loose'), problem)).toBe(false);
});

const config: ProblemSolvingConfiguration = {
	wrongPenaltySeconds: 60,
	problems: [
		{id: 'a', title: 'A', statement: '', score: 100, answers: ['x'], hints: [{id: 'h1', title: '', penaltySeconds: 30, content: ''}]},
		{id: 'b', title: 'B', statement: '', score: 200, answers: ['y']},
	],
};

test('score: penalties apply to solved problems only', () => {
	const result = calculateProblemSolvingScore(config, {
		startedAt: 0,
		deadline: null,
		submissions: [
			{problemId: 'a', status: 'wrong', at: 10_000},
			{problemId: 'a', status: 'correct', at: 100_000},
			{problemId: 'a', status: 'wrong', at: 110_000},
			{problemId: 'b', status: 'wrong', at: 120_000},
		],
		hintOpenings: [{problemId: 'a', hintId: 'h1', at: 50_000}],
	});
	expect(result.rawScore).toBe(100);
	// 100s + 1 wrong * 60s + hint 30s
	expect(result.tiebreakScore).toBe(190);
});

test('score: final correct time is the last solved problem plus all penalties', () => {
	const result = calculateProblemSolvingScore(config, {
		startedAt: 1000,
		deadline: null,
		submissions: [
			{problemId: 'a', status: 'correct', at: 31_000},
			{problemId: 'b', status: 'wrong', at: 40_000},
			{problemId: 'b', status: 'correct', at: 101_000},
		],
		// a hint opened after solving does not count
		hintOpenings: [{problemId: 'a', hintId: 'h1', at: 50_000}],
	});
	expect(result.rawScore).toBe(300);
	expect(result.tiebreakScore).toBe(100 + 60);
});

test('score: submissions after the deadline are ignored and unsolved gives zero', () => {
	const result = calculateProblemSolvingScore(config, {
		startedAt: 0,
		deadline: 50_000,
		submissions: [{problemId: 'a', status: 'correct', at: 60_000}],
		hintOpenings: [],
	});
	expect(result.rawScore).toBe(0);
	expect(result.tiebreakScore).toBe(0);
});
