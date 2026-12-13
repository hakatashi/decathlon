import ShogiModule from 'shogi9.js';
import ColorModule from 'shogi9.js/lib/Color.js';
import PieceModule from 'shogi9.js/lib/Piece.js';

// shogi9.js is a CommonJS module with `exports.default`. Node's ESM loader gives the whole `exports` as the default import,
// while bundlers give `exports.default`, so both are handled here.
const unwrap = <T>(module: T): T => ((module as {default?: T}).default ?? module);

/* eslint-disable no-redeclare */
export const Shogi = unwrap(ShogiModule);
export type Shogi = ShogiModule;
export const Color = unwrap(ColorModule);
export type Color = ColorModule;
/* eslint-enable no-redeclare */
export const Piece = unwrap(PieceModule);
