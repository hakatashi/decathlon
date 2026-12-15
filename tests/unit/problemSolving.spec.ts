import {expect, test} from '@playwright/test';
import {
	calculateProblemSolvingScore,
	countMatrixBoardCells,
	isCorrectAnswer,
	normalizeAnswer,
	parseMatrixBoard,
	serializeMatrixAnswer,
	sha256Hex,
	validateAnswer,
	validateMatrixAnswer,
} from '../../lib/problemSolving.js';
import type {ProblemSolvingConfiguration, ProblemSolvingMatrix} from '../../src/lib/schema.js';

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
	expect(validateAnswer('だんすがすんた', {type: 'hiragana-palindrome'})).not.toBeNull();
	expect(validateAnswer('やったつや', {type: 'hiragana-palindrome'})).not.toBeNull();
	expect(validateAnswer('しんぶん', {type: 'hiragana-palindrome'})).not.toBeNull();
	expect(validateAnswer('シンブンシ', {type: 'hiragana-palindrome'})).not.toBeNull();
	expect(validateAnswer('しんぶんし', {type: 'hiragana-loose-palindrome'})).toBeNull();
	expect(validateAnswer('だんすがすんた', {type: 'hiragana-loose-palindrome'})).toBeNull();
	expect(validateAnswer('ぱんつはつんば', {type: 'hiragana-loose-palindrome'})).toBeNull();
	expect(validateAnswer('うゔ', {type: 'hiragana-loose-palindrome'})).toBeNull();
	expect(validateAnswer('やったつや', {type: 'hiragana-loose-palindrome'})).toBeNull();
	expect(validateAnswer('きゅううゆき', {type: 'hiragana-loose-palindrome'})).toBeNull();
	expect(validateAnswer('ぁあ', {type: 'hiragana-loose-palindrome'})).toBeNull();
	expect(validateAnswer('らーめーら', {type: 'hiragana-loose-palindrome'})).toBeNull();
	expect(validateAnswer('らーあ', {type: 'hiragana-loose-palindrome'})).not.toBeNull();
	expect(validateAnswer('しんぶん', {type: 'hiragana-loose-palindrome'})).not.toBeNull();
	expect(validateAnswer('ダンスガスンダ', {type: 'hiragana-loose-palindrome'})).not.toBeNull();
	expect(validateAnswer('あああ', {type: 'hiragana-palindrome'}, {normalizer: 'nfkc-ignore-space', answers: ['しんぶんし']})).toBe('5文字で入力してください');
	expect(validateAnswer('あああああ', {type: 'hiragana-palindrome'}, {normalizer: 'nfkc-ignore-space', answers: ['しんぶんし']})).toBeNull();
	expect(validateAnswer('あああ', {type: 'hiragana-loose-palindrome'}, {normalizer: 'nfkc-ignore-space', answers: ['だんすがすんた']})).toBe('7文字で入力してください');
	expect(validateAnswer('だんすがすんた', {type: 'hiragana-loose-palindrome'}, {normalizer: 'nfkc-ignore-space', answers: ['だんすがすんた']})).toBeNull();
	expect(validateAnswer('ああああ', {type: 'hiragana-palindrome'}, {normalizer: 'nfkc-ignore-space', answers: ['いいいいい', 'ううう']})).toBe('3・5文字で入力してください');
	expect(validateAnswer('あああ', {type: 'hiragana-palindrome'}, {normalizer: 'nfkc-ignore-space', answers: []})).toBeNull();
	expect(validateAnswer('かな', {type: 'hiragana-only'})).toBeNull();
	expect(validateAnswer('かな1', {type: 'hiragana-only'})).not.toBeNull();
	expect(validateAnswer('cba', {type: 'sorted-chars-match', target: 'abc'})).toBeNull();
	expect(validateAnswer('abd', {type: 'sorted-chars-match', target: 'abc'})).not.toBeNull();
});

test('isCorrectAnswer normalizes both sides', async () => {
	const problem = {answers: ['ねこ', 'Cat'], normalizer: 'loose' as const};
	expect(await isCorrectAnswer(normalizeAnswer('ネコ', 'loose'), problem)).toBe(true);
	expect(await isCorrectAnswer(normalizeAnswer('ＣＡＴ', 'loose'), problem)).toBe(true);
	expect(await isCorrectAnswer(normalizeAnswer('いぬ', 'loose'), problem)).toBe(false);

	const loosePalindromeProblem = {
		answers: ['だんすがすんた'],
		normalizer: 'nfkc-ignore-space' as const,
		validator: {type: 'hiragana-loose-palindrome' as const},
	};
	expect(await isCorrectAnswer(normalizeAnswer('だんすがすんた', loosePalindromeProblem.normalizer), loosePalindromeProblem)).toBe(true);
	expect(await isCorrectAnswer(normalizeAnswer('たんすかすんた', loosePalindromeProblem.normalizer), loosePalindromeProblem)).toBe(false);
});

test('sha256Hex', async () => {
	expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('isCorrectAnswer compares answerHashes with the hash of the normalized answer', async () => {
	const problem = {answerHashes: [await sha256Hex('TSGCTF{flag}')], normalizer: 'trim' as const};
	expect(await isCorrectAnswer(normalizeAnswer('  TSGCTF{flag} ', 'trim'), problem)).toBe(true);
	expect(await isCorrectAnswer(normalizeAnswer('TSGCTF{FLAG}', 'trim'), problem)).toBe(false);
	expect(await isCorrectAnswer(normalizeAnswer('TSGCTF{flag}', 'trim'), {answerHashes: [problem.answerHashes[0].toUpperCase()]})).toBe(true);
	expect(await isCorrectAnswer('anything', {})).toBe(false);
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

test('matrix answers', () => {
	const matrix: ProblemSolvingMatrix = {
		boardRows: 2,
		boardColumns: 3,
		boards: Array.from({length: 8}, () => '000000'),
		symbols: [{value: '0', label: '白'}, {value: '1', label: '黒'}],
	};
	expect(countMatrixBoardCells(matrix)).toBe(6);
	expect(serializeMatrixAnswer(['0', '1', '0', '0', '1', '1'])).toBe('010011');
	expect(serializeMatrixAnswer(['0', null, '1'])).toBe('0?1');
	expect(parseMatrixBoard('010011', matrix)).toEqual(['0', '1', '0', '0', '1', '1']);
	expect(parseMatrixBoard('0?1', matrix)).toEqual(['0', null, '1', null, null, null]);
	expect(parseMatrixBoard('', matrix)).toEqual([null, null, null, null, null, null]);
	expect(validateMatrixAnswer(['0', '1', '0', '0', '1', '1'], matrix)).toBeNull();
	expect(validateMatrixAnswer(['0', '1', '0', '0', '1', null], matrix)).not.toBeNull();
	expect(validateMatrixAnswer(['0', '1'], matrix)).not.toBeNull();
	expect(validateMatrixAnswer(['0', '1', '0', '0', '1', '2'], matrix)).not.toBeNull();
});
