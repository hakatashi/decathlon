import type {AtcoderVirtualConfiguration, AtcoderVirtualProblem} from '~/lib/schema.js';

const API_ENDPOINT = 'https://kenkoooo.com/atcoder/atcoder-api/v3/user/submissions';

/** Maximum number of submissions returned by a single AtCoder Problems API request */
const API_PAGE_SIZE = 500;

const MAX_PAGES = 20;

/** Results counted as wrong answers for the penalty under the AtCoder rules (CE, IE and pending submissions are not) */
const PENALTY_RESULTS = new Set(['WA', 'TLE', 'MLE', 'RE', 'OLE', 'QLE']);

/** Results of submissions still being judged (WJ, WR, or progress such as "3/10") */
const isPendingResult = (result: string) => result === 'WJ' || result === 'WR' || (/^\d+\/\d+$/).test(result);

/** A submission returned by the AtCoder Problems API (only the fields we use) */
export interface AtcoderSubmission {
	id: number,
	epoch_second: number,
	problem_id: string,
	contest_id: string,
	user_id: string,
	language: string,
	result: string,
}

export interface AtcoderProblemResult {

	/** Time of the first AC (UNIX seconds), or null if not accepted */
	acceptedAt: number | null,

	/** Number of wrong answers before the first AC (all of them if not accepted) */
	wrongCount: number,

	/** Number of submissions still being judged */
	pendingCount: number,
}

export interface AtcoderVirtualScore {

	/** Sum of the scores of the accepted problems */
	rawScore: number,

	/** Seconds elapsed until the last AC plus the wrong-answer penalties of the accepted problems. 0 if nothing is accepted */
	tiebreakScore: number,
	results: Map<string, AtcoderProblemResult>,
}

export const isValidAtcoderUserId = (userId: string) => (/^\w{3,16}$/).test(userId);

export const getAtcoderProblemUrl = (problem: Pick<AtcoderVirtualProblem, 'contestId' | 'problemId'>) => (
	`https://atcoder.jp/contests/${encodeURIComponent(problem.contestId)}/tasks/${encodeURIComponent(problem.problemId)}`
);

export const getAtcoderSubmissionUrl = (submission: Pick<AtcoderSubmission, 'contest_id' | 'id'>) => (
	`https://atcoder.jp/contests/${encodeURIComponent(submission.contest_id)}/submissions/${submission.id}`
);

export const getMaxRawScore = (config: Pick<AtcoderVirtualConfiguration, 'problems'>) => (
	config.problems.reduce((sum, problem) => sum + problem.score, 0)
);

/**
 * バーチャル参加の時間内 ([startSecond, endSecond)) に行われた、問題セットに含まれる問題への提出を時刻順に返す。
 */
export interface VirtualTimeRange {

	/** Start time (UNIX seconds) */
	startSecond: number,

	/** End time (UNIX seconds). Submissions exactly at this time are excluded */
	endSecond: number,
}

export const filterVirtualSubmissions = (
	config: Pick<AtcoderVirtualConfiguration, 'problems'>,
	submissions: AtcoderSubmission[],
	{startSecond, endSecond}: VirtualTimeRange,
) => {
	const problemIds = new Set(config.problems.map((problem) => problem.problemId));
	return submissions
		.filter((submission) => (
			problemIds.has(submission.problem_id) &&
			submission.epoch_second >= startSecond &&
			submission.epoch_second < endSecond
		))
		.sort((a, b) => a.epoch_second - b.epoch_second || a.id - b.id);
};

/**
 * AtCoder 形式で得点と最終正解時間を計算する。
 * 制限時間外の提出や問題セットに含まれない問題への提出は無視する。
 */
export const calculateAtcoderVirtualScore = (
	config: Pick<AtcoderVirtualConfiguration, 'problems' | 'wrongPenaltySeconds'>,
	submissions: AtcoderSubmission[],
	range: VirtualTimeRange,
): AtcoderVirtualScore => {
	const results = new Map<string, AtcoderProblemResult>(
		config.problems.map((problem) => [problem.problemId, {acceptedAt: null, wrongCount: 0, pendingCount: 0}]),
	);

	for (const submission of filterVirtualSubmissions(config, submissions, range)) {
		const result = results.get(submission.problem_id);
		if (!result || result.acceptedAt !== null) {
			continue;
		}
		if (submission.result === 'AC') {
			result.acceptedAt = submission.epoch_second;
		} else if (PENALTY_RESULTS.has(submission.result)) {
			result.wrongCount++;
		} else if (isPendingResult(submission.result)) {
			result.pendingCount++;
		}
	}

	const wrongPenaltySeconds = config.wrongPenaltySeconds ?? 0;
	let rawScore = 0;
	let lastAcceptedElapsed = 0;
	let penaltySeconds = 0;
	for (const problem of config.problems) {
		const result = results.get(problem.problemId);
		if (result?.acceptedAt === null || result?.acceptedAt === undefined) {
			continue;
		}
		rawScore += problem.score;
		lastAcceptedElapsed = Math.max(lastAcceptedElapsed, result.acceptedAt - range.startSecond);
		penaltySeconds += result.wrongCount * wrongPenaltySeconds;
	}

	return {
		rawScore,
		tiebreakScore: rawScore > 0 ? lastAcceptedElapsed + penaltySeconds : 0,
		results,
	};
};

const sleep = (ms: number) => new Promise((resolve) => {
	setTimeout(resolve, ms);
});

/**
 * AtCoder Problems API から、指定したユーザーの [fromSecond, toSecond) の提出を取得する。
 * API は 1 回に最大 500 件しか返さないため、必要に応じて 1 秒以上の間隔を空けて続きを取得する。
 */
export const fetchAtcoderSubmissions = async (atcoderUserId: string, fromSecond: number, toSecond: number) => {
	const submissions = new Map<number, AtcoderSubmission>();
	let cursor = fromSecond;

	for (let page = 0; page < MAX_PAGES; page++) {
		if (page > 0) {
			await sleep(1500);
		}

		const url = new URL(API_ENDPOINT);
		url.searchParams.set('user', atcoderUserId);
		url.searchParams.set('from_second', cursor.toString());
		const response = await fetch(url);
		if (!response.ok) {
			throw new Error(`AtCoder Problems API returned ${response.status}`);
		}
		const items = await response.json() as AtcoderSubmission[];
		if (!Array.isArray(items)) {
			throw new TypeError('Unexpected response from AtCoder Problems API');
		}
		for (const item of items) {
			submissions.set(item.id, item);
		}

		const lastSecond = Math.max(...items.map((item) => item.epoch_second));
		if (items.length < API_PAGE_SIZE || lastSecond >= toSecond) {
			break;
		}
		// Resume from the second of the last submission so that none in the same second is missed (duplicates are removed by id)
		cursor = lastSecond > cursor ? lastSecond : cursor + 1;
	}

	return [...submissions.values()].filter((submission) => submission.epoch_second < toSecond);
};
