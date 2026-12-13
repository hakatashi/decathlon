import {clampTimeLimit, MAX_STAGE_SECONDS, message} from './engine.js';
import type {HandleResult, RelayMessage, ShogiView, StageEngine} from './engine.js';
import {Color, Piece, Shogi} from './shogi9.js';
import type {TsgbotGamesRelayShogiReply, TsgbotGamesRelayShogiStage} from '~/lib/schema.js';

// Ported from shogi/index.ts and shogi/util.js (9マス将棋). The AI's replies are precomputed from the original database.

const GRID_LIST: {kind?: string, color?: Color}[] = [
	{},
	...['OU', 'HI', 'RY', 'KA', 'UM', 'KI', 'GI', 'NG', 'KE', 'NK', 'KY', 'NY', 'FU', 'TO'].map((kind) => ({kind, color: Color.Black})),
	...['OU', 'HI', 'RY', 'KA', 'UM', 'KI', 'GI', 'NG', 'KE', 'NK', 'KY', 'NY', 'FU', 'TO'].map((kind) => ({kind, color: Color.White})),
];

const HAND_LIST = ['HI', 'KA', 'KI', 'GI', 'KE', 'KY', 'FU'];
const HAND_SIZES: [number, number][] = [[3, 2], [3, 2], [4, 4], [4, 4], [4, 4], [4, 4], [6, 7]];

const CHAR_TO_PIECE: Record<string, string> = {
	歩: 'FU',
	歩兵: 'FU',
	香: 'KY',
	香車: 'KY',
	桂: 'KE',
	桂馬: 'KE',
	銀: 'GI',
	銀将: 'GI',
	金: 'KI',
	金将: 'KI',
	飛: 'HI',
	飛車: 'HI',
	角: 'KA',
	角行: 'KA',
	王: 'OU',
	王将: 'OU',
	玉: 'OU',
	玉将: 'OU',
	と: 'TO',
	と金: 'TO',
	成香: 'NY',
	杏: 'NY',
	成桂: 'NK',
	圭: 'NK',
	成銀: 'NG',
	全: 'NG',
	龍: 'RY',
	龍王: 'RY',
	竜: 'RY',
	竜王: 'RY',
	馬: 'UM',
	龍馬: 'UM',
	竜馬: 'UM',
};

export const PIECE_TO_CHAR: Record<string, string> = {
	FU: '歩', KY: '香', KE: '桂', GI: '銀', KI: '金', HI: '飛', KA: '角', OU: '玉', TO: 'と', NY: '成香', NK: '成桂', NG: '成銀', RY: '龍', UM: '馬',
};

const bytesToBits = (bytes: number[]) => bytes.map((byte) => byte.toString(2).padStart(8, '0')).join('');

const hexToBytes = (hex: string) => Array.from({length: hex.length / 2}, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16));

/** `deserialize` of shogi/util.js; the board is the hex of 12 bytes */
export const deserializeShogi = (hex: string) => {
	const bytes = hexToBytes(hex);
	const gridsBits = bytesToBits(bytes.slice(0, 8));
	const handsBits = bytesToBits(bytes.slice(8, 12));
	const grids = (gridsBits.slice(-45).match(/.{1,5}/g) as string[]).reverse().map((bin) => GRID_LIST[Number.parseInt(bin, 2)]);

	const hands: {first: Record<string, number>, second: Record<string, number>} = {first: {}, second: {}};
	let offset = handsBits.length;
	for (const [index, [size, maxPieces]] of HAND_SIZES.entries()) {
		offset -= size;
		let second = Number.parseInt(handsBits.slice(offset, offset + size), 2);
		let first = 0;
		while (second >= maxPieces + 1 - first) {
			second -= maxPieces + 1 - first;
			first++;
		}
		hands.first[HAND_LIST[index]] = first;
		hands.second[HAND_LIST[index]] = second;
	}

	return new Shogi({
		preset: 'OTHER',
		data: {
			color: Color.Black,
			board: [
				[grids[2], grids[5], grids[8]],
				[grids[1], grids[4], grids[7]],
				[grids[0], grids[3], grids[6]],
			],
			hands: [hands.first, hands.second],
		},
	});
};

/** `serialize` of shogi/util.js */
export const serializeShogi = (board: Shogi) => {
	const gridNumbers: number[] = [];
	for (const y of [0, 1, 2]) {
		for (const x of [0, 1, 2]) {
			const grid = board.board[2 - x][y];
			gridNumbers.push(grid ? GRID_LIST.findIndex((g) => g.kind === grid.kind && g.color === grid.color) : 0);
		}
	}
	const gridBits = gridNumbers.reverse().map((n) => n.toString(2).padStart(5, '0')).join('').padStart(64, '0');

	const handBits: string[] = [];
	for (const [index, piece] of HAND_LIST.entries()) {
		const [size, maxPieces] = HAND_SIZES[index];
		const counts = board.hands.map((pieces) => pieces.filter(({kind}) => kind === piece).length);
		const number = ((maxPieces + 1) * 2 - counts[Color.Black] + 1) * counts[Color.Black] / 2 + counts[Color.White];
		handBits.push(number.toString(2).padStart(size, '0'));
	}
	const handBit = handBits.reverse().join('').padStart(32, '0');

	return (gridBits + handBit).replaceAll(/.{4}/g, (nibble) => Number.parseInt(nibble, 2).toString(16));
};

export const getShogiView = (board: Shogi): ShogiView => ({
	type: 'shogi',
	cells: [1, 2, 3].map((y) => [3, 2, 1].map((x) => {
		const piece = board.get(x, y);
		return piece ? {kind: piece.kind, color: piece.color === Color.Black ? 'black' : 'white'} : null;
	})),
	hands: {
		black: board.getHandsSummary(Color.Black),
		white: board.getHandsSummary(Color.White),
	},
});

const promotionText = (promotion: boolean | null) => {
	if (promotion === null) {
		return '';
	}
	return promotion ? '成' : '不成';
};

const positionText = (x: number, y: number) => `${'123'[x - 1]}${'一二三'[y - 1]}`;

export interface ShogiState {
	board: string,
	log: string[],
	previousPosition: {x: number, y: number} | null,
	isPrevious打ち歩: boolean,
}

const MOVE_REGEX = /^(?<position>[123１２３一二三][123１２３一二三]|同)(?<pieceChar>歩|歩兵|香|香車|桂|桂馬|銀|銀将|金|金将|飛|飛車|角|角行|王|王将|玉|玉将|と|と金|成香|杏|成桂|圭|成銀|全|龍|竜|龍王|竜王|馬|龍馬|竜馬)(?:(?<xFlag>[右左直]?)(?<yFlag>[寄引上]?)(?<promoteFlag>成|不成)?|(?<dropFlag>打)?)$/;

const perdon = (description = ''): RelayMessage[] => [
	message(':ha:'),
	...(description === '' ? [] : [message(`${description}:korosuzo:`)]),
];

const post = (text: string, board: string) => message(text, {attachment: getShogiView(deserializeShogi(board))});

const endMessages = (stage: TsgbotGamesRelayShogiStage, state: ShogiState, {winner, reason}: {winner: 'black' | 'white', reason?: string}) => {
	const player = winner === 'black' ? '先手<@me>' : '後手9マスしょうぎ名人';
	const messages = [message(`まで、${state.log.length}手で${player}の勝ちです。${reason ? `(${reason})` : ''}`)];
	if (state.log.length === stage.plies) {
		messages.push(message('最短勝利:tada:'));
	}
	return messages;
};

/** The AI's turn after the participant's move */
const aiTurn = (
	stage: TsgbotGamesRelayShogiStage,
	state: ShogiState,
	replies: Record<string, TsgbotGamesRelayShogiReply>,
): HandleResult<ShogiState> => {
	const key = serializeShogi(deserializeShogi(state.board).inverse());
	const reply = replies[key];
	if (reply === undefined) {
		return {state, outcome: 'failed', replies: [message('この局面は解析データにありません:thinking_face:')]};
	}
	if (reply.type === 'suicide') {
		return {state, outcome: 'failed', replies: endMessages(stage, state, {winner: 'white', reason: '王手放置'})};
	}
	if (reply.type === 'mated') {
		if (state.isPrevious打ち歩) {
			return {state, outcome: 'failed', replies: endMessages(stage, state, {winner: 'white', reason: '打ち歩詰め'})};
		}
		return {state, outcome: 'cleared', replies: endMessages(stage, state, {winner: 'black'})};
	}

	// Apply the AI's move on the inverted board, as the original does with the transitions
	const inversed = deserializeShogi(key);
	if (reply.type === 'move') {
		inversed.move(reply.from.x, reply.from.y, reply.to.x, reply.to.y, reply.promotion === true);
	} else {
		inversed.drop(reply.to.x, reply.to.y, reply.kind, Color.Black);
	}
	const board = serializeShogi(inversed.inverse());

	// `transitionToText` for the AI (後手)
	const x = 3 - reply.to.x;
	const y = 3 - reply.to.y;
	const isSame = state.previousPosition !== null && state.previousPosition.x === x + 1 && state.previousPosition.y === y + 1;
	const coords = isSame ? '同' : positionText(x + 1, y + 1);
	const text = reply.type === 'move'
		? `☖${coords}${PIECE_TO_CHAR[deserializeShogi(key).get(reply.from.x, reply.from.y)?.kind ?? '']}${promotionText(reply.promotion)}`
		: `☖${coords}${PIECE_TO_CHAR[reply.kind]}`;

	const newState: ShogiState = {
		board,
		log: [...state.log, text],
		previousPosition: {x: 4 - reply.to.x, y: 4 - reply.to.y},
		isPrevious打ち歩: false,
	};
	const messages = [post(text, board)];
	if (reply.mate) {
		return {state: newState, outcome: 'failed', replies: [...messages, ...endMessages(stage, newState, {winner: 'white'})]};
	}
	return {state: newState, replies: messages};
};

const shogi: StageEngine<TsgbotGamesRelayShogiStage, ShogiState> = {
	// The original bot has no time limit
	timeLimit: () => clampTimeLimit(MAX_STAGE_SECONDS),
	initialState: (stage) => ({board: stage.board, log: [], previousPosition: null, isPrevious打ち歩: false}),
	scheduled: (stage) => [{at: 0, message: post(`${stage.plies}手必勝`, stage.board)}],
	handle: ({stage, state, text, context}) => {
		if (text === 'もう一回') {
			const newState = shogi.initialState(stage);
			return {state: newState, replies: [post(`もう一回 (${stage.plies}手必勝)`, newState.board)]};
		}
		if (['負けました', '投げます', 'ありません', '投了'].includes(text)) {
			return {state, outcome: 'failed', replies: endMessages(stage, state, {winner: 'white'})};
		}
		if (text === '盤面') {
			return {state, replies: [post(state.log.length === 0 ? '初手' : `${state.log[state.log.length - 1]}まで`, state.board)]};
		}
		if (text === '正着手') {
			return {state, replies: perdon()};
		}

		const match = text.match(MOVE_REGEX);
		if (!match?.groups) {
			return {state, replies: []};
		}
		if (!context.shogiReplies) {
			return {state, replies: [message('読み込み中です。少し待ってからもう一度指してください:hourglass:')]};
		}
		const {position, pieceChar, xFlag, yFlag, promoteFlag, dropFlag} = match.groups;
		const piece = CHAR_TO_PIECE[pieceChar];

		if (position === '同' && state.previousPosition === null) {
			return {state, replies: perdon()};
		}
		if (position === '同' && dropFlag === '打') {
			return {state, replies: perdon('「同」と「打」は同時に指定できません。')};
		}

		const coordinate = (char: string) => ['1１一', '2２二', '3３三'].findIndex((chars) => chars.includes(char)) + 1;
		const x = position === '同' ? (state.previousPosition as {x: number}).x : coordinate(position.charAt(0));
		const y = position === '同' ? (state.previousPosition as {y: number}).y : coordinate(position.charAt(1));
		const newPosition = state.previousPosition?.x === x && state.previousPosition?.y === y ? '同' : positionText(x, y);

		const board = deserializeShogi(state.board);

		if (dropFlag !== '打') {
			const moves = board.getMovesTo(x, y, piece, Color.Black);
			const yFilteredMoves = moves.filter((move) => {
				const from = move.from as {x: number, y: number};
				if (yFlag === '引') {
					return from.y < move.to.y;
				}
				if (yFlag === '上') {
					return from.y > move.to.y;
				}
				if (yFlag === '寄') {
					return from.y === move.to.y;
				}
				return true;
			}).sort((a, b) => (b.from as {x: number}).x - (a.from as {x: number}).x);

			if (yFilteredMoves.length >= 1) {
				const filteredMoves = yFilteredMoves.filter((move, index) => {
					const from = move.from as {x: number, y: number};
					if (['HI', 'KA', 'RY', 'UM'].includes(piece)) {
						if (xFlag === '右') {
							return index === moves.length - 1;
						}
						if (xFlag === '左') {
							return index === 0;
						}
					}
					if (xFlag === '右') {
						return from.x < move.to.x;
					}
					if (xFlag === '左') {
						return from.x > move.to.x;
					}
					if (xFlag === '直') {
						return from.x === move.to.x;
					}
					return true;
				});

				if (filteredMoves.length > 1) {
					return {state, replies: perdon('`[右左直]?[寄引上]?` を指定してください。')};
				}
				if (filteredMoves.length === 1) {
					const move = filteredMoves[0];
					const from = move.from as {x: number, y: number};
					const isPromotable = (from.y === 1 || move.to.y === 1) && Piece.canPromote(piece);
					if (isPromotable && !promoteFlag) {
						return {state, replies: perdon('成・不成を指定してください。')};
					}
					board.move(from.x, from.y, move.to.x, move.to.y, isPromotable && promoteFlag === '成');
					const didPromote = board.get(move.to.x, move.to.y).kind !== piece;
					const logText = `☗${newPosition}${PIECE_TO_CHAR[piece]}${isPromotable ? promotionText(didPromote) : ''}`;
					const movedState: ShogiState = {
						board: serializeShogi(board),
						log: [...state.log, logText],
						previousPosition: {x, y},
						isPrevious打ち歩: false,
					};
					const result = aiTurn(stage, movedState, context.shogiReplies);
					return {...result, replies: [post(logText, movedState.board), ...result.replies]};
				}
			}
		}

		const drops = board.getDropsBy(Color.Black).filter(({to, kind}) => to.x === x && to.y === y && kind === piece);
		if (drops.length > 0) {
			board.drop(x, y, piece, Color.Black);
			const logText = `☗${newPosition}${PIECE_TO_CHAR[piece]}`;
			const droppedState: ShogiState = {
				board: serializeShogi(board),
				log: [...state.log, logText],
				previousPosition: {x, y},
				isPrevious打ち歩: piece === 'FU',
			};
			const result = aiTurn(stage, droppedState, context.shogiReplies);
			return {...result, replies: [post(logText, droppedState.board), ...result.replies]};
		}

		return {state, replies: perdon('条件を満たす駒がありません。')};
	},
	timeoutMessages: (stage, state) => [message('時間切れです:cry:'), ...endMessages(stage, state, {winner: 'white'})],
};

export default shogi;
