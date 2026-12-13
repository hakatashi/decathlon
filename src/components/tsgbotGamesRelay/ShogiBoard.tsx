import {For, Show} from 'solid-js';
import styles from './SlackChat.module.css';
import type {ShogiView} from '~/../lib/tsgbotGamesRelay';
import {PIECE_TO_CHAR} from '~/../lib/tsgbotGamesRelay/shogi';

// The board of 9マス将棋 drawn as SVG (the original composes piece images on a board image)

const CELL = 56;
const HAND_WIDTH = 64;
const MARGIN = 20;
const PROMOTED = new Set(['TO', 'NY', 'NK', 'NG', 'RY', 'UM']);
const HAND_ORDER = ['HI', 'KA', 'KI', 'GI', 'KE', 'KY', 'FU'];

const pieceLabel = (kind: string) => {
	if (kind === 'NY') {
		return '杏';
	}
	if (kind === 'NK') {
		return '圭';
	}
	if (kind === 'NG') {
		return '全';
	}
	return PIECE_TO_CHAR[kind] ?? kind;
};

const handText = (hands: Record<string, number>) => {
	const text = HAND_ORDER.filter((kind) => (hands[kind] ?? 0) > 0)
		.map((kind) => `${PIECE_TO_CHAR[kind]}${hands[kind] > 1 ? hands[kind] : ''}`)
		.join('');
	return text === '' ? 'なし' : text;
};

interface Props {
	view: ShogiView,
}

const ShogiBoard = (props: Props) => {
	const boardLeft = HAND_WIDTH;
	const boardTop = MARGIN;
	const width = HAND_WIDTH * 2 + CELL * 3;
	const height = CELL * 3 + MARGIN * 2;

	return (
		<svg class={styles.board} viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label="9マス将棋の盤面">
			<rect x={boardLeft} y={boardTop} width={CELL * 3} height={CELL * 3} fill="#EBC47A" stroke="#5A3D12" stroke-width={2}/>
			<For each={[1, 2]}>
				{(i) => (
					<>
						<line x1={boardLeft + CELL * i} y1={boardTop} x2={boardLeft + CELL * i} y2={boardTop + CELL * 3} stroke="#5A3D12"/>
						<line x1={boardLeft} y1={boardTop + CELL * i} x2={boardLeft + CELL * 3} y2={boardTop + CELL * i} stroke="#5A3D12"/>
					</>
				)}
			</For>
			<For each={['3', '2', '1']}>
				{(label, i) => <text x={boardLeft + CELL * i() + CELL / 2} y={boardTop - 5} font-size="12" text-anchor="middle">{label}</text>}
			</For>
			<For each={['一', '二', '三']}>
				{(label, i) => <text x={boardLeft + CELL * 3 + 9} y={boardTop + CELL * i() + CELL / 2 + 4} font-size="12" text-anchor="middle">{label}</text>}
			</For>
			<For each={props.view.cells}>
				{(row, y) => (
					<For each={row}>
						{(cell, x) => (
							<Show when={cell}>
								{(piece) => {
									const cx = boardLeft + CELL * x() + CELL / 2;
									const cy = boardTop + CELL * y() + CELL / 2;
									return (
										<text
											x={cx}
											y={cy}
											font-size={pieceLabel(piece().kind).length > 1 ? '18' : '30'}
											text-anchor="middle"
											dominant-baseline="central"
											fill={PROMOTED.has(piece().kind) ? '#C62828' : '#1A1A1A'}
											transform={piece().color === 'white' ? `rotate(180 ${cx} ${cy})` : undefined}
										>
											{pieceLabel(piece().kind)}
										</text>
									);
								}}
							</Show>
						)}
					</For>
				)}
			</For>
			<text x={HAND_WIDTH / 2} y={boardTop + 14} font-size="13" text-anchor="middle">☖持駒</text>
			<text
				x={HAND_WIDTH / 2}
				y={boardTop + 32}
				font-size="13"
				text-anchor="middle"
				style={{'writing-mode': 'vertical-rl'}}
			>
				{handText(props.view.hands.white)}
			</text>
			<text x={width - HAND_WIDTH / 2} y={boardTop + CELL * 3 - 60} font-size="13" text-anchor="middle">☗持駒</text>
			<text
				x={width - HAND_WIDTH / 2}
				y={boardTop + CELL * 3 - 42}
				font-size="13"
				text-anchor="middle"
				style={{'writing-mode': 'vertical-rl'}}
			>
				{handText(props.view.hands.black)}
			</text>
		</svg>
	);
};

export default ShogiBoard;
