import {expect, test} from '@playwright/test';
import {getAdventWeekStatus, getPostFreezeScores, getSubmissionRevealTime, getWeekChampions, isSubmissionWithinParticipation} from '../../lib/advent.js';
import type {Athlon, AthlonWeek, Game, GameParticipation, RankingEntry} from '../../src/lib/schema.js';

const at = (millis: number) => ({toMillis: () => millis});

const game = {duration: 1000, endAt: null} as unknown as Game;
const makeParticipation = (finishedAt: number | null) => (
	{startedAt: at(5000), finishedAt: finishedAt === null ? null : at(finishedAt)} as unknown as GameParticipation
);

test('submissions are accepted only during the run', () => {
	const playing = makeParticipation(null);
	expect(isSubmissionWithinParticipation(game, playing, 4999)).toBe(false);
	expect(isSubmissionWithinParticipation(game, playing, 5999)).toBe(true);
	expect(isSubmissionWithinParticipation(game, playing, 6000)).toBe(false);
	expect(isSubmissionWithinParticipation(game, makeParticipation(5500), 5500)).toBe(true);
	expect(isSubmissionWithinParticipation(game, makeParticipation(5500), 5501)).toBe(false);
	expect(isSubmissionWithinParticipation({...game, endAt: at(5200)} as unknown as Game, playing, 5200)).toBe(false);
});

test('codes are revealed at the earliest of the end of the game, the week and the athlon', () => {
	const athlon = {endAt: at(300), weeks: [{index: 1, freezeAt: at(200)}]} as unknown as Athlon;
	expect(getSubmissionRevealTime({week: 1, endAt: null}, athlon)).toBe(200);
	expect(getSubmissionRevealTime({week: 2, endAt: null}, athlon)).toBe(300);
	expect(getSubmissionRevealTime({week: 1, endAt: at(100)} as unknown as Game, athlon)).toBe(100);
});

test('a week counts as frozen from freezeAt even before it is marked as frozen', () => {
	const week = {index: 1, startAt: at(100), freezeAt: at(200)} as unknown as AthlonWeek;
	expect(getAdventWeekStatus(week, 99)).toBe('upcoming');
	expect(getAdventWeekStatus(week, 100)).toBe('running');
	expect(getAdventWeekStatus(week, 200)).toBe('frozen');
	expect(getAdventWeekStatus({...week, frozen: true}, 150)).toBe('frozen');
});

test('week champions are the tied top users, excluding reference records and zero points', () => {
	const entry = (userId: string, point: number, referenceRecordId?: string) => ({userId, point, referenceRecordId}) as unknown as RankingEntry;
	const champions = getWeekChampions([entry('ref', 500, 'r'), entry('a', 300), entry('b', 300), entry('c', 100)]);
	expect(champions.point).toBe(300);
	expect(champions.tops.map((top) => top.userId)).toEqual(['a', 'b']);
	expect(getWeekChampions([entry('a', 0)]).tops).toEqual([]);
});

test('scores created or updated after the freeze are told apart from the frozen ones', () => {
	const frozen = [{user: 'a', rawScore: 10, tiebreakScore: 1}, {user: 'b', rawScore: 20, tiebreakScore: 2}];
	const live = [{user: 'a', rawScore: 8, tiebreakScore: 1}, {user: 'b', rawScore: 20, tiebreakScore: 5}, {user: 'c', rawScore: 1, tiebreakScore: 3}];
	expect(getPostFreezeScores('diff', live, frozen).map(({user}) => user)).toEqual(['a', 'b', 'c']);
	// The raw score of codegolf changes with others' submissions
	expect(getPostFreezeScores('codegolf', live, frozen).map(({user}) => user)).toEqual(['b', 'c']);
});
