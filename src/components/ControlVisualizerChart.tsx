import {Paper, Stack, Typography} from '@suid/material';
import {grey} from '@suid/material/colors';
import {createMemo, For} from 'solid-js';
import styles from './ControlVisualizer.module.css';
import type {ControlTraceCase, ControlTraceRow} from '~/lib/schema';

export const COLORS = {
	main: '#1976d2',
	sub: '#ef6c00',
	compare: '#ab47bc',
	observation: grey[500],
	grid: grey[300],
	text: grey[600],
	limit: '#ef5350',
	water: '#90caf9',
};

// The state after the last step is not a row, but it is shown at the end of the playback
export const getRow = (data: ControlTraceCase | null | undefined, index: number): Partial<ControlTraceRow> | null => {
	if (!data) {
		return null;
	}
	if (index < data.rows.length) {
		return data.rows[index];
	}
	if (index === data.rows.length) {
		return data.final;
	}
	return null;
};

export const getValue = (data: ControlTraceCase | null | undefined, key: string, index: number) => {
	const value = getRow(data, index)?.[key];
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

export const format = (value: number | null | undefined, digits = 2) => (
	typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—'
);

/** A step of the ticks which divides the range into about 6 parts */
export const getTickStep = (range: number) => {
	const raw = range / 6;
	const magnitude = 10 ** Math.floor(Math.log10(raw));
	const normalized = raw / magnitude;
	if (normalized < 1.5) {
		return magnitude;
	}
	if (normalized < 3.5) {
		return 2 * magnitude;
	}
	if (normalized < 7.5) {
		return 5 * magnitude;
	}
	return 10 * magnitude;
};

/** Multiples of `step` within [low, high] */
export const getTicks = (low: number, high: number, step: number) => {
	const ticks: number[] = [];
	for (let i = Math.ceil(low / step - 1e-9); i * step <= high + 1e-9; i++) {
		ticks.push(Number((i * step).toFixed(10)));
	}
	return ticks;
};

const WIDTH = 560;
const HEIGHT = 180;
const LEFT = 44;
const RIGHT = 550;
const TOP = 14;
const BOTTOM = 150;

export interface ChartSeries {
	data: ControlTraceCase,
	key: string,
	color: string,
	dashed?: boolean,
	scale?: number,
}

export interface ChartLine {
	value: number,
	color: string,
}

interface ChartProps {
	title: string,
	legends: {label: string, color: string, dashed?: boolean}[],
	series: ChartSeries[],
	duration: number,
	minRange: number,

	/** Whether the range is symmetric around 0. Otherwise it is from the minimum (at most 0) to the maximum. */
	symmetric: boolean,
	lines: ChartLine[],
	cursor: number,
	onSeek: (time: number) => void,
}

const Chart = (props: ChartProps) => {
	const range = createMemo(() => {
		const values = [...props.lines.map(({value}) => value), props.symmetric ? -props.minRange : 0, props.minRange];
		for (const series of props.series) {
			for (let i = 0; i <= series.data.rows.length; i++) {
				const value = getValue(series.data, series.key, i);
				if (value !== null) {
					values.push(value * (series.scale ?? 1));
				}
			}
		}
		const max = Math.max(...values.map((value) => (props.symmetric ? Math.abs(value) : value)));
		const min = props.symmetric ? -max : Math.min(...values);
		const padding = (max - min) * 0.05;
		return {low: min - (props.symmetric ? padding : Math.min(padding, -min)), high: max + padding};
	});

	const toX = (time: number) => LEFT + (time / props.duration) * (RIGHT - LEFT);
	const toY = (value: number) => BOTTOM - ((value - range().low) / (range().high - range().low)) * (BOTTOM - TOP);

	const yTicks = createMemo(() => getTicks(range().low, range().high, getTickStep(range().high - range().low)));
	const xTicks = createMemo(() => getTicks(0, props.duration, getTickStep(props.duration)));

	const polylines = createMemo(() => props.series.map((series) => {
		const points: string[] = [];
		for (let i = 0; i <= series.data.rows.length; i++) {
			const value = getValue(series.data, series.key, i);
			if (value !== null) {
				points.push(`${toX(i * series.data.dt).toFixed(1)},${toY(value * (series.scale ?? 1)).toFixed(1)}`);
			}
		}
		return {points: points.join(' '), color: series.color, dashed: series.dashed === true};
	}));

	let svgRef!: SVGSVGElement;
	const handleClick = (event: MouseEvent) => {
		const matrix = svgRef.getScreenCTM();
		if (!matrix) {
			return;
		}
		const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
		const time = ((point.x - LEFT) / (RIGHT - LEFT)) * props.duration;
		props.onSeek(Math.max(0, Math.min(props.duration, time)));
	};

	return (
		<Paper variant="outlined" class={styles.card}>
			<Typography variant="subtitle2" component="h3">{props.title}</Typography>
			<Stack direction="row" gap={1.5} flexWrap="wrap">
				<For each={props.legends}>
					{(legend) => (
						<span class={styles.legend}>
							<svg width="16" height="6" aria-hidden="true">
								<line x1="0" y1="3" x2="16" y2="3" stroke={legend.color} stroke-width="2" stroke-dasharray={legend.dashed ? '4 2' : undefined}/>
							</svg>
							{legend.label}
						</span>
					)}
				</For>
			</Stack>
			<svg
				ref={svgRef}
				class={styles.chart}
				viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
				role="img"
				aria-label={props.title}
				onClick={handleClick}
			>
				<For each={yTicks()}>
					{(value) => (
						<>
							<line
								x1={LEFT}
								x2={RIGHT}
								y1={toY(value)}
								y2={toY(value)}
								stroke={COLORS.grid}
								stroke-width={value === 0 ? 1.2 : 0.6}
							/>
							<text x={LEFT - 5} y={toY(value) + 3} font-size="10" text-anchor="end" fill={COLORS.text}>{value}</text>
						</>
					)}
				</For>
				<For each={xTicks()}>
					{(time) => (
						<>
							<line x1={toX(time)} x2={toX(time)} y1={TOP} y2={BOTTOM} stroke={COLORS.grid} stroke-width="0.6"/>
							<text x={toX(time)} y={BOTTOM + 16} font-size="10" text-anchor="middle" fill={COLORS.text}>{time}s</text>
						</>
					)}
				</For>
				<For each={props.lines}>
					{(line) => (
						<line x1={LEFT} x2={RIGHT} y1={toY(line.value)} y2={toY(line.value)} stroke={line.color} stroke-dasharray="3 4"/>
					)}
				</For>
				<For each={polylines()}>
					{(line) => (
						<polyline
							points={line.points}
							fill="none"
							stroke={line.color}
							stroke-width={line.dashed ? 1.2 : 1.8}
							stroke-dasharray={line.dashed ? '4 3' : undefined}
						/>
					)}
				</For>
				<line x1={toX(props.cursor)} x2={toX(props.cursor)} y1={TOP} y2={BOTTOM} stroke={grey[900]} stroke-width="1"/>
			</svg>
		</Paper>
	);
};

export default Chart;
