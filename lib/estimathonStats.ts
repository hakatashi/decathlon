import {calculateEstimathonScore, getIntervalScore, isInInterval} from './estimathon.js';
import type {EstimathonProblemResult, Interval} from './estimathon.js';
import type {EstimathonConfiguration} from '~/lib/schema.js';

export interface EstimathonParticipantInput {
	userId: string,
	answers: Record<string, Interval | undefined>,
	submissionCount: number,

	/** Seconds from the participant's start to the last submission. Null if unknown. */
	elapsedSeconds: number | null,
}

export interface EstimathonStanding {
	userId: string,
	rank: number,
	rawScore: number,
	correctSum: number,
	correctCount: number,
	missedCount: number,
	submissionCount: number,
	elapsedSeconds: number | null,
	results: EstimathonProblemResult[],
}

/**
 * Ranks the participants of estimathon: a lower raw score is better, and ties are broken by the earlier last submission.
 * Participants with the same raw score and time share a rank.
 */
export const buildEstimathonStandings = (
	configuration: Pick<EstimathonConfiguration, 'problems' | 'baseScore'>,
	participants: EstimathonParticipantInput[],
): EstimathonStanding[] => {
	const standings = participants.map((participant) => {
		const score = calculateEstimathonScore(configuration, participant.answers);
		return {
			userId: participant.userId,
			rank: 0,
			rawScore: score.rawScore,
			correctSum: score.correctSum,
			correctCount: score.results.filter((result) => result.isCorrect).length,
			missedCount: score.missedCount,
			submissionCount: participant.submissionCount,
			elapsedSeconds: participant.elapsedSeconds,
			results: score.results,
		};
	});
	const elapsed = (standing: EstimathonStanding) => standing.elapsedSeconds ?? Infinity;
	standings.sort((a, b) => (a.rawScore - b.rawScore) || (elapsed(a) - elapsed(b)) || a.userId.localeCompare(b.userId));
	standings.forEach((standing, index) => {
		const previous = standings[index - 1];
		standing.rank = previous && previous.rawScore === standing.rawScore && elapsed(previous) === elapsed(standing)
			? previous.rank
			: index + 1;
	});
	return standings;
};

export interface EstimathonProblemEntry {
	userId: string,
	interval: Interval,
	isCorrect: boolean,
	intervalScore: number,
}

export interface EstimathonProblemStats {
	problemId: string,

	/** The submitted intervals: correct ones first, from the narrowest, then wrong ones from the nearest to the answer */
	entries: EstimathonProblemEntry[],
	correctCount: number,

	/** The correct entries with the smallest interval score */
	bestEntries: EstimathonProblemEntry[],

	/** Median of the interval scores of the correct entries; null if there is none */
	medianCorrectScore: number | null,
}

/** How far an interval misses the value, in orders of magnitude (0 if it contains the value) */
export const getLogDistance = (value: number, {min, max}: Interval) => {
	if (value < min) {
		return Math.log10(min / value);
	}
	if (value > max) {
		return Math.log10(value / max);
	}
	return 0;
};

const median = (values: number[]) => {
	if (values.length === 0) {
		return null;
	}
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Collects the intervals of all the participants for each problem */
export const buildEstimathonProblemStats = (
	configuration: Pick<EstimathonConfiguration, 'problems'>,
	participants: Pick<EstimathonParticipantInput, 'userId' | 'answers'>[],
): EstimathonProblemStats[] => configuration.problems.map((problem) => {
	const entries: EstimathonProblemEntry[] = participants.flatMap(({userId, answers}) => {
		const interval = answers[problem.id];
		if (!interval || !(interval.min >= 1 && interval.max >= interval.min)) {
			return [];
		}
		return [{
			userId,
			interval: {min: interval.min, max: interval.max},
			isCorrect: isInInterval(problem.answer, interval),
			intervalScore: getIntervalScore(interval),
		}];
	});
	entries.sort((a, b) => {
		if (a.isCorrect !== b.isCorrect) {
			return a.isCorrect ? -1 : 1;
		}
		if (a.isCorrect) {
			return (a.intervalScore - b.intervalScore) || a.userId.localeCompare(b.userId);
		}
		return (getLogDistance(problem.answer, a.interval) - getLogDistance(problem.answer, b.interval)) || a.userId.localeCompare(b.userId);
	});
	const correctEntries = entries.filter((entry) => entry.isCorrect);
	const bestScore = correctEntries[0]?.intervalScore;
	return {
		problemId: problem.id,
		entries,
		correctCount: correctEntries.length,
		bestEntries: correctEntries.filter((entry) => entry.intervalScore === bestScore),
		medianCorrectScore: median(correctEntries.map((entry) => entry.intervalScore)),
	};
});

/**
 * The range of the axis of a problem chart in powers of ten: whole decades which cover the answer and all the intervals.
 * At least one decade wide.
 */
export const getChartExponentRange = (answer: number, intervals: Interval[]) => {
	const values = [answer, ...intervals.flatMap(({min, max}) => [min, max])].filter((value) => value > 0 && Number.isFinite(value));
	// The epsilon keeps exact powers of ten (e.g. 1000) from widening the range by floating point errors
	const low = Math.floor(Math.log10(Math.min(...values)) + 1e-9);
	const high = Math.ceil(Math.log10(Math.max(...values)) - 1e-9);
	return {low, high: Math.max(high, low + 1)};
};
