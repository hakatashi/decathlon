import {expect, test} from '@playwright/test';
import {getSubmissionRevealTime, isSubmissionWithinParticipation} from '../../lib/advent.js';
import type {Athlon, Game, GameParticipation} from '../../src/lib/schema.js';

const at = (millis: number) => ({toMillis: () => millis});

const game = {duration: 1000, endAt: null} as unknown as Game;
const makeParticipation = (finishedAt: number | null) => (
	{startedAt: at(5000), finishedAt: finishedAt === null ? null : at(finishedAt)} as unknown as GameParticipation
);

test('submissions are accepted only during the run', () => {
	const playing = makeParticipation(null);
	expect(isSubmissionWithinParticipation(game, playing, 4999)).toBe(false);
	expect(isSubmissionWithinParticipation(game, playing, 5999)).toBe(true);
	expect(isSubmissionWithinParticipation(game, playing, 6000)).toBe(false);
	expect(isSubmissionWithinParticipation(game, makeParticipation(5500), 5500)).toBe(true);
	expect(isSubmissionWithinParticipation(game, makeParticipation(5500), 5501)).toBe(false);
	expect(isSubmissionWithinParticipation({...game, endAt: at(5200)} as unknown as Game, playing, 5200)).toBe(false);
});

test('codes are revealed at the earliest of the end of the game, the week and the athlon', () => {
	const athlon = {endAt: at(300), weeks: [{index: 1, freezeAt: at(200)}]} as unknown as Athlon;
	expect(getSubmissionRevealTime({week: 1, endAt: null}, athlon)).toBe(200);
	expect(getSubmissionRevealTime({week: 2, endAt: null}, athlon)).toBe(300);
	expect(getSubmissionRevealTime({week: 1, endAt: at(100)} as unknown as Game, athlon)).toBe(100);
});
