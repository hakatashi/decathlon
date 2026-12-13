import {For, Show} from 'solid-js';
import styles from './SlackChat.module.css';
import type {RicochetRobotsView} from '~/../lib/tsgbotGamesRelay';

// The board image of ricochet-robots/image.ts, drawn as SVG

const CELL = 70;
const BORDER = 5;
const ROBOT_RADIUS = 25;
const COLOURS = ['#FF0000', '#00CC80', '#0000FF', '#CCCC00', '#000000'];

const center = (n: number) => BORDER + n * CELL + CELL / 2;

const starPoints = ({cx, cy, outer, inner}: {cx: number, cy: number, outer: number, inner: number}) => Array.from({length: 10}, (_, i) => {
	const radius = i % 2 === 0 ? outer : inner;
	const angle = Math.PI / 5 * i - Math.PI / 2;
	return `${cx + radius * Math.cos(angle)},${cy + radius * Math.sin(angle)}`;
}).join(' ');

interface Props {
	view: RicochetRobotsView,
}

const RicochetBoard = (props: Props) => {
	const width = () => props.view.w * CELL + BORDER * 2;
	const height = () => props.view.h * CELL + BORDER * 2;

	// The final positions of the robots after the moves
	const finalRobots = () => {
		const robots = props.view.robots.map((robot) => ({...robot}));
		for (const move of props.view.moves) {
			robots[move.c] = move.to;
		}
		return robots;
	};

	return (
		<svg
			class={styles.board}
			viewBox={`0 0 ${width()} ${height()}`}
			width={width()}
			height={height()}
			role="img"
			aria-label="ハイパーロボットの盤面"
		>
			<For each={Array.from({length: props.view.h}, (_, y) => y)}>
				{(y) => (
					<For each={Array.from({length: props.view.w}, (_, x) => x)}>
						{(x) => (
							<rect
								x={BORDER + x * CELL}
								y={BORDER + y * CELL}
								width={CELL}
								height={CELL}
								fill="#F5F5DB"
								stroke="#808080"
								stroke-width={4}
							/>
						)}
					</For>
				)}
			</For>
			<polygon
				points={starPoints({cx: center(props.view.goal.x), cy: center(props.view.goal.y), outer: 30, inner: 12})}
				fill={props.view.cleared ? '#FFFFFF' : COLOURS[props.view.goal.colour]}
				stroke={COLOURS[props.view.goal.colour]}
				stroke-width={3}
			/>
			<For each={props.view.moves}>
				{(move) => (
					<line
						x1={center(move.from.x)}
						y1={center(move.from.y)}
						x2={center(move.to.x)}
						y2={center(move.to.y)}
						stroke={COLOURS[move.c]}
						stroke-width={5}
						stroke-linecap="round"
					/>
				)}
			</For>
			<Show when={props.view.moves.length > 0}>
				<For each={props.view.robots}>
					{(robot, c) => (
						<Show when={props.view.moves.some((move) => move.c === c())}>
							<circle cx={center(robot.x)} cy={center(robot.y)} r={22.5} fill="none" stroke={COLOURS[c()]} stroke-width={5}/>
						</Show>
					)}
				</For>
			</Show>
			<For each={finalRobots()}>
				{(robot, c) => <circle cx={center(robot.x)} cy={center(robot.y)} r={ROBOT_RADIUS} fill={COLOURS[c()]}/>}
			</For>
			<For each={props.view.walls}>
				{(wall) => (
					<Show
						when={wall.d === 0}
						fallback={<rect x={BORDER + wall.x * CELL - 5} y={BORDER + wall.y * CELL - 5} width={10} height={80} rx={3} fill="#38382D"/>}
					>
						<rect x={BORDER + wall.x * CELL - 5} y={BORDER + wall.y * CELL - 5} width={80} height={10} rx={3} fill="#38382D"/>
					</Show>
				)}
			</For>
			<rect x={BORDER / 2} y={BORDER / 2} width={width() - BORDER} height={height() - BORDER} fill="none" stroke="#38382D" stroke-width={BORDER}/>
		</svg>
	);
};

export default RicochetBoard;
