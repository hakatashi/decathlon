import {blue} from '@suid/material/colors';
import {createMemo, For, JSX, Show} from 'solid-js';
import styles from './ControlVisualizer.module.css';
import {COLORS, format, getRow, getTicks, getTickStep, getValue} from './ControlVisualizerChart';
import type {ChartLine} from './ControlVisualizerChart';
import type {ControlTraceCase, ControlTraceKind} from '~/lib/schema';

export interface SceneProps {
	data: ControlTraceCase,
	other: ControlTraceCase | null,
	index: number,
}

export interface ChartDefinition {
	title: string,

	/** Series with `compare` are also drawn for the compared result */
	series: {key: string, label: string, color: string, dashed?: boolean, scale?: number, compare?: boolean}[],
	extraLegends?: (data: ControlTraceCase) => {label: string, color: string, dashed?: boolean}[],
	symmetric: boolean,
	minRange: (data: ControlTraceCase) => number,
	lines?: (data: ControlTraceCase) => ChartLine[],
}

export interface SceneDefinition {
	title: string,

	/** Values shown above the scene. `rowsOnly` ones are not defined after the last step. */
	metrics: {label: string, key: string, rowsOnly?: boolean}[],
	status: (data: ControlTraceCase, index: number) => string | null,
	legends: {label: string, color: string}[],
	charts: ChartDefinition[],
	Scene: (props: SceneProps) => JSX.Element,
}

const arrow = ({x, y, length, color}: {x: number, y: number, length: number, color: string}) => {
	if (!Number.isFinite(length) || Math.abs(length) < 0.5) {
		return null;
	}
	const sign = Math.sign(length);
	return <path d={`M${x} ${y} h${length} m${-sign * 7} -4 l${sign * 7} 4 l${-sign * 7} 4`} stroke={color} stroke-width="2.5" fill="none"/>;
};

const CART_CENTER = 360;
const CART_HALF_WIDTH = 330;

/** A cart on a rail, with the arrows of the actuator force and the disturbance */
const CartScene = (props: SceneProps) => {
	const toX = (x: number) => CART_CENTER + (x * CART_HALF_WIDTH) / props.data.limit;
	const ticks = createMemo(() => getTicks(-props.data.limit, props.data.limit, getTickStep(props.data.limit * 2)));
	const forceLength = (force: number | undefined) => Math.max(-130, Math.min(130, ((force ?? Number.NaN) * 100) / props.data.u_max));
	const otherX = () => getValue(props.other, 'x', props.index);

	return (
		<svg class={styles.scene} viewBox="0 0 720 170" role="img" aria-label="台車の位置と、駆動力・外乱の向き">
			<rect x={toX(props.data.target) - 4} y="18" width="8" height="94" fill={COLORS.main} opacity="0.12"/>
			<line x1={toX(props.data.target)} x2={toX(props.data.target)} y1="18" y2="113" stroke={COLORS.main} stroke-dasharray="4 4"/>
			<text x={toX(props.data.target)} y="12" fill={COLORS.main} font-size="11" text-anchor="middle">目標位置</text>
			<line x1={toX(-props.data.limit)} x2={toX(props.data.limit)} y1="112" y2="112" stroke={COLORS.text}/>
			<For each={ticks()}>
				{(value) => (
					<>
						<line x1={toX(value)} x2={toX(value)} y1="112" y2="120" stroke={COLORS.text}/>
						<text x={toX(value)} y="136" text-anchor="middle" font-size="10" fill={COLORS.text}>{value}</text>
					</>
				)}
			</For>
			<Show when={otherX() !== null}>
				<rect x={toX(otherX() ?? 0) - 19} y="69" width="38" height="32" rx="4" fill="none" stroke={COLORS.compare} stroke-dasharray="3 3"/>
			</Show>
			<Show when={getRow(props.data, props.index)} keyed>
				{(row) => {
					const x = toX(row.x ?? 0);
					return (
						<>
							<rect x={x - 20} y="64" width="40" height="35" rx="5" fill={blue[50]} stroke={COLORS.main} stroke-width="1.5"/>
							<circle cx={x - 11} cy="105" r="6" fill={COLORS.main}/>
							<circle cx={x + 11} cy="105" r="6" fill={COLORS.main}/>
							{arrow({x, y: 55, length: forceLength(row.applied), color: COLORS.main})}
							{arrow({x, y: 42, length: forceLength(row.d), color: COLORS.sub})}
						</>
					);
				}}
			</Show>
		</svg>
	);
};

const TANK_LEFT = 300;
const TANK_RIGHT = 460;
const TANK_TOP = 40;
const TANK_BOTTOM = 220;
const PIPE_Y = 24;
const DRAIN_Y = 210;
const DRAIN_END = 600;

/** A tank with the pump at the top left and the drain at the bottom right. The streams are as wide as the flows. */
const TankScene = (props: SceneProps) => {
	const toY = (h: number) => TANK_BOTTOM - (Math.max(0, h) * (TANK_BOTTOM - TANK_TOP)) / props.data.limit;
	const ticks = createMemo(() => getTicks(0, props.data.limit, getTickStep(props.data.limit)));
	const streamWidth = (flow: number | null) => (flow === null ? 0 : Math.max(0, Math.min(1, flow / props.data.u_max)) * 16);
	const level = () => getValue(props.data, 'h', props.index) ?? 0;
	const inflow = () => (props.index < props.data.rows.length ? getValue(props.data, 'u', props.index) : null);
	const outflow = () => (props.index < props.data.rows.length ? getValue(props.data, 'out', props.index) : null);
	const otherLevel = () => getValue(props.other, 'h', props.index);

	return (
		<svg class={styles.scene} viewBox="0 0 720 240" role="img" aria-label="水槽の水位と、流入・流出の流量">
			<For each={ticks()}>
				{(value) => (
					<>
						<line x1={TANK_LEFT - 8} x2={TANK_LEFT} y1={toY(value)} y2={toY(value)} stroke={COLORS.text}/>
						<text x={TANK_LEFT - 12} y={toY(value) + 3} text-anchor="end" font-size="10" fill={COLORS.text}>{value}</text>
					</>
				)}
			</For>
			<rect x={TANK_LEFT} y={toY(level())} width={TANK_RIGHT - TANK_LEFT} height={TANK_BOTTOM - toY(level())} fill={COLORS.water}/>
			<Show when={inflow()} keyed>
				{(flow) => (
					<rect
						x={TANK_LEFT + 30 - streamWidth(flow) / 2}
						y={PIPE_Y + 6}
						width={streamWidth(flow)}
						height={toY(level()) - PIPE_Y - 6}
						fill={COLORS.water}
					/>
				)}
			</Show>
			<Show when={outflow()} keyed>
				{(flow) => (
					<rect
						x={DRAIN_END - streamWidth(flow) / 2}
						y={DRAIN_Y + 6}
						width={streamWidth(flow)}
						height={TANK_BOTTOM + 20 - DRAIN_Y - 6}
						fill={COLORS.water}
					/>
				)}
			</Show>
			<path d={`M${TANK_LEFT} ${TANK_TOP - 10} V${TANK_BOTTOM} H${TANK_RIGHT} V${TANK_TOP - 10}`} fill="none" stroke={COLORS.text} stroke-width="2"/>
			<path d={`M${TANK_LEFT - 120} ${PIPE_Y} H${TANK_LEFT + 30} v6`} fill="none" stroke={COLORS.text} stroke-width="6"/>
			<path d={`M${TANK_RIGHT} ${DRAIN_Y} H${DRAIN_END} v6`} fill="none" stroke={COLORS.text} stroke-width="6"/>
			<text x={TANK_LEFT - 120} y={PIPE_Y - 8} font-size="11" fill={COLORS.main}>ポンプ {format(inflow())}</text>
			<text x={TANK_RIGHT + 10} y={DRAIN_Y - 8} font-size="11" fill={COLORS.sub}>排水 {format(outflow())}</text>
			<line x1={TANK_LEFT - 20} x2={TANK_RIGHT + 20} y1={toY(props.data.target)} y2={toY(props.data.target)} stroke={COLORS.main} stroke-dasharray="6 4"/>
			<text x={TANK_RIGHT + 24} y={toY(props.data.target) + 4} font-size="11" fill={COLORS.main}>目標水位</text>
			<Show when={otherLevel() !== null}>
				<line x1={TANK_LEFT} x2={TANK_RIGHT} y1={toY(otherLevel() ?? 0)} y2={toY(otherLevel() ?? 0)} stroke={COLORS.compare} stroke-width="2" stroke-dasharray="3 3"/>
			</Show>
		</svg>
	);
};

const CART: SceneDefinition = {
	title: '台車の状態',
	metrics: [
		{label: '位置 (m)', key: 'x'},
		{label: '速度 (m/s)', key: 'v'},
		{label: '外乱 (N)', key: 'd', rowsOnly: true},
	],
	status: (data, index) => (index < data.rows.length ? `u = ${format(data.rows[index].u)} N` : null),
	legends: [
		{label: '実際の駆動力', color: COLORS.main},
		{label: '外乱', color: COLORS.sub},
	],
	charts: [
		{
			title: '位置 x (m)',
			series: [
				{key: 'x', label: '真値', color: COLORS.main, compare: true},
				{key: 'yx', label: '観測値', color: COLORS.observation, dashed: true},
			],
			symmetric: true,
			minRange: () => 0.2,
		},
		{
			title: '速度 v (m/s)',
			series: [
				{key: 'v', label: '真値', color: COLORS.main, compare: true},
				{key: 'yv', label: '観測値', color: COLORS.observation, dashed: true},
			],
			symmetric: true,
			minRange: () => 0.2,
		},
		{
			title: '制御入力 u (N)',
			series: [
				{key: 'u', label: '指令', color: COLORS.main},
				{key: 'applied', label: '実際の駆動力', color: COLORS.sub},
			],
			extraLegends: (data) => [{label: `入力上限 ±${data.u_max} N`, color: COLORS.limit, dashed: true}],
			symmetric: true,
			minRange: (data) => data.u_max,
			lines: (data) => [{value: data.u_max, color: COLORS.limit}, {value: -data.u_max, color: COLORS.limit}],
		},
		{
			title: '外乱 (N)',
			series: [
				{key: 'd', label: '加法外乱', color: COLORS.sub, compare: true},
				{key: 'friction', label: '摩擦力', color: COLORS.observation, dashed: true, scale: -1},
			],
			symmetric: true,
			minRange: () => 0.2,
		},
	],
	Scene: CartScene,
};

const TANK: SceneDefinition = {
	title: '水槽の状態',
	metrics: [
		{label: '水位 (m)', key: 'h'},
		{label: '流入 (m³/s)', key: 'u', rowsOnly: true},
		{label: '流出 (m³/s)', key: 'out', rowsOnly: true},
	],
	status: () => null,
	legends: [
		{label: 'ポンプの流量', color: COLORS.main},
		{label: '排水量', color: COLORS.sub},
	],
	charts: [
		{
			title: '水位 h (m)',
			series: [
				{key: 'h', label: '真値', color: COLORS.main, compare: true},
				{key: 'y', label: '観測値', color: COLORS.observation, dashed: true},
			],
			extraLegends: () => [{label: '目標水位', color: COLORS.sub, dashed: true}],
			symmetric: false,
			minRange: (data) => data.limit,
			lines: (data) => [{value: data.target, color: COLORS.sub}, {value: data.limit, color: COLORS.limit}],
		},
		{
			title: '流量 (m³/s)',
			series: [
				{key: 'u', label: 'ポンプ', color: COLORS.main, compare: true},
				{key: 'out', label: '排水', color: COLORS.sub},
			],
			extraLegends: (data) => [{label: `ポンプの上限 ${data.u_max}`, color: COLORS.limit, dashed: true}],
			symmetric: false,
			minRange: (data) => data.u_max,
			lines: (data) => [{value: data.u_max, color: COLORS.limit}],
		},
	],
	Scene: TankScene,
};

export const SCENES: Record<ControlTraceKind, SceneDefinition> = {
	cart: CART,
	tank: TANK,
};
