import {clampTimeLimit, MAX_STAGE_SECONDS, message} from './engine.js';
import type {StageEngine} from './engine.js';
import {formatFixed} from './text.js';
import type {TsgbotGamesRelayAhokusaStage} from '~/lib/schema.js';

// Ported from ahokusa/index.ts

const VOID = ':void:';
const PENALTY_SECONDS = 5;

type Board = string[][];

const DIRECTION_VECTORS: Record<string, [number, number]> = {
	上: [0, -1],
	w: [0, -1],
	k: [0, -1],
	下: [0, 1],
	s: [0, 1],
	j: [0, 1],
	左: [-1, 0],
	a: [-1, 0],
	h: [-1, 0],
	右: [1, 0],
	d: [1, 0],
	l: [1, 0],
};

const findPiece = (board: Board, piece: string): [number, number] => {
	for (const [y, row] of board.entries()) {
		const x = row.indexOf(piece);
		if (x !== -1) {
			return [x, y];
		}
	}
	throw new Error('the piece not found');
};

/** Moves the piece next to the gap into it; returns null for an impossible move */
export const moveAhokusaBoard = (board: Board, direction: string): Board | null => {
	const [x, y] = findPiece(board, VOID);
	const [dx, dy] = DIRECTION_VECTORS[direction];
	const nx = x - dx;
	const ny = y - dy;
	if (ny < 0 || ny >= board.length || nx < 0 || nx >= board[0].length) {
		return null;
	}
	const newBoard = board.map((row) => row.slice());
	newBoard[y][x] = newBoard[ny][nx];
	newBoard[ny][nx] = VOID;
	return newBoard;
};

export const isFinishedAhokusaBoard = (board: Board, completeBoard: Board) => (
	board.every((row, y) => row.every((cell, x) => cell === completeBoard[y][x] || cell === VOID))
);

export const getLackedPiece = (board: Board, completeBoard: Board) => {
	const pieces = board.flat();
	return completeBoard.flat().find((piece) => !pieces.includes(piece)) as string;
};

/** `isSolvableBoard` of the original: the permutation parity and the gap distance */
export const isSolvableAhokusaBoard = (board: Board, completeBoard: Board) => {
	const lackedPiece = getLackedPiece(board, completeBoard);
	const target = completeBoard.flat();
	const current = board.flat().map((piece) => (piece === VOID ? lackedPiece : piece));
	let inversions = 0;
	for (let i = 0; i < target.length; i++) {
		if (current[i] !== target[i]) {
			const j = current.indexOf(target[i]);
			[current[i], current[j]] = [current[j], current[i]];
			inversions++;
		}
	}
	const [x0, y0] = findPiece(completeBoard, lackedPiece);
	const [x1, y1] = findPiece(board, VOID);
	return ((inversions % 2) + (x0 - x1) + (y0 - y1)) % 2 === 0;
};

const boardString = (board: Board) => board.map((row) => row.join('')).join('\n');

const reverseDirection: Record<string, string> = {上: '下', 下: '上', 左: '右', 右: '左'};

/** Shortest numbers of moves to the goal and their first directions, by BFS from all the complete boards */
export const getAhokusaHandMap = (completeBoard: Board) => {
	const result = new Map<string, [number, string[]]>();
	const queue: Board[] = [];
	const width = completeBoard[0].length;
	const pieces = completeBoard.flat();
	for (const index of pieces.keys()) {
		const broken = pieces.slice();
		broken[index] = VOID;
		const board = Array.from({length: completeBoard.length}, (_, y) => broken.slice(y * width, (y + 1) * width));
		result.set(boardString(board), [0, []]);
		queue.push(board);
	}
	// The queue grows during the iteration
	for (const board of queue) {
		const [hand] = result.get(boardString(board)) as [number, string[]];
		for (const direction of ['上', '下', '左', '右']) {
			const newBoard = moveAhokusaBoard(board, direction);
			if (newBoard === null) {
				continue;
			}
			const key = boardString(newBoard);
			const entry = result.get(key);
			if (entry) {
				if (entry[0] === hand + 1) {
					entry[1].push(reverseDirection[direction]);
				}
			} else {
				result.set(key, [hand + 1, [reverseDirection[direction]]]);
				queue.push(newBoard);
			}
		}
	}
	return result;
};

/** Parses the rows of a board in the configuration, each of which is the concatenation of the emoji of its cells */
export const parseAhokusaBoard = (rows: string[]): Board => rows.map((row) => row.match(/:[^:\s]+:/g) ?? []);

const parsedBoardsCache = new WeakMap<TsgbotGamesRelayAhokusaStage, {completeBoard: Board, startBoard: Board}>();
const getBoards = (stage: TsgbotGamesRelayAhokusaStage) => {
	let boards = parsedBoardsCache.get(stage);
	if (!boards) {
		boards = {completeBoard: parseAhokusaBoard(stage.completeBoard), startBoard: parseAhokusaBoard(stage.startBoard)};
		parsedBoardsCache.set(stage, boards);
	}
	return boards;
};

const isAhokusaKind = (stage: TsgbotGamesRelayAhokusaStage) => getBoards(stage).completeBoard.flat().every((piece) => piece.startsWith(':ahokusa-'));

const handMapCache = new WeakMap<TsgbotGamesRelayAhokusaStage, Map<string, [number, string[]]>>();
const getHandMap = (stage: TsgbotGamesRelayAhokusaStage) => {
	let handMap = handMapCache.get(stage);
	if (!handMap) {
		handMap = getAhokusaHandMap(getBoards(stage).completeBoard);
		handMapCache.set(stage, handMap);
	}
	return handMap;
};

export interface AhokusaState {
	board: Board,
	hand: number,
	seen: number,
	penaltySeconds: number,
}

const ahokusa: StageEngine<TsgbotGamesRelayAhokusaStage, AhokusaState> = {
	// The original bot has no time limit
	timeLimit: () => clampTimeLimit(MAX_STAGE_SECONDS),
	initialState: (stage) => ({board: getBoards(stage).startBoard, hand: 0, seen: 0, penaltySeconds: 0}),
	scheduled: (stage) => [
		{at: 0, message: message(boardString(getBoards(stage).startBoard))},
		...(isAhokusaKind(stage) ? [{at: 0, message: message('ヒントコマンド: `@ahokusa ヒント`')}] : []),
	],
	penaltySeconds: (state) => state.penaltySeconds,
	handle: ({stage, state, text, at}) => {
		const elapsed = at / 1000 + state.penaltySeconds;

		if (text === '@ahokusa ヒント') {
			if (!isAhokusaKind(stage)) {
				return {state, replies: [message(':ha:')]};
			}
			const entry = getHandMap(stage).get(boardString(state.board));
			return {state, replies: [message(entry ? `残り最短${entry[0]}手: ${entry[1].join(' or ')}` : '残り最短∞手')]};
		}

		if (text === 'もう一度') {
			const newState = {...state, board: getBoards(stage).startBoard, hand: 0, seen: 0};
			return {state: newState, replies: [message(boardString(newState.board))]};
		}

		if (text === '不成立' || text === 'f') {
			if (isSolvableAhokusaBoard(getBoards(stage).startBoard, getBoards(stage).completeBoard)) {
				return {
					state: {...state, penaltySeconds: state.penaltySeconds + PENALTY_SECONDS},
					replies: [message(`:seyaroka: ペナルティ: +${PENALTY_SECONDS}秒`)],
				};
			}
			return {
				state,
				outcome: 'cleared',
				reactions: ['seyana'],
				replies: [message(`:tada: ${formatFixed(elapsed, 2)}秒${state.seen === 0 ? '、一発' : ''}`)],
			};
		}

		if ((/^(?:[上下左右wasdhjkl]\d*)+$/).test(text)) {
			let {board, hand} = state;
			const height = board.length;
			const width = board[0].length;
			for (const match of text.matchAll(/(?<direction>[上下左右wasdhjkl])(?<amount>\d*)/g)) {
				const amount = Number.parseInt(match.groups?.amount || '1');
				if (amount === 0 || (amount >= width && amount >= height)) {
					return {state, replies: [message(':ha:')]};
				}
				for (let i = 0; i < amount; i++) {
					const moved = moveAhokusaBoard(board, match.groups?.direction ?? '');
					if (moved === null) {
						return {state, replies: [message(':ha:')]};
					}
					board = moved;
					hand++;
				}
			}
			const newState = {...state, board, hand, seen: state.seen + 1};
			const replies = [message(boardString(board))];
			if (isFinishedAhokusaBoard(board, getBoards(stage).completeBoard)) {
				let minHandInfo = '';
				if (isAhokusaKind(stage)) {
					const minHand = getHandMap(stage).get(boardString(getBoards(stage).startBoard))?.[0];
					if (minHand !== undefined) {
						minHandInfo = `（${hand === minHand ? ':tada:最短' : `最短：${minHand}手`}）`;
					}
				}
				replies.push(message(`:tada: ${formatFixed(elapsed, 2)}秒、${hand}手${minHandInfo}${newState.seen === 1 ? '、一発' : ''}`));
				return {state: newState, replies, outcome: 'cleared'};
			}
			return {state: newState, replies};
		}

		return {state, replies: []};
	},
	timeoutMessages: (stage) => [
		message(`時間切れです:cry:\nこの盤面は${isSolvableAhokusaBoard(getBoards(stage).startBoard, getBoards(stage).completeBoard) ? '成立' : '不成立'}でした`),
	],
};

export default ahokusa;
