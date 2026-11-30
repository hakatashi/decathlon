import {expect, test} from '@playwright/test';
import {calculateRanking, getGamesOfWeek} from '../../functions/src/ranking.js';
import type {GameEntry, ScoreEntry} from '../../functions/src/ranking.js';
import {deriveWeeklyRanking} from '../../src/lib/adventRanking.js';
import type {Game, RankingEntry, Score} from '../../src/lib/schema.js';

const makeGame = (id: string, week: number, weight?: number): GameEntry => ({
	id,
	data: {
		id,
		week,
		weight,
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

const games = [makeGame('g1', 1), makeGame('g2', 1, 2), makeGame('g3', 2)];
const gameData = games.map(({data}) => data);

test('derived weekly ranking matches the one calculated by the functions', () => {
	const scores = [
		makeScore('g1', 'alice', 100),
		makeScore('g1', 'bob', 50),
		makeScore('g2', 'bob', 100),
		makeScore('g1', 'carol', 100),
		makeScore('g3', 'dave', 100),
		makeScore('g3', 'alice', 20),
	];
	const overall = calculateRanking(games, scores) as unknown as RankingEntry[];
	const summarize = (entries: {userId: string, point: number, rank: number, games: unknown[]}[]) => entries
		.map(({userId, point, rank, games: entryGames}) => ({userId, point, rank, games: entryGames}))
		.sort((a, b) => a.userId.localeCompare(b.userId));

	for (const week of [1, 2]) {
		const expected = calculateRanking(getGamesOfWeek(games, week), scores);
		expect(summarize(deriveWeeklyRanking(overall, gameData, week))).toEqual(summarize(expected));
	}
});

test('reference records do not affect the ranks of participants', () => {
	const entry = (userId: string, point: number, referenceRecordId?: string): RankingEntry => ({
		userId,
		referenceRecordId,
		athlonId: 'a',
		point,
		rank: 0,
		games: [{gameId: 'g1', hasScore: true, isAuthor: false, point, rawScore: point, tiebreakScore: 0, rank: 0}],
	});

	const derived = deriveWeeklyRanking([entry('', 100, 'ref'), entry('alice', 80), entry('bob', 60)], gameData, 1);
	expect(derived.map(({userId, rank}) => [userId, rank])).toEqual([['', 0], ['alice', 0], ['bob', 1]]);
});
