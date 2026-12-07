import {sum, sortBy, prop} from 'remeda';
import type {Game, Score, ScoreConfiguration} from '~/lib/schema.js';

class AssertionError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'AssertionError';
	}
}

// eslint-disable-next-line func-style
function assert(condition: boolean): asserts condition is true {
	if (!condition) {
		throw new AssertionError('Condition is not met');
	}
}

/** Whether a lower raw score is better in the score configuration (the ranking is in ascending order of the raw score) */
export const isLowerRawScoreBetter = (configuration: ScoreConfiguration) => configuration.type === 'log-score-and-rank';

/**
 * Compares two records for sorting from the best one: by the raw score in the order of the score configuration,
 * then by the tiebreak score in the order of the game.
 */
export const compareScoreRecords = (
	a: Pick<Score, 'rawScore' | 'tiebreakScore'>,
	b: Pick<Score, 'rawScore' | 'tiebreakScore'>,
	game: Pick<Game, 'tiebreakOrder' | 'scoreConfiguration'>,
) => (
	(isLowerRawScoreBetter(game.scoreConfiguration) ? a.rawScore - b.rawScore : b.rawScore - a.rawScore) ||
	(a.tiebreakScore - b.tiebreakScore) * (game.tiebreakOrder === 'asc' ? 1 : -1)
);

export const calculateScore = (
	rawScore: number,
	rank: number,
	maxPoint: number,
	configuration: ScoreConfiguration,
	highestRawScore?: number,
) => {
	if (configuration.type === 'max-ratio') {
		if (highestRawScore === undefined) {
			throw new Error('Argument error: highestRawScore must be provided for max-ratio configuration');
		}
		if (rawScore > highestRawScore) {
			throw new Error('rawScore cannot be larger than highestRawScore');
		}
		if (highestRawScore === 0) {
			return 0;
		}
		return rawScore / highestRawScore * maxPoint;
	}

	if (configuration.type === 'score') {
		return Math.min(maxPoint, rawScore * configuration.scoreWeight);
	}

	if (configuration.type === 'timestamp') {
		return rawScore * configuration.attenuationFactor ** rank;
	}

	if (configuration.type === 'log-score-and-rank') {
		const maxRankPoint = maxPoint * configuration.rankRatio;
		const maxScorePoint = maxPoint - maxRankPoint;

		// A raw score below the minimum (which should not happen) gets the full score point
		const ratio = Math.max(1, rawScore / configuration.minRawScore);
		const logarithm = Math.log(ratio) / Math.log(configuration.logarithmBase);
		const scorePoint = configuration.scoreWeight > 0
			? maxScorePoint * configuration.scoreWeight / (logarithm + configuration.scoreWeight)
			: 0;
		const rankPoint = maxRankPoint * configuration.rankWeight / (rank + configuration.rankWeight);

		return scorePoint + rankPoint;
	}

	assert(configuration.type === 'score-and-rank');

	if (rawScore === 0) {
		return 0;
	}

	const maxRankPoint = maxPoint * configuration.rankRatio;
	const maxScorePoint = maxPoint - maxRankPoint;

	const scorePoint = Math.min(maxScorePoint, rawScore * configuration.scoreWeight);
	const rankPoint = maxRankPoint * configuration.rankWeight / (rank + configuration.rankWeight);

	return scorePoint + rankPoint;
};

// Like calculateScore but for reference records: for max-ratio, realMaxRawScore is
// computed from real users only, so ref scores above that cap at maxPoint.
export const calculateReferenceScore = (
	rawScore: number,
	rank: number,
	maxPoint: number,
	configuration: ScoreConfiguration,
	realMaxRawScore: number,
) => {
	if (configuration.type === 'max-ratio') {
		if (realMaxRawScore === 0) {
			return rawScore > 0 ? maxPoint : 0;
		}
		return Math.min(maxPoint, rawScore / realMaxRawScore * maxPoint);
	}
	return calculateScore(rawScore, rank, maxPoint, configuration);
};

export interface RankedScore extends Score {
	rank: number,
	point: number,
	isAuthor: boolean,
}

export const calculateGameRanking = (game: Game, scores: Score[]) => {
	const sortedScores = sortBy(
		scores,
		[prop('rawScore'), isLowerRawScoreBetter(game.scoreConfiguration) ? 'asc' : 'desc'],
		[prop('tiebreakScore'), game.tiebreakOrder],
	);

	const maxRawScore = Math.max(...sortedScores.map(({rawScore}) => rawScore));

	let previousRawScore: number | null = null;
	let previousTiebreakScore: number | null = null;
	let previousRank = 0;
	const rankedScoresWithoutAdmin = sortedScores
		.filter((score) => !game.authors.includes(score.user))
		.map((score, index) => {
			let rank = index;
			if (score.rawScore === previousRawScore && score.tiebreakScore === previousTiebreakScore) {
				rank = previousRank;
			} else {
				previousRank = index;
			}

			previousRawScore = score.rawScore;
			previousTiebreakScore = score.tiebreakScore;

			const scoreValue = calculateScore(
				score.rawScore,
				rank,
				game.maxPoint,
				game.scoreConfiguration,
				maxRawScore,
			);

			return {
				...score,
				id: score.id,
				rank,
				point: scoreValue,
				isAuthor: false,
			} as RankedScore;
		});

	const adminBonus = sum(
		rankedScoresWithoutAdmin
			.slice(0, game.adminBonus.count)
			.map((score) => score.point),
	) / game.adminBonus.count;

	const rankedScores = [
		...rankedScoresWithoutAdmin,
		...game.authors.map((admin) => ({
			athlon: game.athlon,
			rawScore: 0,
			tiebreakScore: 0,
			user: admin,
			rank: 0,
			isAuthor: true,
			point: adminBonus,
		} as RankedScore)),
	];

	return rankedScores;
};
