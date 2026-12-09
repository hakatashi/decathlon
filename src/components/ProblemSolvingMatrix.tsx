import {Button, Typography} from '@suid/material';
import {createSignal, For, onCleanup, onMount, Show} from 'solid-js';
import styles from './ProblemSolvingMatrix.module.css';
import {MATRIX_SIZE, parseMatrixBoard} from '~/../lib/problemSolving';
import type {ProblemSolvingMatrix as Matrix, ProblemSolvingMatrixSymbol} from '~/lib/schema';

const symbolOf = (matrix: Matrix, value: string | null) => matrix.symbols.find((symbol) => symbol.value === value);

const SymbolContent = (props: {symbol: ProblemSolvingMatrixSymbol | undefined, value: string | null}) => (
	<Show when={props.symbol} fallback={<span class={styles.unfilled}>{props.value ?? '?'}</span>}>
		{(symbol) => (
			<Show when={symbol().image} fallback={symbol().color ? null : symbol().label}>
				{(image) => <img class={styles.cellImage} src={image()} alt={symbol().label}/>}
			</Show>
		)}
	</Show>
);

interface MatrixBoardProps {
	matrix: Matrix,

	/** Values of the cells in row-major order (null for an unfilled cell), or null for a hidden board */
	cells: (string | null)[] | null,
	size: 'small' | 'normal' | 'large',
	class?: string,
	label?: string,

	/** Called when a cell is painted (by a click or by dragging over it). The cells are buttons only if this is given */
	onPaint?: (index: number) => void,
}

/** A board (a grid of cells) of a matrix reasoning problem */
export const MatrixBoard = (props: MatrixBoardProps) => {
	const [painting, setPainting] = createSignal(false);
	const stopPainting = () => setPainting(false);
	onMount(() => {
		window.addEventListener('pointerup', stopPainting);
		window.addEventListener('pointercancel', stopPainting);
	});
	onCleanup(() => {
		if (typeof window !== 'undefined') {
			window.removeEventListener('pointerup', stopPainting);
			window.removeEventListener('pointercancel', stopPainting);
		}
	});

	// Cell under the pointer. elementFromPoint is used since a touch pointer is captured by the element where it started
	const cellIndexAt = (event: PointerEvent, board: HTMLElement) => {
		const element = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-cell-index]');
		if (!element || !board.contains(element)) {
			return null;
		}
		return Number(element.dataset.cellIndex);
	};

	const handlePointerDown = (event: PointerEvent & {currentTarget: HTMLDivElement}) => {
		const index = cellIndexAt(event, event.currentTarget);
		if (index === null || !props.onPaint) {
			return;
		}
		event.preventDefault();
		setPainting(true);
		props.onPaint(index);
	};

	const handlePointerMove = (event: PointerEvent & {currentTarget: HTMLDivElement}) => {
		if (!painting()) {
			return;
		}
		const index = cellIndexAt(event, event.currentTarget);
		if (index !== null) {
			props.onPaint?.(index);
		}
	};

	const cellCount = () => props.matrix.boardRows * props.matrix.boardColumns;
	const cellValue = (index: number) => props.cells?.[index] ?? null;

	return (
		<div
			class={`${styles.board} ${styles[props.size]} ${props.cells === null ? styles.hidden : ''} ${props.class ?? ''}`}
			style={{'--columns': props.matrix.boardColumns.toString()}}
			role={props.onPaint ? 'group' : 'img'}
			aria-label={props.label}
			onPointerDown={handlePointerDown}
			onPointerMove={handlePointerMove}
		>
			<For each={Array.from({length: cellCount()}, (_, index) => index)}>
				{(index) => (
					<Show
						when={props.onPaint}
						fallback={
							<div class={styles.cell} style={{background: symbolOf(props.matrix, cellValue(index))?.color}}>
								<Show when={props.cells !== null}>
									<SymbolContent symbol={symbolOf(props.matrix, cellValue(index))} value={cellValue(index)}/>
								</Show>
							</div>
						}
					>
						{(onPaint) => (
							<button
								type="button"
								class={styles.cell}
								style={{background: symbolOf(props.matrix, cellValue(index))?.color}}
								data-cell-index={index}
								aria-label={`${Math.floor(index / props.matrix.boardColumns) + 1}行${index % props.matrix.boardColumns + 1}列`}
								onClick={(event) => {
									// Clicks by the pointer are handled on pointerdown; this is for the keyboard
									if (event.detail === 0) {
										onPaint()(index);
									}
								}}
							>
								<SymbolContent symbol={symbolOf(props.matrix, cellValue(index))} value={cellValue(index)}/>
							</button>
						)}
					</Show>
				)}
			</For>
		</div>
	);
};

interface PaletteProps {
	matrix: Matrix,
	selected?: string | null,
	onSelect?: (value: string) => void,
}

/** The symbols of a matrix reasoning problem. Selectable if `onSelect` is given */
const Palette = (props: PaletteProps) => (
	<div class={styles.palette} role={props.onSelect ? 'radiogroup' : undefined} aria-label="記号">
		<For each={props.matrix.symbols}>
			{(symbol) => {
				const content = () => (
					<>
						<span class={styles.swatch} style={{background: symbol.color}}>
							<SymbolContent symbol={symbol} value={symbol.value}/>
						</span>
						<span class={styles.swatchLabel}>{symbol.label}</span>
					</>
				);
				return (
					<Show when={props.onSelect} fallback={<div class={styles.paletteItem}>{content()}</div>}>
						{(onSelect) => (
							<button
								type="button"
								role="radio"
								aria-checked={props.selected === symbol.value}
								class={styles.paletteItem}
								classList={{[styles.paletteItemSelected]: props.selected === symbol.value}}
								onClick={() => onSelect()(symbol.value)}
							>
								{content()}
							</button>
						)}
					</Show>
				);
			}}
		</For>
	</div>
);

interface ProblemSolvingMatrixProps {
	matrix: Matrix,

	/** Values of the cells of the answer (bottom-right) board in row-major order (null for an unfilled cell) */
	values: (string | null)[],

	/** Whether the answer board can be edited */
	editable?: boolean,
	onChange?: (values: (string | null)[]) => void,
}

/**
 * Shows the 3x3 boards of a matrix reasoning problem with the answer board at the bottom right,
 * and an editor of the answer board in which the cells are painted with the selected symbol.
 */
const ProblemSolvingMatrix = (props: ProblemSolvingMatrixProps) => {
	const [selected, setSelected] = createSignal<string | null>(props.matrix.symbols[0]?.value ?? null);

	const boards = () => Array.from({length: MATRIX_SIZE * MATRIX_SIZE - 1}, (_, index) => {
		const board = props.matrix.boards[index];
		return board === null || board === undefined ? null : parseMatrixBoard(board, props.matrix);
	});

	const paint = (index: number) => {
		const value = selected();
		if (value === null || props.values[index] === value) {
			return;
		}
		props.onChange?.(props.values.map((current, i) => (i === index ? value : current)));
	};

	const fillAll = () => {
		const value = selected();
		if (value !== null) {
			props.onChange?.(props.values.map(() => value));
		}
	};

	return (
		<div class={styles.root}>
			<div class={styles.matrix}>
				<For each={boards()}>
					{(cells, index) => (
						<MatrixBoard
							matrix={props.matrix}
							cells={cells}
							size="normal"
							label={`${Math.floor(index() / MATRIX_SIZE) + 1}段目${index() % MATRIX_SIZE + 1}番目の盤面`}
						/>
					)}
				</For>
				<MatrixBoard
					matrix={props.matrix}
					cells={props.values}
					size="normal"
					class={props.editable ? styles.answerBoard : undefined}
					label="回答の盤面"
				/>
			</div>
			<Show
				when={props.editable}
				fallback={<Palette matrix={props.matrix}/>}
			>
				<div class={styles.editor}>
					<Typography variant="subtitle2" component="h4">回答の盤面 (右下)</Typography>
					<Typography variant="body2">
						記号を選んでからマスをクリックすると塗れます (ドラッグで続けて塗れます)。
					</Typography>
					<Palette matrix={props.matrix} selected={selected()} onSelect={setSelected}/>
					<MatrixBoard matrix={props.matrix} cells={props.values} size="large" label="回答の盤面の編集" onPaint={paint}/>
					<div class={styles.actions}>
						<Button size="small" variant="outlined" disabled={selected() === null} onClick={fillAll}>
							全マスを選択中の記号で塗る
						</Button>
						<Button size="small" variant="outlined" onClick={() => props.onChange?.(props.values.map(() => null))}>
							すべて消す
						</Button>
					</div>
				</div>
			</Show>
		</div>
	);
};

export default ProblemSolvingMatrix;
