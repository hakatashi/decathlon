import {Pause, PlayArrow, Replay, UploadFile} from '@suid/icons-material';
import {Alert, Box, Button, FormControl, IconButton, InputLabel, LinearProgress, MenuItem, Paper, Select, Stack, ToggleButton, ToggleButtonGroup, Typography} from '@suid/material';
import {createEffect, createMemo, createSignal, For, onCleanup, Show} from 'solid-js';
import styles from './ControlVisualizer.module.css';
import Chart, {COLORS, format, getValue} from './ControlVisualizerChart';
import {SCENES} from './ControlVisualizerScenes';
import type {ChartDefinition, SceneDefinition} from './ControlVisualizerScenes';
import {parseControlTraceFile} from '~/../lib/controlContest';
import type {ControlTraceCase, ControlTraceFile} from '~/lib/schema';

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

const COST_LABELS: Record<string, string> = {
	position: '位置誤差',
	velocity: '速度',
	effort: '入力消費',
	smoothness: '入力変化',
	terminal: '整定誤差',
	error: '水位誤差',
};

interface SceneChartProps {
	definition: ChartDefinition,
	data: ControlTraceCase,
	other: ControlTraceCase | null,
	duration: number,
	cursor: number,
	onSeek: (time: number) => void,
}

const SceneChart = (props: SceneChartProps) => {
	const comparable = () => props.definition.series.filter((series) => series.compare);
	const compareSeries = () => {
		const otherData = props.other;
		return otherData ? comparable().map(({key}) => ({data: otherData, key, color: COLORS.compare, dashed: true})) : [];
	};
	return (
		<Chart
			title={props.definition.title}
			legends={[
				...props.definition.series.map(({label, color, dashed}) => ({label, color, dashed})),
				...(props.definition.extraLegends?.(props.data) ?? []),
				...(props.other && comparable().length > 0 ? [{label: '比較', color: COLORS.compare, dashed: true}] : []),
			]}
			series={[
				...props.definition.series.map(({key, color, dashed, scale}) => ({data: props.data, key, color, dashed, scale})),
				...compareSeries(),
			]}
			duration={props.duration}
			minRange={props.definition.minRange(props.data)}
			symmetric={props.definition.symmetric}
			lines={props.definition.lines?.(props.data) ?? []}
			cursor={props.cursor}
			onSeek={props.onSeek}
		/>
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
		const otherCase = datasets()[otherIndex]?.file.cases.find(({id}) => id === data.id);
		return otherCase?.kind === data.kind ? otherCase : null;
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
		stopFrame();
		if (playing()) {
			frame = requestAnimationFrame(tick);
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

	const renderCase = (data: ControlTraceCase, scene: SceneDefinition) => (
		<>
			<Show when={data.failed}>
				<Alert severity="warning">失敗: {data.error ?? '不明なエラー'}</Alert>
			</Show>
			<div class={styles.metrics}>
				<Paper variant="outlined" class={styles.card}>
					<Typography variant="caption" color="text.secondary">スコア</Typography>
					<Typography class={styles.number} color="primary">{data.score}</Typography>
				</Paper>
				<For each={scene.metrics}>
					{(metric) => (
						<Paper variant="outlined" class={styles.card}>
							<Typography variant="caption" color="text.secondary">{metric.label}</Typography>
							<Typography class={styles.number}>
								{format(metric.rowsOnly && index() >= data.rows.length ? null : getValue(data, metric.key, index()))}
							</Typography>
						</Paper>
					)}
				</For>
			</div>
			<div class={styles.main}>
				<Paper variant="outlined" class={styles.card}>
					<Typography variant="subtitle2" component="h3">
						{scene.title}
						<Show when={scene.status(data, index())} keyed>
							{(status) => <Box component="span" class={styles.detail}> · {status}</Box>}
						</Show>
					</Typography>
					<scene.Scene data={data} other={other()} index={index()}/>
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
						<For each={scene.legends}>
							{(legend) => (
								<span class={styles.legend}>
									<span class={styles.swatch} style={{background: legend.color}}/>
									{legend.label}
								</span>
							)}
						</For>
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
						コスト J が小さいほど高得点になります。
					</Typography>
				</Paper>
			</div>
			<div class={styles.charts}>
				<For each={scene.charts}>
					{(definition) => (
						<SceneChart definition={definition} data={data} other={other()} duration={duration()} cursor={time()} onSeek={seekTime}/>
					)}
				</For>
			</div>
			<Typography variant="caption" color="text.secondary">
				グラフをクリックするとその時刻に移動します。真値は提出プログラムには与えられません。
			</Typography>
		</>
	);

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
				{(data) => renderCase(data, SCENES[data.kind])}
			</Show>
		</Stack>
	);
};

export default ControlVisualizer;
