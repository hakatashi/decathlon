import ahokusa from './ahokusa.js';
import ateQuiz from './ateQuiz.js';
import {FAILURE_PENALTY_SECONDS} from './engine.js';
import type {RelayContext, RelayMessage, StageEngine} from './engine.js';
import hangman from './hangman.js';
import hayaoshi from './hayaoshi.js';
import hitAndBlow from './hitAndBlow.js';
import ricochetRobots from './ricochetRobots.js';
import shogi from './shogi.js';
import type {TsgbotGamesRelayStage, TsgbotGamesRelayStageStatus} from '~/lib/schema.js';

export {DEFAULT_TIME_LIMIT_SECONDS, FAILURE_PENALTY_SECONDS, MAX_TIME_LIMIT_SECONDS} from './engine.js';
export type {RelayAttachment, RelayContext, RelayMessage, RicochetRobotsView, ShogiView} from './engine.js';

export const DEFAULT_INTERLUDE_SECONDS = 3;

const engines: {[K in TsgbotGamesRelayStage['type']]: StageEngine<Extract<TsgbotGamesRelayStage, {type: K}>, unknown>} = {
	'ate-quiz': ateQuiz as StageEngine<Extract<TsgbotGamesRelayStage, {type: 'ate-quiz'}>, unknown>,
	hangman: hangman as StageEngine<Extract<TsgbotGamesRelayStage, {type: 'hangman'}>, unknown>,
	'hit-and-blow': hitAndBlow as StageEngine<Extract<TsgbotGamesRelayStage, {type: 'hit-and-blow'}>, unknown>,
	hayaoshi: hayaoshi as StageEngine<Extract<TsgbotGamesRelayStage, {type: 'hayaoshi'}>, unknown>,
	'ricochet-robots': ricochetRobots as StageEngine<Extract<TsgbotGamesRelayStage, {type: 'ricochet-robots'}>, unknown>,
	shogi: shogi as StageEngine<Extract<TsgbotGamesRelayStage, {type: 'shogi'}>, unknown>,
	ahokusa: ahokusa as StageEngine<Extract<TsgbotGamesRelayStage, {type: 'ahokusa'}>, unknown>,
};

export const getEngine = (stage: TsgbotGamesRelayStage) => engines[stage.type] as StageEngine<TsgbotGamesRelayStage, unknown>;

/** Seconds until the stage fails */
export const getStageTimeLimit = (stage: TsgbotGamesRelayStage) => getEngine(stage).timeLimit(stage);

export interface ChatEntry {
	key: string,
	kind: 'bot' | 'user' | 'system',

	/** Milliseconds from the stage start */
	at: number,
	message: RelayMessage,
	reactions: string[],
}

export interface StageReplay {
	entries: ChatEntry[],
	state: unknown,

	/** The outcome decided by the messages or the timeout */
	outcome: {status: 'cleared' | 'failed', at: number} | null,
	penaltySeconds: number,
}

/**
 * Replays a stage from the participant's messages until `until` (milliseconds from the stage start).
 * The engines are pure, so the replay always gives the same chat. A stage times out at its time limit.
 */
export const replayStage = (
	stage: TsgbotGamesRelayStage,
	{log, until, context = {}}: {log: {text: string, at: number}[], until: number, context?: RelayContext},
): StageReplay => {
	const engine = getEngine(stage);
	const limit = engine.timeLimit(stage) * 1000;
	let state = engine.initialState(stage);
	let outcome: StageReplay['outcome'] = null;

	// Entries are sorted by [time, group, log index, index]: at the same time, scheduled messages come first,
	// then each message of the participant followed by its replies, and the timeout messages last
	const sortable: {entry: ChatEntry, order: [number, number, number, number]}[] = [
		{entry: {key: 'trigger', kind: 'user', at: 0, message: {text: stage.triggerText}, reactions: []}, order: [0, -1, 0, 0]},
	];

	for (const [index, {text, at}] of log.entries()) {
		if (outcome !== null || at > until || at >= limit) {
			break;
		}
		const result = engine.handle({stage, state, text, at, context});
		state = result.state;
		sortable.push({entry: {key: `user-${index}`, kind: 'user', at, message: {text}, reactions: result.reactions ?? []}, order: [at, 1, index, 0]});
		for (const [replyIndex, reply] of result.replies.entries()) {
			sortable.push({entry: {key: `reply-${index}-${replyIndex}`, kind: 'bot', at, message: reply, reactions: []}, order: [at, 1, index, replyIndex + 1]});
		}
		if (result.outcome) {
			outcome = {status: result.outcome, at};
		}
	}

	if (outcome === null && until >= limit) {
		outcome = {status: 'failed', at: limit};
		for (const [index, timeoutMessage] of engine.timeoutMessages(stage, state).entries()) {
			sortable.push({entry: {key: `timeout-${index}`, kind: 'bot', at: limit, message: timeoutMessage, reactions: []}, order: [limit, 2, 0, index]});
		}
	}

	const end = outcome === null ? until : outcome.at;
	const replaced = new Map<string, ChatEntry>();
	for (const [index, scheduled] of engine.scheduled(stage).entries()) {
		const at = scheduled.at * 1000;
		// The messages at 0 (the problem) are always shown; the others only before the end
		if (at > 0 && at >= end) {
			continue;
		}
		if (scheduled.replaceKey !== undefined) {
			const previous = replaced.get(scheduled.replaceKey);
			if (previous) {
				previous.message = scheduled.message;
				continue;
			}
		}
		const entry: ChatEntry = {key: `scheduled-${index}`, kind: 'bot', at, message: scheduled.message, reactions: []};
		if (scheduled.replaceKey !== undefined) {
			replaced.set(scheduled.replaceKey, entry);
		}
		sortable.push({entry, order: [at, 0, 0, index]});
	}

	const compare = (a: [number, number, number, number], b: [number, number, number, number]) => (
		(a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]) || (a[3] - b[3])
	);

	return {
		entries: sortable.sort((a, b) => compare(a.order, b.order)).map(({entry}) => entry),
		state,
		outcome,
		penaltySeconds: engine.penaltySeconds?.(state) ?? 0,
	};
};

export interface StageResultLike {
	status: TsgbotGamesRelayStageStatus,
	startedAt: {toMillis: () => number},

	/** Null in the local snapshot until the server timestamp is written */
	endedAt: {toMillis: () => number} | null,
	penaltySeconds: number,
}

/** Seconds counted for a failed, skipped or unreached stage: its time limit plus FAILURE_PENALTY_SECONDS */
export const getFailedStageSeconds = (stage: TsgbotGamesRelayStage) => getStageTimeLimit(stage) + FAILURE_PENALTY_SECONDS;

/**
 * Seconds counted for an ended stage: the clear time with penalties (at most the seconds of a failure), or the seconds of a failure.
 * A stage whose end time is still pending counts as a failure.
 */
export const getStageSeconds = (stage: TsgbotGamesRelayStage, result: StageResultLike) => {
	const failedSeconds = getFailedStageSeconds(stage);
	if (result.status !== 'cleared' || !result.endedAt) {
		return failedSeconds;
	}
	const seconds = (result.endedAt.toMillis() - result.startedAt.toMillis()) / 1000 + result.penaltySeconds;
	return Math.min(failedSeconds, Math.max(0, seconds));
};

/**
 * The total seconds of the relay, counting the stages not yet ended as failures.
 * It only decreases while the relay goes on, so it can be written as the score at any time.
 */
export const computeRelayTotals = (stages: TsgbotGamesRelayStage[], results: Record<string, StageResultLike>) => {
	let totalSeconds = 0;
	let clearedCount = 0;
	let endedCount = 0;
	for (const [i, stage] of stages.entries()) {
		const result = results[String(i)];
		if (result) {
			endedCount++;
			if (result.status === 'cleared') {
				clearedCount++;
			}
			totalSeconds += getStageSeconds(stage, result);
		} else {
			totalSeconds += getFailedStageSeconds(stage);
		}
	}
	return {totalSeconds: Math.round(totalSeconds * 1000) / 1000, clearedCount, endedCount};
};

/** The duration (milliseconds) of the whole run for `Game.duration`: the sum of the time limits plus margins */
export const getRecommendedDuration = (stages: TsgbotGamesRelayStage[], interludeSeconds = DEFAULT_INTERLUDE_SECONDS) => (
	(stages.reduce((sum, stage) => sum + getStageTimeLimit(stage), 0) + stages.length * (interludeSeconds + 10) + 120) * 1000
);
