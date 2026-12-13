import {clampTimeLimit, message} from './engine.js';
import type {RelayMessage, StageEngine} from './engine.js';
import {formatMinutesSeconds, isCorrectHayaoshiAnswer, normalizeHayaoshi, normalizeNamori, normalizePocky} from './text.js';
import type {TsgbotGamesRelayAteQuizStage, TsgbotGamesRelayJudge, TsgbotGamesRelayMessage} from '~/lib/schema.js';

const RADIUS_OF_EARTH = 6378.137;
const MAP_IMAGE_SIZE = 1000;

/** `latLngDeformat` of map-guessr/index.ts */
export const parseLatLng = (input: string): [number, number] | null => {
	const latRegex = /(?<sign>[ns])\s*(?<number>\d+\.?\d*|\.\d+)/i;
	const lngRegex = /(?<sign>[we])\s*(?<number>\d+\.?\d*|\.\d+)/i;
	const regex = /(?<sign>[+-]?)\s*(?<number>\d+\.?\d*|\.\d+)/i;
	let str = input;
	const latResult = (str.match(latRegex) ?? str.match(regex))?.groups;
	if (!latResult) {
		return null;
	}
	str = str.replace(new RegExp(`${latResult.sign}\\s*${latResult.number}`, 'i'), '');
	const lngResult = (str.match(lngRegex) ?? str.match(regex))?.groups;
	if (!lngResult) {
		return null;
	}
	let lat = Number.parseFloat(latResult.number);
	let lng = Number.parseFloat(lngResult.number);
	if (lat > 90 || lng > 180) {
		return null;
	}
	const latSign = latResult.sign.toLowerCase();
	const lngSign = lngResult.sign.toLowerCase();
	if (latSign === 's' || latSign === '-') {
		lat = -lat;
	}
	if (lngSign === 'w' || lngSign === '-') {
		lng = -lng;
	}
	return [lat, lng];
};

const toMercator = (lat: number, lng: number) => {
	const sin = Math.sin(lat / 180 * Math.PI);
	return [lng / 180 * Math.PI, Math.log((1 + sin) / (1 - sin)) / 2];
};

const toCartesian = (lat: number, lng: number) => {
	const phi = lat / 180 * Math.PI;
	const lambda = lng / 180 * Math.PI;
	return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
};

export const measureDistance = ([lat, lng]: [number, number], [latAnswer, lngAnswer]: [number, number]) => {
	const [x, y, z] = toCartesian(lat, lng);
	const [xa, ya, za] = toCartesian(latAnswer, lngAnswer);
	return Math.acos(Math.min(1, x * xa + y * ya + z * za)) * RADIUS_OF_EARTH;
};

export const formatDistance = (km: number) => {
	if (km >= 10) {
		return `${Math.round(km)}km`;
	}
	if (km >= 1) {
		return `${km.toFixed(1)}km`;
	}
	return `${Math.round(km * 1000)}m`;
};

export const formatLatLng = (lat: number, lng: number) => `${lat < 0 ? `S ${-lat}°` : `N ${lat}°`} ${lng < 0 ? `W ${-lng}°` : `E ${lng}°`}`;

/** Whether the point is inside the satellite image of map-guessr */
export const isInsideMapImage = (lat: number, lng: number, answer: {lat: number, lng: number, zoom: number}) => {
	const [x, y] = toMercator(lat, lng);
	const [xa, ya] = toMercator(answer.lat, answer.lng);
	const dist = Math.PI / 128 * MAP_IMAGE_SIZE / 2 / 2 ** answer.zoom;
	return Math.cos(x - xa) >= Math.cos(dist) && Math.abs(y - ya) <= dist;
};

const normalizers: Record<Exclude<TsgbotGamesRelayJudge, 'hayaoshi' | 'coordinate'>, (input: string) => string> = {
	exact: (input) => input,
	trim: (input) => input.trim(),
	namori: normalizeNamori,
	'hayaoshi-exact': normalizeHayaoshi,
	pocky: normalizePocky,
};

export const judgeAnswer = (stage: TsgbotGamesRelayAteQuizStage, input: string) => {
	if (stage.judge === 'coordinate') {
		const point = parseLatLng(input);
		return point !== null && stage.coordinate !== undefined && isInsideMapImage(point[0], point[1], stage.coordinate);
	}
	if (stage.judge === 'hayaoshi') {
		return stage.correctAnswers.some((answer) => isCorrectHayaoshiAnswer(answer, input));
	}
	const normalize = normalizers[stage.judge];
	const normalizedInput = normalize(input);
	if (stage.judge === 'pocky' && normalizedInput === '') {
		return false;
	}
	// The trim judge (emoji-quiz) trims only the input
	if (stage.judge === 'trim') {
		return stage.correctAnswers.includes(normalizedInput);
	}
	return stage.correctAnswers.some((answer) => normalize(answer) === normalizedInput);
};

const replacePlaceholders = (messages: TsgbotGamesRelayMessage[], at: number): RelayMessage[] => messages.map((m) => ({
	...m,
	text: m.text
		.replaceAll('[[!user]]', 'me')
		.replaceAll('[[!elapsed]]', formatMinutesSeconds(at / 1000)),
}));

const mapGuessrUrl = (lat: number, lng: number) => `https://maps.google.co.jp/maps?ll=${lat},${lng}&q=${lat},${lng}&t=k`;

const ateQuiz: StageEngine<TsgbotGamesRelayAteQuizStage, null> = {
	timeLimit: (stage) => clampTimeLimit(stage.timeout),
	scheduled: (stage) => [
		...stage.problem.map((m) => ({at: 0, message: m})),
		...stage.hints.flatMap((hint) => hint.messages.map((m) => ({at: hint.at, message: m}))),
	],
	initialState: () => null,
	handle: ({stage, state, text, at}) => {
		const isCorrect = judgeAnswer(stage, text);

		// map-guessr reports the distance to the center
		if (stage.judge === 'coordinate' && stage.coordinate) {
			const {lat, lng} = stage.coordinate;
			const point = parseLatLng(text);
			if (point === null) {
				return {state, replies: [message('<@me> 解答形式が間違っているよ:cry:')]};
			}
			const distance = formatDistance(measureDistance(point, [lat, lng]));
			if (isCorrect) {
				return {
					state,
					outcome: 'cleared',
					replies: [message(`<@me> 正解:tada:\n中心点の座標は <${mapGuessrUrl(lat, lng)}|${formatLatLng(lat, lng)}> 、中心点までの距離は${distance}だよ:muscle:`)],
				};
			}
			return {state, replies: [message(`<@me> 不正解:x:\n中心点までの距離は${distance}だよ:cry:`)]};
		}

		if (isCorrect) {
			return {state, outcome: 'cleared', replies: replacePlaceholders(stage.solvedByAnswer?.[text.trim()] ?? stage.solved, at)};
		}
		return {
			state,
			replies: replacePlaceholders(stage.incorrect ?? [], at),
			reactions: stage.incorrectReaction === null ? [] : [stage.incorrectReaction],
		};
	},
	timeoutMessages: (stage) => stage.unsolved,
};

export default ateQuiz;
