import type {TsgbotGamesRelayMessage, TsgbotGamesRelayShogiReply, TsgbotGamesRelayStage} from '~/lib/schema.js';

/** The time limit of a stage is the original bot's, but at most this */
export const MAX_TIME_LIMIT_SECONDS = 300;

/** The time limit of a stage whose original bot has no explicit time limit */
export const DEFAULT_TIME_LIMIT_SECONDS = 180;

/** A failed, skipped or unreached stage counts as its time limit plus this */
export const FAILURE_PENALTY_SECONDS = 30;

export interface RicochetRobotsView {
	type: 'ricochet-robots',
	h: number,
	w: number,
	walls: {x: number, y: number, d: number}[],

	/** The robots before the moves */
	robots: {x: number, y: number}[],
	goal: {x: number, y: number, colour: number},
	moves: {c: number, d: number, from: {x: number, y: number}, to: {x: number, y: number}}[],
	cleared: boolean,
}

export interface ShogiView {
	type: 'shogi',

	/** cells[y][x] from the top-left (９一) in the participant's (先手) point of view; x = 0 is the 3筋 */
	cells: ({kind: string, color: 'black' | 'white'} | null)[][],
	hands: {black: Record<string, number>, white: Record<string, number>},
}

export type RelayAttachment = RicochetRobotsView | ShogiView;

export interface RelayMessage extends TsgbotGamesRelayMessage {
	attachment?: RelayAttachment,
}

export interface ScheduledMessage {

	/** Seconds from the stage start */
	at: number,
	message: RelayMessage,

	/** A later message with the same key replaces (edits) the earlier one */
	replaceKey?: string,
}

export interface RelayContext {

	/** The AI's replies of the current shogi stage, once loaded */
	shogiReplies?: Record<string, TsgbotGamesRelayShogiReply>,
}

export interface HandleResult<S> {
	state: S,
	replies: RelayMessage[],
	reactions?: string[],
	outcome?: 'cleared' | 'failed',
}

export interface HandleInput<T extends TsgbotGamesRelayStage, S> {
	stage: T,
	state: S,
	text: string,

	/** Milliseconds from the stage start */
	at: number,
	context: RelayContext,
}

export interface StageEngine<T extends TsgbotGamesRelayStage, S> {

	/** Seconds until the stage fails: min(the original timeout, MAX_TIME_LIMIT_SECONDS) */
	timeLimit: (stage: T) => number,
	scheduled: (stage: T) => ScheduledMessage[],
	initialState: (stage: T) => S,

	handle: (input: HandleInput<T, S>) => HandleResult<S>,
	timeoutMessages: (stage: T, state: S) => RelayMessage[],

	/** Penalty seconds added to the clear time */
	penaltySeconds?: (state: S) => number,
}

export const message = (text: string, extra: Partial<RelayMessage> = {}): RelayMessage => ({text, ...extra});

/** Clamps the original timeout to the maximum time limit */
export const clampTimeLimit = (timeout: number) => Math.min(timeout, MAX_TIME_LIMIT_SECONDS);
