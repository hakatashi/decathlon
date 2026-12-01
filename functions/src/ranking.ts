/* eslint-disable @typescript-eslint/no-non-null-assertion */

import {prop, sortBy, sum} from 'remeda';
import type {Athlon, Game, ReferenceRecord, Score} from '~/lib/schema.js';
import {RankedScore, calculateGameRanking, calculateReferenceScore} from './lib/scores.js';

// Pure ranking logic. Keep this file free of Firestore access so that it can be unit-tested.

export interface GameEntry {
	id: string,
	data: Game,
}

export interface ScoreEntry {
	gameId: string,
	data: Score,
}

const groupScores = (scores: ScoreEntry[]) => {
	const scoresMap = new Map<string, Score[]>();
	for (const {gameId, data} of scores) {
		if (!scoresMap.has(gameId)) {
			scoresMap.set(gameId, []);
		}
		scoresMap.get(gameId)!.push(data);
	}
	return scoresMap;
};

export const calculateRanking = (games: GameEntry[], scores: ScoreEntry[]) => {
	const usersSet = new Set<string>();
	const scoresMap = groupScores(scores);
	const gamesMap = new Map(games.map(({id, data}) => [id, data]));

	const gameScores: [string, RankedScore[]][] = [];

	for (const game of games) {
		const rankedScores = calculateGameRanking(game.data, scoresMap.get(game.id) ?? []);
		for (const rankedScore of rankedScores) {
			usersSet.add(rankedScore.user);
		}
		gameScores.push([game.id, rankedScores]);
	}

	interface UserScoreEntry {
		userId: string,
		point: number,
		games: {
			gameId: string,
			hasScore: boolean,
			isAuthor: boolean,
			point: number,
			rawScore: number,
			tiebreakScore: number,
			rank: number | null,
		}[],
	}

	const userScoreEntries = Array.from(usersSet).map((userId) => {
		const userGames = gameScores.map(([gameId, rankedScores]) => {
			const score = rankedScores.find((s) => s.user === userId);
			if (!score) {
				return {
					gameId,
					hasScore: false,
					isAuthor: false,
					point: 0,
					rawScore: 0,
					tiebreakScore: 0,
					rank: null,
				};
			}
			return {
				gameId,
				hasScore: true,
				isAuthor: score.isAuthor,
				point: score.point,
				rawScore: score.rawScore,
				tiebreakScore: score.tiebreakScore,
				rank: score.rank,
			};
		});

		const pointSum = sum(userGames.map(({gameId, point}) => point * (gamesMap.get(gameId)?.weight ?? 1)));

		return {
			userId,
			point: pointSum,
			games: userGames,
		} as UserScoreEntry;
	});

	interface SortedUserScoreEntry extends UserScoreEntry {
		rank: number,
	}

	let previousPoint: number | null = null;
	let previousRank = 0;
	return sortBy(userScoreEntries, prop('point')).reverse().map((userScoreEntry, index) => {
		let rank = index;
		if (userScoreEntry.point === previousPoint) {
			rank = previousRank;
		} else {
			previousRank = index;
		}

		previousPoint = userScoreEntry.point;

		return {
			...userScoreEntry,
			rank,
		} as SortedUserScoreEntry;
	});
};

export const calculateReferenceRecordRankings = (
	referenceRecords: {id: string, data: ReferenceRecord}[],
	games: GameEntry[],
	scores: ScoreEntry[],
	userRanking: ReturnType<typeof calculateRanking>,
) => {
	const scoresMap = groupScores(scores);
	const gamesMap = new Map(games.map(({id, data}) => [id, data]));

	const gameRealScores = new Map<string, RankedScore[]>();
	const gameRealMaxRawScore = new Map<string, number>();
	for (const game of games) {
		const ranked = calculateGameRanking(game.data, scoresMap.get(game.id) ?? []);
		const realScores = ranked.filter((s) => !s.isAuthor);
		gameRealScores.set(game.id, realScores);
		gameRealMaxRawScore.set(
			game.id,
			realScores.length > 0 ? Math.max(...realScores.map((s) => s.rawScore)) : 0,
		);
	}

	return referenceRecords.map(({id: recordId, data: record}) => {
		const recordGames = games.map(({id: gameId, data: game}) => {
			const refScore = record.scores[gameId];

			if (!refScore) {
				return {gameId, hasScore: false, isAuthor: false, point: 0, rawScore: 0, tiebreakScore: 0, rank: null};
			}

			const realScores = gameRealScores.get(gameId) ?? [];
			const realMaxRawScore = gameRealMaxRawScore.get(gameId) ?? 0;

			const rank = realScores.filter((s) => {
				if (s.rawScore > refScore.rawScore) {
					return true;
				}
				if (s.rawScore === refScore.rawScore) {
					return game.tiebreakOrder === 'asc'
						? s.tiebreakScore < refScore.tiebreakScore
						: s.tiebreakScore > refScore.tiebreakScore;
				}
				return false;
			}).length;

			const point = calculateReferenceScore(
				refScore.rawScore, rank, game.maxPoint, game.scoreConfiguration, realMaxRawScore,
			);

			return {gameId, hasScore: true, isAuthor: false, point, rawScore: refScore.rawScore, tiebreakScore: refScore.tiebreakScore, rank};
		});

		const pointSum = sum(recordGames.map(({gameId, point}) => point * (gamesMap.get(gameId)?.weight ?? 1)));
		const rank = userRanking.filter((u) => u.point > pointSum).length;

		return {userId: '', referenceRecordId: recordId, athlonId: record.athlonId, point: pointSum, rank, games: recordGames};
	});
};

/**
 * Returns the indices of the weeks whose scores must be read from `frozenScores`.
 * `extraFrozenWeeks` is for the freezing job, which recomputes rankings before it marks the week as frozen.
 */
export const getFrozenWeeks = (athlon: Pick<Athlon, 'weeks'>, extraFrozenWeeks: number[] = []) => {
	const frozen = new Set(extraFrozenWeeks);
	for (const week of athlon.weeks ?? []) {
		if (week.frozen === true) {
			frozen.add(week.index);
		}
	}
	return frozen;
};

/**
 * Picks the scores that count for ranking: `frozenScores` for the games of frozen weeks and the live `scores` for the others.
 * Live scores of frozen games (updated or created after the freeze) are ignored.
 */
export const selectScores = (
	games: GameEntry[],
	frozenWeeks: Set<number>,
	liveScores: ScoreEntry[],
	frozenScores: ScoreEntry[],
) => {
	const frozenGameIds = new Set(games.filter(({data}) => data.week !== undefined && frozenWeeks.has(data.week)).map(({id}) => id));
	return [
		...liveScores.filter(({gameId}) => !frozenGameIds.has(gameId)),
		...frozenScores.filter(({gameId}) => frozenGameIds.has(gameId)),
	];
};

/** Returns the games of the given week, or null for all games when `week` is undefined. */
export const getGamesOfWeek = (games: GameEntry[], week: number) => games.filter(({data}) => data.week === week);
