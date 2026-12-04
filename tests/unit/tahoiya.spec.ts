import {expect, test} from '@playwright/test';
import {buildChoices, calculateTahoiyaRawScore, gradeAnswers, normalizeMeaning, selectDecoys, shuffle} from '../../lib/tahoiya.js';
import type {DecoyCandidate} from '../../lib/tahoiya.js';

const candidate = (userId: string, meaning: string): DecoyCandidate => ({id: `${userId}_w1`, userId, meaning});

test.describe('selectDecoys', () => {
	test('prefers meanings shown fewer times', () => {
		const candidates = ['a', 'b', 'c', 'd'].map((userId) => candidate(userId, `meaning ${userId}`));
		const exposures = {a_w1: 3, b_w1: 0, c_w1: 1, d_w1: 2};
		const decoys = selectDecoys(candidates, {exposures, trueMeaning: 'true meaning', maxDecoys: 2});
		expect(decoys.map(({userId}) => userId)).toEqual(['b', 'c']);
	});

	test('skips empty meanings, duplicates and the true meaning', () => {
		const candidates = [
			candidate('a', '静岡県などで、イノシシなどを追うための番小屋。'),
			candidate('b', '  '),
			candidate('c', 'ある種の 魚'),
			candidate('d', 'ある種の魚。'),
			candidate('e', '別の意味'),
		];
		const decoys = selectDecoys(candidates, {exposures: {}, trueMeaning: '静岡県などで、イノシシなどを追うための番小屋', maxDecoys: 5});
		expect(decoys.map(({userId}) => userId).sort()).toEqual(expect.arrayContaining(['e']));
		expect(decoys).toHaveLength(2);
		expect(decoys.some(({userId}) => userId === 'a' || userId === 'b')).toBe(false);
	});

	test('balances the exposures over repeated selections', () => {
		const candidates = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((userId) => candidate(userId, `meaning ${userId}`));
		const exposures: Record<string, number> = {};
		for (let i = 0; i < 70; i++) {
			for (const decoy of selectDecoys(candidates, {exposures, trueMeaning: 'true', maxDecoys: 5})) {
				exposures[decoy.id] = (exposures[decoy.id] ?? 0) + 1;
			}
		}
		expect(Object.values(exposures)).toEqual(Array(7).fill(50));
	});
});

test('normalizeMeaning ignores width, spaces and punctuation', () => {
	expect(normalizeMeaning('ＡＢＣ 検索。')).toBe(normalizeMeaning('ABC検索'));
});

test('shuffle keeps all the items', () => {
	expect(shuffle([1, 2, 3, 4, 5]).sort()).toEqual([1, 2, 3, 4, 5]);
});

test('buildChoices includes the true meaning once', () => {
	const choices = buildChoices('true', [candidate('a', 'x'), candidate('b', 'y')]);
	expect(choices).toHaveLength(3);
	expect(choices.filter(({userId}) => userId === null)).toEqual([{text: 'true', userId: null}]);
});

test('gradeAnswers counts correct answers and picks', () => {
	const questions = [
		{choices: [{text: 'x', userId: 'a'}, {text: 'true', userId: null}]},
		{choices: [{text: 'true', userId: null}, {text: 'y', userId: 'b'}]},
		{choices: [{text: 'z', userId: 'a'}, {text: 'true', userId: null}]},
	];
	expect(gradeAnswers(questions, [1, 1, 0])).toEqual({correctCount: 1, pickedUserIds: ['b', 'a']});
	expect(calculateTahoiyaRawScore(1, 2)).toBe(30);
});
