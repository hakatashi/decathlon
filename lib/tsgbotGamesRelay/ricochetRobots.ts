import {clampTimeLimit, MAX_STAGE_SECONDS, message} from './engine.js';
import type {RicochetRobotsView, StageEngine} from './engine.js';
import type {TsgbotGamesRelayRicochetRobotsStage} from '~/lib/schema.js';

// Ported from ricochet-robots/board.ts and SinglePlayRicochetRobot.ts

type Board = TsgbotGamesRelayRicochetRobotsStage['board'];

export interface RicochetMove {
	c: number,
	d: number,
}

const COLOUR_NAMES = ['赤', '緑', '青', '黄', '黒'];
const DIRECTION_NAMES = ['下', '右', '上', '左'];
const DIRECTIONS = [{x: 0, y: 1}, {x: 1, y: 0}, {x: 0, y: -1}, {x: -1, y: 0}];

const COLOUR_INDICES: Record<string, number> = {赤: 0, 緑: 1, 青: 2, 黄: 3, r: 0, g: 1, b: 2, y: 3};
const DIRECTION_INDICES: Record<string, number> = {
	下: 0,
	右: 1,
	上: 2,
	左: 3,
	s: 0,
	d: 1,
	w: 2,
	a: 3,
	j: 0,
	l: 1,
	k: 2,
	h: 3,
};

export const isRicochetCommand = (text: string) => (/^(?:[赤青黄緑rgby][上下左右wasdhjkl]+)+(?:まで)?$/).test(text);

export const parseRicochetCommand = (text: string) => {
	const moves: RicochetMove[] = [];
	for (const match of text.matchAll(/(?<colour>[赤青黄緑rgby])(?<directions>[上下左右wasdhjkl]+)/g)) {
		for (const d of match.groups?.directions ?? '') {
			moves.push({c: COLOUR_INDICES[match.groups?.colour ?? ''], d: DIRECTION_INDICES[d]});
		}
	}
	return {moves, isMADE: text.endsWith('まで')};
};

export const formatRicochetMoves = (moves: RicochetMove[]) => moves.map(({c, d}) => COLOUR_NAMES[c] + DIRECTION_NAMES[d]).join(',');

/** Whether a wall blocks moving from (x, y) in the direction d */
const hasWall = (board: Board, {x, y}: {x: number, y: number}, d: number) => {
	if ((d === 0 && y === board.h - 1) || (d === 1 && x === board.w - 1) || (d === 2 && y === 0) || (d === 3 && x === 0)) {
		return true;
	}
	return board.walls.some((wall) => {
		if (wall.d === 0) {
			return (d === 0 && wall.x === x && wall.y === y + 1) || (d === 2 && wall.x === x && wall.y === y);
		}
		return (d === 1 && wall.y === y && wall.x === x + 1) || (d === 3 && wall.y === y && wall.x === x);
	});
};

export const simulateRicochet = (board: Board, moves: RicochetMove[]): RicochetRobotsView => {
	const robots = board.robots.map((robot) => ({...robot}));
	const logs: RicochetRobotsView['moves'] = [];
	for (const {c, d} of moves) {
		let p = robots[c];
		const from = p;
		for (;;) {
			const next = {x: p.x + DIRECTIONS[d].x, y: p.y + DIRECTIONS[d].y};
			if (hasWall(board, p, d) || robots.some((robot) => robot.x === next.x && robot.y === next.y)) {
				break;
			}
			p = next;
		}
		logs.push({c, d, from, to: p});
		robots[c] = p;
	}
	const goalRobot = robots[board.goal.colour];
	return {
		type: 'ricochet-robots',
		h: board.h,
		w: board.w,
		walls: board.walls,
		robots: board.robots,
		goal: board.goal,
		moves: logs,
		cleared: goalRobot.x === board.goal.x && goalRobot.y === board.goal.y,
	};
};

const ricochetRobots: StageEngine<TsgbotGamesRelayRicochetRobotsStage, null> = {
	// The original single-play mode has no time limit
	timeLimit: () => clampTimeLimit(MAX_STAGE_SECONDS),
	initialState: () => null,
	scheduled: (stage) => [
		{at: 0, message: message(`${stage.solution.length}手詰めです`)},
		{at: 0, message: message('このスレッドに回答してね！', {attachment: simulateRicochet(stage.board, [])})},
	],
	handle: ({stage, state, text, at}) => {
		if (!isRicochetCommand(text)) {
			return {state, replies: [], reactions: ['no_good']};
		}
		const command = parseRicochetCommand(text);
		const optimal = stage.solution.length;
		if (!command.isMADE && command.moves.length > optimal) {
			return {
				state,
				reactions: ['no_good'],
				replies: [message(`この問題は${optimal}手詰めだよ。その手は${command.moves.length}手かかってるよ:thinking_face:\nもし最短でなくてもよいなら、手順のあとに「まで」をつけてね。`)],
			};
		}
		const view = simulateRicochet(stage.board, command.moves);
		if (!view.cleared) {
			return {state, reactions: ['no_good'], replies: [message('解けてませんね:thinking_face:', {attachment: view})]};
		}
		const comment = `正解です!:tada:${command.moves.length === optimal ? 'さらに最短勝利です!:waiwai:' : ''}`;
		const botComment = command.moves.length > optimal
			? `実は${optimal}手でたどり着けるんです。\n${formatRicochetMoves(stage.solution)}`
			: `僕の見つけた手順です。\n${formatRicochetMoves(stage.solution)}`;
		return {
			state,
			outcome: 'cleared',
			replies: [
				message(comment),
				message('', {attachment: view}),
				message(botComment, {attachment: simulateRicochet(stage.board, stage.solution)}),
				message(`経過時間: ${Math.round(at) / 1000} 秒`),
			],
		};
	},
	timeoutMessages: (stage) => [
		message(`時間切れです:cry:\n僕の見つけた手順です。\n${formatRicochetMoves(stage.solution)}`, {attachment: simulateRicochet(stage.board, stage.solution)}),
	],
};

export default ricochetRobots;
