import type {Game, RankingEntry} from '~/lib/schema.js';

/**
 * Derives the ranking of a week from the overall ranking, in the same way as `updateAthlonRankings` in the functions.
 * Used while `athlons/{athlonId}/weeklyRankings/{week}/rankings` has not been written for the week,
 * which happens if no score of the week has changed since the weekly aggregation was introduced.
 */
export const deriveWeeklyRanking = (
	overall: RankingEntry[],
	games: Game[],
	week: number,
): RankingEntry[] => {
	const weights = new Map<string, number>(games.filter((game) => game.week === week).map((game) => [game.id, game.weight ?? 1]));

	const entries = overall.flatMap((entry) => {
		const weekGames = entry.games.filter((game) => weights.has(game.gameId));
		if (!weekGames.some((game) => game.hasScore)) {
			return [];
		}
		const point = weekGames.reduce((sum, game) => sum + game.point * (weights.get(game.gameId) ?? 1), 0);
		return [{...entry, week, point, games: weekGames}];
	});

	const realPoints = entries.filter((entry) => !entry.referenceRecordId).map((entry) => entry.point);

	return entries
		.map((entry) => ({...entry, rank: realPoints.filter((point) => point > entry.point).length}))
		.sort((a, b) => a.rank - b.rank);
};
