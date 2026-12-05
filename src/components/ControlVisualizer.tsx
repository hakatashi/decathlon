import {Pause, PlayArrow, Replay, UploadFile} from '@suid/icons-material';
import {Alert, Box, Button, FormControl, IconButton, InputLabel, LinearProgress, MenuItem, Paper, Select, Stack, ToggleButton, ToggleButtonGroup, Typography} from '@suid/material';
import {blue, grey, orange, purple, red} from '@suid/material/colors';
import {createEffect, createMemo, createSignal, For, onCleanup, Show} from 'solid-js';
import styles from './ControlVisualizer.module.css';
import {parseControlTraceFile} from '~/../lib/controlContest';
import type {ControlTraceCase, ControlTraceFile, ControlTraceRow} from '~/lib/schema';

export interface ControlVisualizerDataset {
	name: string,
	file: ControlTraceFile,
}

interface Props {
	datasets: ControlVisualizerDataset[],

	/** Whether the result files of the local judge can be loaded */
	allowUpload?: boolean,
}

const MAX_UPLOAD_SIZE = 20 * 1024 * 1024;
const SPEEDS = [0.5, 1, 2, 4];

const COLORS = {
	main: blue[700],
	sub: orange[800],
	compare: purple[400],
	observation: grey[500],
	grid: grey[300],
	text: grey[600],
	limit: red[400],
};

const COST_LABELS: Record<string, string> = {
	position: '位置誤差',
	velocity: '速度',
	effort: '入力消費',
	smoothness: '入力変化',
	terminal: '整定誤差',
};

type RowKey = keyof ControlTraceRow;

// The state after the last step is not a row, but it is shown at the end of the playback
const getRow = (data: ControlTraceCase | null | undefined, index: number): Partial<ControlTraceRow> | null => {
	if (!data) {
		return null;
	}
	if (index < data.rows.length) {
		return data.rows[index];
	}
	if (index === data.rows.length) {
		return {t: data.final.t, x: data.final.x, v: data.final.v};
	}
	return null;
};

const getValue = (data: ControlTraceCase, key: RowKey, index: number) => {
	const value = getRow(data, index)?.[key];
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

const format = (value: number | null | undefined, digits = 2) => (
	typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—'
);

const getTickStep = (range: number) => {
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

// Chart geometry (in the viewBox)
const CHART_WIDTH = 560;
const CHART_HEIGHT = 180;
const CHART_LEFT = 44;
const CHART_RIGHT = 550;
const CHART_TOP = 14;
const CHART_BOTTOM = 150;

interface Series {
	data: ControlTraceCase,
	key: RowKey,
	color: string,
	dashed?: boolean,
	scale?: number,
}

interface ChartProps {
	title: string,
	legends: {label: string, color: string, dashed?: boolean}[],
	series: Series[],
	duration: number,
	minRange: number,
	limits?: number[],
	cursor: number,
	onSeek: (time: number) => void,
}

const Chart = (props: ChartProps) => {
	const range = createMemo(() => {
		let max = props.minRange;
		for (const series of props.series) {
			for (let i = 0; i <= series.data.rows.length; i++) {
				const value = getValue(series.data, series.key, i);
				if (value !== null) {
					max = Math.max(max, Math.abs(value * (series.scale ?? 1)));
				}
			}
		}
		return max * 1.1;
	});

	const toX = (time: number) => CHART_LEFT + (time / props.duration) * (CHART_RIGHT - CHART_LEFT);
	const toY = (value: number) => (CHART_TOP + CHART_BOTTOM) / 2 - (value / range()) * ((CHART_BOTTOM - CHART_TOP) / 2);

	const yTicks = createMemo(() => {
		const step = getTickStep(range() * 2);
		const ticks: number[] = [];
		for (let value = -Math.floor(range() / step) * step; value <= range(); value += step) {
			ticks.push(Math.round(value / step) * step);
		}
		return {ticks, step};
	});

	const xTicks = createMemo(() => {
		const step = getTickStep(props.duration);
		const ticks: number[] = [];
		for (let time = 0; time <= props.duration + 1e-9; time += step) {
			ticks.push(time);
		}
		return {ticks, step};
	});

	const lines = createMemo(() => props.series.map((series) => {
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
		const time = ((point.x - CHART_LEFT) / (CHART_RIGHT - CHART_LEFT)) * props.duration;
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
				viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
				role="img"
				aria-label={props.title}
				onClick={handleClick}
			>
				<For each={yTicks().ticks}>
					{(value) => (
						<>
							<line
								x1={CHART_LEFT}
								x2={CHART_RIGHT}
								y1={toY(value)}
								y2={toY(value)}
								stroke={COLORS.grid}
								stroke-width={value === 0 ? 1.2 : 0.6}
							/>
							<text x={CHART_LEFT - 5} y={toY(value) + 3} font-size="10" text-anchor="end" fill={COLORS.text}>
								{Number(value.toFixed(6))}
							</text>
						</>
					)}
				</For>
				<For each={xTicks().ticks}>
					{(time) => (
						<>
							<line x1={toX(time)} x2={toX(time)} y1={CHART_TOP} y2={CHART_BOTTOM} stroke={COLORS.grid} stroke-width="0.6"/>
							<text x={toX(time)} y={CHART_BOTTOM + 16} font-size="10" text-anchor="middle" fill={COLORS.text}>
								{Number(time.toFixed(6))}s
							</text>
						</>
					)}
				</For>
				<For each={props.limits ?? []}>
					{(value) => (
						<line x1={CHART_LEFT} x2={CHART_RIGHT} y1={toY(value)} y2={toY(value)} stroke={COLORS.limit} stroke-dasharray="3 4"/>
					)}
				</For>
				<For each={lines()}>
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
				<line x1={toX(props.cursor)} x2={toX(props.cursor)} y1={CHART_TOP} y2={CHART_BOTTOM} stroke={grey[900]} stroke-width="1"/>
			</svg>
		</Paper>
	);
};

interface TrackProps {
	data: ControlTraceCase,
	other: ControlTraceCase | null,
	index: number,
}

const TRACK_CENTER = 360;
const TRACK_HALF_WIDTH = 330;

const Track = (props: TrackProps) => {
	const scale = () => TRACK_HALF_WIDTH / props.data.limit;
	const toX = (x: number) => TRACK_CENTER + x * scale();
	const ticks = createMemo(() => {
		const step = getTickStep(props.data.limit * 2);
		const values: number[] = [];
		for (let value = -Math.floor(props.data.limit / step) * step; value <= props.data.limit + 1e-9; value += step) {
			values.push(Math.round(value / step) * step);
		}
		return values;
	});
	const row = () => getRow(props.data, props.index);
	const otherRow = () => getRow(props.other, props.index);
	const forceScale = () => 100 / Math.max(props.data.u_max, 1e-9);

	const arrow = ({x, y, force, color}: {x: number, y: number, force: number | undefined, color: string}) => {
		if (typeof force !== 'number' || !Number.isFinite(force) || Math.abs(force) < 1e-3) {
			return null;
		}
		const end = x + Math.max(-130, Math.min(130, force * forceScale()));
		const sign = Math.sign(force);
		return <path d={`M${x} ${y} H${end} m${-sign * 7} -4 l${sign * 7} 4 l${-sign * 7} 4`} stroke={color} stroke-width="2.5" fill="none"/>;
	};

	return (
		<svg class={styles.track} viewBox="0 0 720 170" role="img" aria-label="台車の位置と、駆動力・外乱の向き">
			<rect x={toX(props.data.target) - 4} y="18" width="8" height="94" fill={COLORS.main} opacity="0.12"/>
			<line x1={toX(props.data.target)} x2={toX(props.data.target)} y1="18" y2="113" stroke={COLORS.main} stroke-dasharray="4 4"/>
			<text x={toX(props.data.target)} y="12" fill={COLORS.main} font-size="11" text-anchor="middle">目標位置</text>
			<line x1={toX(-props.data.limit)} x2={toX(props.data.limit)} y1="112" y2="112" stroke={COLORS.text}/>
			<For each={ticks()}>
				{(value) => (
					<>
						<line x1={toX(value)} x2={toX(value)} y1="112" y2="120" stroke={COLORS.text}/>
						<text x={toX(value)} y="136" text-anchor="middle" font-size="10" fill={COLORS.text}>{Number(value.toFixed(6))}</text>
					</>
				)}
			</For>
			<Show when={typeof otherRow()?.x === 'number' && otherRow()?.x} keyed>
				{(x) => (
					<rect x={toX(Number(x)) - 19} y="69" width="38" height="32" rx="4" fill="none" stroke={COLORS.compare} stroke-dasharray="3 3"/>
				)}
			</Show>
			<Show when={row()} keyed>
				{(current) => {
					const x = toX(current.x ?? 0);
					return (
						<>
							<rect x={x - 20} y="64" width="40" height="35" rx="5" fill={blue[50]} stroke={COLORS.main} stroke-width="1.5"/>
							<circle cx={x - 11} cy="105" r="6" fill={COLORS.main}/>
							<circle cx={x + 11} cy="105" r="6" fill={COLORS.main}/>
							{arrow({x, y: 55, force: current.applied, color: COLORS.main})}
							{arrow({x, y: 42, force: current.d, color: COLORS.sub})}
						</>
					);
				}}
			</Show>
		</svg>
	);
};

const ControlVisualizer = (props: Props) => {
	const [uploaded, setUploaded] = createSignal<ControlVisualizerDataset[]>([]);
	const [uploadError, setUploadError] = createSignal<string | null>(null);
	const [datasetIndex, setDatasetIndex] = createSignal(0);
	const [compareIndex, setCompareIndex] = createSignal<number | null>(null);
	const [caseId, setCaseId] = createSignal<string | null>(null);
	const [index, setIndex] = createSignal(0);
	const [playing, setPlaying] = createSignal(false);
	const [speed, setSpeed] = createSignal(1);

	const datasets = createMemo(() => [...props.datasets, ...uploaded()]);
	const dataset = createMemo(() => datasets()[datasetIndex()] ?? datasets()[0] ?? null);
	const current = createMemo(() => {
		const cases = dataset()?.file.cases ?? [];
		return cases.find(({id}) => id === caseId()) ?? cases[0] ?? null;
	});
	const other = createMemo(() => {
		const otherIndex = compareIndex();
		const data = current();
		if (otherIndex === null || otherIndex === datasetIndex() || !data) {
			return null;
		}
		return datasets()[otherIndex]?.file.cases.find(({id}) => id === data.id) ?? null;
	});
	const maxIndex = () => current()?.rows.length ?? 0;

	// Rewind when another testcase is selected
	createEffect(() => {
		current();
		setPlaying(false);
		setIndex(0);
	});

	let frame: number | null = null;
	let lastTime: number | null = null;
	let carry = 0;
	const stopFrame = () => {
		if (frame !== null) {
			cancelAnimationFrame(frame);
		}
		frame = null;
		lastTime = null;
		carry = 0;
	};
	const tick = (time: number) => {
		const data = current();
		if (!playing() || !data) {
			stopFrame();
			return;
		}
		if (lastTime !== null) {
			carry += ((time - lastTime) / 1000) * speed() / data.dt;
			const steps = Math.floor(carry);
			if (steps > 0) {
				carry -= steps;
				setIndex((value) => Math.min(maxIndex(), value + steps));
			}
		}
		lastTime = time;
		if (index() >= maxIndex()) {
			setPlaying(false);
			stopFrame();
			return;
		}
		frame = requestAnimationFrame(tick);
	};
	createEffect(() => {
		if (playing()) {
			stopFrame();
			frame = requestAnimationFrame(tick);
		} else {
			stopFrame();
		}
	});
	onCleanup(stopFrame);

	const handleClickPlay = () => {
		if (playing()) {
			setPlaying(false);
			return;
		}
		if (index() >= maxIndex()) {
			setIndex(0);
		}
		setPlaying(true);
	};

	const seek = (value: number) => {
		setPlaying(false);
		setIndex(Math.max(0, Math.min(maxIndex(), value)));
	};

	let fileInputRef!: HTMLInputElement;
	const handleFileChange = async (event: Event & {currentTarget: HTMLInputElement}) => {
		const input = event.currentTarget;
		const file = input.files?.[0];
		input.value = '';
		if (!file) {
			return;
		}
		setUploadError(null);
		try {
			if (file.size > MAX_UPLOAD_SIZE) {
				throw new Error('ファイルが大きすぎます');
			}
			const parsed = parseControlTraceFile(JSON.parse(await file.text()));
			const newIndex = datasets().length;
			setUploaded((items) => [...items, {name: file.name.slice(0, 60), file: parsed}]);
			setDatasetIndex(newIndex);
		} catch (error) {
			setUploadError(`読み込みに失敗しました: ${error instanceof Error ? error.message : String(error)}`);
		}
	};

	const row = () => getRow(current(), index());
	const time = () => index() * (current()?.dt ?? 0);
	const duration = () => {
		const data = current();
		return data ? data.n * data.dt : 1;
	};
	const seekTime = (value: number) => {
		const data = current();
		if (data) {
			seek(Math.round(value / data.dt));
		}
	};

	return (
		<Stack gap={2}>
			<Stack direction="row" gap={2} flexWrap="wrap" alignItems="center">
				<FormControl size="small" class={styles.select}>
					<InputLabel id="control-visualizer-dataset">結果</InputLabel>
					<Select
						labelId="control-visualizer-dataset"
						label="結果"
						value={String(datasetIndex())}
						onChange={(event) => setDatasetIndex(Number(event.target.value))}
					>
						<For each={datasets()}>
							{(item, i) => <MenuItem value={String(i())}>{item.name}</MenuItem>}
						</For>
					</Select>
				</FormControl>
				<FormControl size="small" class={styles.select}>
					<InputLabel id="control-visualizer-case">テストケース</InputLabel>
					<Select
						labelId="control-visualizer-case"
						label="テストケース"
						value={current()?.id ?? ''}
						onChange={(event) => setCaseId(event.target.value)}
					>
						<For each={dataset()?.file.cases ?? []}>
							{(item) => (
								<MenuItem value={item.id}>
									{item.id}{item.label ? ` · ${item.label}` : ''} ({item.score}点)
								</MenuItem>
							)}
						</For>
					</Select>
				</FormControl>
				<FormControl size="small" class={styles.select}>
					<InputLabel id="control-visualizer-compare">比較対象</InputLabel>
					<Select
						labelId="control-visualizer-compare"
						label="比較対象"
						value={compareIndex() === null ? 'none' : String(compareIndex())}
						onChange={(event) => setCompareIndex(event.target.value === 'none' ? null : Number(event.target.value))}
					>
						<MenuItem value="none">比較なし</MenuItem>
						<For each={datasets()}>
							{(item, i) => <MenuItem value={String(i())}>{item.name}</MenuItem>}
						</For>
					</Select>
				</FormControl>
				<Show when={props.allowUpload}>
					<input ref={fileInputRef} type="file" accept=".json,application/json" class={styles.fileInput} onChange={handleFileChange}/>
					<Button variant="outlined" startIcon={<UploadFile/>} onClick={() => fileInputRef.click()}>
						結果ファイルを読み込む
					</Button>
				</Show>
			</Stack>
			<Show when={uploadError()}>
				<Alert severity="error">{uploadError()}</Alert>
			</Show>
			<Show
				when={current()}
				keyed
				fallback={(
					<Typography color="text.secondary" textAlign="center" py={4}>
						{props.allowUpload
							? 'ローカル採点器で --trace オプションを付けて出力した JSON ファイルを読み込んでください。'
							: '再生できる結果がありません。'}
					</Typography>
				)}
			>
				{(data) => (
					<>
						<Show when={data.failed}>
							<Alert severity="warning">失敗: {data.error ?? '不明なエラー'}</Alert>
						</Show>
						<div class={styles.metrics}>
							<Paper variant="outlined" class={styles.card}>
								<Typography variant="caption" color="text.secondary">スコア</Typography>
								<Typography class={styles.number} color="primary">{data.score}</Typography>
							</Paper>
							<Paper variant="outlined" class={styles.card}>
								<Typography variant="caption" color="text.secondary">位置 (m)</Typography>
								<Typography class={styles.number}>{format(row()?.x)}</Typography>
							</Paper>
							<Paper variant="outlined" class={styles.card}>
								<Typography variant="caption" color="text.secondary">速度 (m/s)</Typography>
								<Typography class={styles.number}>{format(row()?.v)}</Typography>
							</Paper>
							<Paper variant="outlined" class={styles.card}>
								<Typography variant="caption" color="text.secondary">外乱 (N)</Typography>
								<Typography class={styles.number}>{format(index() < data.rows.length ? row()?.d : null)}</Typography>
							</Paper>
						</div>
						<div class={styles.main}>
							<Paper variant="outlined" class={styles.card}>
								<Typography variant="subtitle2" component="h3">
									台車の状態
									<Show when={index() < data.rows.length}>
										<Box component="span" class={styles.detail}> · u = {format(row()?.u)} N</Box>
									</Show>
								</Typography>
								<Track data={data} other={other()} index={index()}/>
								<Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
									<IconButton color="primary" onClick={handleClickPlay} aria-label={playing() ? '一時停止' : '再生'}>
										<Show when={playing()} fallback={<PlayArrow/>}>
											<Pause/>
										</Show>
									</IconButton>
									<IconButton onClick={() => seek(0)} aria-label="最初に戻る">
										<Replay/>
									</IconButton>
									<input
										type="range"
										class={styles.seek}
										min="0"
										max={maxIndex()}
										value={index()}
										aria-label="時刻"
										onInput={(event) => seek(Number(event.currentTarget.value))}
									/>
									<span class={styles.time}>{format(time())} / {format(duration())} s</span>
									<ToggleButtonGroup
										size="small"
										exclusive
										value={speed()}
										onChange={(_event, value) => {
											if (typeof value === 'number') {
												setSpeed(value);
											}
										}}
									>
										<For each={SPEEDS}>
											{(value) => <ToggleButton value={value}>{value}×</ToggleButton>}
										</For>
									</ToggleButtonGroup>
								</Stack>
								<Stack direction="row" gap={1.5} flexWrap="wrap">
									<span class={styles.legend}><span class={styles.swatch} style={{background: COLORS.main}}/>実際の駆動力</span>
									<span class={styles.legend}><span class={styles.swatch} style={{background: COLORS.sub}}/>外乱</span>
									<Show when={other()}>
										<span class={styles.legend}><span class={styles.swatch} style={{background: COLORS.compare}}/>比較対象</span>
									</Show>
								</Stack>
							</Paper>
							<Paper variant="outlined" class={styles.card}>
								<Typography variant="subtitle2" component="h3">コスト内訳</Typography>
								<For each={Object.entries(data.costs)}>
									{([key, cost]) => (
										<div class={styles.cost}>
											<span>{COST_LABELS[key] ?? key}</span>
											<LinearProgress variant="determinate" value={Math.max(0, Math.min(100, (cost / Math.max(data.cost, 1e-10)) * 100))}/>
											<span class={styles.costValue}>{format(cost, 4)}</span>
										</div>
									)}
								</For>
								<Typography variant="body2" color="text.secondary" class={styles.detail}>
									J = {format(data.cost, 4)}
									<Show when={other()} keyed>
										{(otherData) => ` · 比較対象: ${otherData.score}点 (J = ${format(otherData.cost, 4)})`}
									</Show>
								</Typography>
								<Typography variant="caption" color="text.secondary" component="p">
									スコアは 1000 × exp(−J) を四捨五入した値です。コストが小さいほど高得点になります。
								</Typography>
							</Paper>
						</div>
						<div class={styles.charts}>
							<Chart
								title="位置 x (m)"
								legends={[
									{label: '真値', color: COLORS.main},
									{label: '観測値', color: COLORS.observation, dashed: true},
									...(other() ? [{label: '比較', color: COLORS.compare, dashed: true}] : []),
								]}
								series={[
									{data, key: 'x', color: COLORS.main},
									{data, key: 'yx', color: COLORS.observation, dashed: true},
									...(other() ? [{data: other() as ControlTraceCase, key: 'x' as const, color: COLORS.compare, dashed: true}] : []),
								]}
								duration={duration()}
								minRange={0.2}
								cursor={time()}
								onSeek={seekTime}
							/>
							<Chart
								title="速度 v (m/s)"
								legends={[
									{label: '真値', color: COLORS.main},
									{label: '観測値', color: COLORS.observation, dashed: true},
									...(other() ? [{label: '比較', color: COLORS.compare, dashed: true}] : []),
								]}
								series={[
									{data, key: 'v', color: COLORS.main},
									{data, key: 'yv', color: COLORS.observation, dashed: true},
									...(other() ? [{data: other() as ControlTraceCase, key: 'v' as const, color: COLORS.compare, dashed: true}] : []),
								]}
								duration={duration()}
								minRange={0.2}
								cursor={time()}
								onSeek={seekTime}
							/>
							<Chart
								title="制御入力 u (N)"
								legends={[
									{label: '指令', color: COLORS.main},
									{label: '実際の駆動力', color: COLORS.sub},
									{label: `入力上限 ±${data.u_max} N`, color: COLORS.limit, dashed: true},
								]}
								series={[
									{data, key: 'u', color: COLORS.main},
									{data, key: 'applied', color: COLORS.sub},
								]}
								duration={duration()}
								minRange={data.u_max}
								limits={[data.u_max, -data.u_max]}
								cursor={time()}
								onSeek={seekTime}
							/>
							<Chart
								title="外乱 (N)"
								legends={[
									{label: '加法外乱', color: COLORS.sub},
									{label: '摩擦力', color: COLORS.observation, dashed: true},
									...(other() ? [{label: '比較', color: COLORS.compare, dashed: true}] : []),
								]}
								series={[
									{data, key: 'd', color: COLORS.sub},
									{data, key: 'friction', color: COLORS.observation, dashed: true, scale: -1},
									...(other() ? [{data: other() as ControlTraceCase, key: 'd' as const, color: COLORS.compare, dashed: true}] : []),
								]}
								duration={duration()}
								minRange={0.2}
								cursor={time()}
								onSeek={seekTime}
							/>
						</div>
						<Typography variant="caption" color="text.secondary">
							グラフをクリックするとその時刻に移動します。真値や外乱は提出プログラムには与えられません。
						</Typography>
					</>
				)}
			</Show>
		</Stack>
	);
};

export default ControlVisualizer;
