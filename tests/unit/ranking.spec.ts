import {expect, test} from '@playwright/test';
import {calculateRanking, getFrozenWeeks, getGamesOfWeek, selectScores} from '../../functions/src/ranking.js';
import type {GameEntry, ScoreEntry} from '../../functions/src/ranking.js';
import type {Game, Score} from '../../src/lib/schema.js';

const makeGame = (id: string, week: number): GameEntry => ({
	id,
	data: {
		week,
		maxPoint: 100,
		authors: [],
		adminBonus: {type: 'topPlayer', count: 1},
		tiebreakOrder: 'asc',
		scoreConfiguration: {type: 'max-ratio'},
	} as unknown as Game,
});

const makeScore = (gameId: string, user: string, rawScore: number): ScoreEntry => ({
	gameId,
	data: {user, rawScore, tiebreakScore: 0} as unknown as Score,
});

const games = [makeGame('g1', 1), makeGame('g2', 2)];

test('frozen weeks come from athlon.weeks and extra weeks', () => {
	const weeks = [{index: 1, frozen: true}, {index: 2}, {index: 3, frozen: false}] as never;
	expect([...getFrozenWeeks({weeks})]).toEqual([1]);
	expect([...getFrozenWeeks({weeks}, [2])].sort()).toEqual([1, 2]);
	expect([...getFrozenWeeks({})]).toEqual([]);
});

test('selectScores keeps pre-freeze records and ignores post-freeze updates', () => {
	// alice scored 50 before the freeze and updated to 90 afterwards; bob joined after the freeze.
	const live = [makeScore('g1', 'alice', 90), makeScore('g1', 'bob', 80), makeScore('g2', 'alice', 10)];
	const frozen = [makeScore('g1', 'alice', 50), makeScore('g1', 'carol', 40), makeScore('g2', 'alice', 999)];

	const selected = selectScores(games, new Set([1]), live, frozen);
	const summary = selected.map(({gameId, data}) => `${gameId}:${data.user}:${data.rawScore}`).sort();
	expect(summary).toEqual(['g1:alice:50', 'g1:carol:40', 'g2:alice:10']);
});

test('selectScores uses live scores when nothing is frozen', () => {
	const live = [makeScore('g1', 'alice', 90)];
	expect(selectScores(games, new Set(), live, [makeScore('g1', 'alice', 1)])).toEqual(live);
});

test('weekly ranking only covers the games of the week', () => {
	const scores = [makeScore('g1', 'alice', 100), makeScore('g1', 'bob', 50), makeScore('g2', 'bob', 100), makeScore('g2', 'alice', 20)];

	const week1 = calculateRanking(getGamesOfWeek(games, 1), scores);
	expect(week1.map(({userId, point, rank}) => [userId, point, rank])).toEqual([['alice', 100, 0], ['bob', 50, 1]]);
	expect(week1[0].games.map(({gameId}) => gameId)).toEqual(['g1']);

	const overall = calculateRanking(games, scores);
	expect(overall.map(({userId, point}) => [userId, point])).toEqual([['alice', 120], ['bob', 150]].sort((a, b) => (b[1] as number) - (a[1] as number)));
});

test('ties share the same rank', () => {
	const ranking = calculateRanking([games[0]], [makeScore('g1', 'alice', 10), makeScore('g1', 'bob', 10), makeScore('g1', 'carol', 5)]);
	expect(ranking.map(({rank}) => rank)).toEqual([0, 0, 2]);
});
