import {compareScoreRecords} from './scores.js';
import type {Athlon, AthlonWeek, Game, GameParticipation, RankingEntry, Score} from '~/lib/schema.js';

interface TimestampLike {
	toMillis: () => number,
}

/**
 * Returns whether the game is published at the given time.
 * If `publishAt` is set, the game is published once that time has come.
 * Otherwise it falls back to the legacy `configuration.enabled` flag.
 */
export const isGamePublished = (game: Pick<Game, 'publishAt' | 'configuration'>, now: Date | number) => {
	if (game.publishAt) {
		const nowMillis = typeof now === 'number' ? now : now.getTime();
		return (game.publishAt as TimestampLike).toMillis() <= nowMillis;
	}
	return (game.configuration as {enabled?: boolean} | undefined)?.enabled === true;
};

/**
 * Returns the week definition the game belongs to, or null if it cannot be determined.
 */
export const getWeekOfGame = (athlon: Pick<Athlon, 'weeks'>, game: Pick<Game, 'week'>): AthlonWeek | null => {
	if (game.week === undefined || !athlon.weeks) {
		return null;
	}
	return athlon.weeks.find((week) => week.index === game.week) ?? null;
};

export type AdventWeekStatus = 'frozen' | 'running' | 'upcoming';

/**
 * Returns the state of the week at the given time. A week counts as frozen as soon as `freezeAt` has passed,
 * even before the `freezeAdventWeeks` function has set `frozen`, since later participations no longer count.
 */
export const getAdventWeekStatus = (week: AthlonWeek, now: number): AdventWeekStatus => {
	if (week.frozen === true || (week.freezeAt as TimestampLike).toMillis() <= now) {
		return 'frozen';
	}
	return (week.startAt as TimestampLike).toMillis() <= now ? 'running' : 'upcoming';
};

type ScoreRecord = Pick<Score, 'user' | 'rawScore' | 'tiebreakScore'>;

/**
 * Returns the live scores which were created or updated after the freeze, i.e. those that are not in the snapshot or differ from it.
 * The raw score of codegolf is relative to the shortest code, so other participants' submissions change it.
 * Only the tiebreak score (the time of the participant's latest shortest submission) tells whether their own record changed.
 */
export const getPostFreezeScores = <T extends ScoreRecord>(ruleId: string, liveScores: T[], frozenScores: ScoreRecord[]) => {
	const frozenByUser = new Map(frozenScores.map((score) => [score.user, score]));
	return liveScores.filter((score) => {
		const frozen = frozenByUser.get(score.user);
		return !frozen ||
			frozen.tiebreakScore !== score.tiebreakScore ||
			(ruleId !== 'codegolf' && frozen.rawScore !== score.rawScore);
	});
};

/**
 * Sorts scores from the best one: by the raw score (higher first, or lower first for games in which a lower raw score is better),
 * then by the tiebreak score in the order of the game.
 */
export const sortScoreRecords = <T extends ScoreRecord>(scores: T[], game: Pick<Game, 'tiebreakOrder' | 'scoreConfiguration'>) => (
	[...scores].sort((a, b) => compareScoreRecords(a, b, game))
);

/**
 * Returns the top entries of a weekly ranking and their point. Reference records and zero points are excluded.
 */
export const getWeekChampions = (ranking: RankingEntry[]) => {
	const entries = ranking.filter((entry) => !entry.referenceRecordId && entry.point > 0);
	const point = Math.max(0, ...entries.map((entry) => entry.point));
	return {tops: entries.filter((entry) => entry.point === point), point};
};

/**
 * Returns the time (ms since epoch) by which the participant must finish the game, or null if there is no limit.
 * Per-participant `duration` is applied from `startedAt`, and the game's `endAt` is also respected.
 */
export const getParticipationDeadline = (
	game: Pick<Game, 'duration' | 'endAt'>,
	participation: Pick<GameParticipation, 'startedAt'>,
): number | null => {
	const deadlines: number[] = [];
	if (typeof game.duration === 'number') {
		deadlines.push((participation.startedAt as TimestampLike).toMillis() + game.duration);
	}
	if (game.endAt) {
		deadlines.push((game.endAt as TimestampLike).toMillis());
	}
	return deadlines.length === 0 ? null : Math.min(...deadlines);
};

/**
 * Returns whether a submission made at the given time falls within the participant's run:
 * after the start, before the deadline, and not after the participant finished it.
 */
export const isSubmissionWithinParticipation = (
	game: Pick<Game, 'duration' | 'endAt'>,
	participation: Pick<GameParticipation, 'startedAt' | 'finishedAt'>,
	submittedAt: number,
) => {
	const deadline = getParticipationDeadline(game, participation);
	if (submittedAt < (participation.startedAt as TimestampLike).toMillis()) {
		return false;
	}
	if (deadline !== null && submittedAt >= deadline) {
		return false;
	}
	return !participation.finishedAt || submittedAt <= (participation.finishedAt as TimestampLike).toMillis();
};

/**
 * Returns the time (ms since epoch) from which the submitted codes of a game with per-participant runs are public:
 * the earliest of the game's `endAt`, the freeze of its week and the end of the athlon. Null if there is none.
 */
export const getSubmissionRevealTime = (
	game: Pick<Game, 'endAt' | 'week'>,
	athlon: Pick<Athlon, 'weeks' | 'endAt'>,
): number | null => {
	const times = [game.endAt, getWeekOfGame(athlon, game)?.freezeAt, athlon.endAt]
		.flatMap((time) => (time ? [(time as TimestampLike).toMillis()] : []));
	return times.length === 0 ? null : Math.min(...times);
};
